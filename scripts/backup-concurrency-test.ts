/**
 * Concurrency and timing checks for backup restore against a REAL local PostgreSQL, with independent
 * connections and synthetic data. Refuses any host other than localhost, so it can never touch a hosted
 * database.
 *
 *   BACKUP_TEST_PG=postgres://postgres@127.0.0.1:54329/postgres bun scripts/backup-concurrency-test.ts
 */
import pg from 'pg';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { MIGRATION_FILES, PREAMBLE_SQL, adapt } from '../src/test/backup/pgHarness';
import { seedAccount } from '../src/test/backup/synthetic';
import { Backup, Rpc, exportBackup, finishExport, restoreBackup, toBackupError } from '../src/lib/backup';

const url = new URL(process.env.BACKUP_TEST_PG || '');
if (!['127.0.0.1', 'localhost', '::1'].includes(url.hostname)) throw new Error('Only a local PostgreSQL is allowed.');
const base = { host: url.hostname, port: Number(url.port || 5432), user: url.username || 'postgres', ssl: false as const };
const DB = 'backup_test_' + Date.now();

const results: { name: string; ok: boolean; detail: string }[] = [];
const check = (name: string, ok: boolean, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

const admin0 = new pg.Client({ ...base, database: 'postgres' });
await admin0.connect();
// Leftovers of an interrupted earlier run would keep the test roles alive.
for (const r of (await admin0.query(`select datname from pg_database where datname like 'backup_test_%'`)).rows) {
  await admin0.query(`drop database if exists ${r.datname} with (force)`);
}
for (const role of ['anon', 'authenticated', 'service_role']) await admin0.query(`drop role if exists ${role}`);
await admin0.query(`create database ${DB}`);
await admin0.end();

const connect = async () => { const c = new pg.Client({ ...base, database: DB }); await c.connect(); return c; };
const admin = await connect();
await admin.query(PREAMBLE_SQL);
for (const f of MIGRATION_FILES()) await admin.query(adapt(readFileSync(f, 'utf8')));
// The same limits the hosted API applies to signed-in requests.
await admin.query(`alter role authenticated set statement_timeout = '8s'`);

const emails = new Map<string, string>();
const db: any = {
  admin: async (sql: string, params: unknown[] = []) => (await admin.query(sql, params as any[])).rows,
  createUser: async (email: string) => { const r = await admin.query(`insert into auth.users (email) values ($1) returning id`, [email]); emails.set(r.rows[0].id, email); return r.rows[0].id as string; },
};
/** One signed-in "request" on its own connection: API role, token claims, one transaction. */
function rpcOn(client: pg.Client, userId: string, authAge = 5): Rpc {
  return async (fn, args = {}) => {
    const keys = Object.keys(args);
    const params = keys.map(k => { const v = (args as any)[k]; return v !== null && typeof v === 'object' ? JSON.stringify(v) : v; });
    await client.query('begin');
    try {
      await client.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub: userId, role: 'authenticated', email: emails.get(userId), amr: [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) - authAge }] })]);
      await client.query('set local role authenticated');
      // What the API layer does with a function's own statement_timeout setting.
      const cfg = await client.query(`select (select split_part(c, '=', 2) from unnest(p.proconfig) c where c like 'statement_timeout=%') as t from pg_proc p where p.proname = $1 and p.pronamespace = 'public'::regnamespace`, [fn]);
      if (process.env.HOIST !== '0' && cfg.rows[0]?.t) await client.query(`set local statement_timeout = '${cfg.rows[0].t}'`);
      const r = await client.query(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as result`, params);
      await client.query('commit');
      return r.rows[0].result;
    } catch (e) { await client.query('rollback').catch(() => undefined); throw e; }
  };
}
const fp = async (u: string) => (await db.admin(`select backup_private.fingerprint($1, 'full') ->> 'fingerprint' as f`, [u]))[0].f as string;
const codeOf = async (p: Promise<unknown>) => { try { await p; return 'OK'; } catch (e) { return toBackupError(e).code; } };
async function backupOf(c: pg.Client, u: string, purpose: 'manual' | 'safety' = 'manual') {
  const rpc = rpcOn(c, u);
  const ex = await exportBackup(rpc, { kind: 'full', purpose });
  await finishExport(rpc, ex, { bytes: 1, encrypted: true });
  return ex;
}
/** Begin + upload + seal, returning what the final step needs. */
async function prepare(c: pg.Client, u: string, backup: Backup, mode: 'fresh' | 'replace', safety?: string) {
  const rpc = rpcOn(c, u);
  let op = '';
  const stop: Rpc = async (fn, args) => {
    if (fn === 'backup_restore_begin') { const r = await rpc(fn, args); op = r.operation_id; return r; }
    if (fn === 'backup_restore_commit') throw new Error('stop');
    if (fn === 'backup_restore_cancel') return false;
    return rpc(fn, args);
  };
  await restoreBackup(stop, backup, { mode, safetyBackupId: safety }).catch(() => undefined);
  return { op, hash: backup.metadata.source_fingerprint };
}

/** Waits until a restore actually holds its write lock on the movements table. */
async function waitForRestoreLock() {
  for (let i = 0; i < 400; i++) {
    const r = await admin.query(`select 1 from pg_locks l where l.relation = 'public.transactions'::regclass and l.mode = 'ShareRowExclusiveLock' and l.granted`);
    if (r.rowCount) return true;
    await sleep(10);
  }
  return false;
}

const measurements: Record<string, unknown>[] = [];
try {
  const c1 = await connect(), c2 = await connect(), c3 = await connect();
  const SIZE = Number(process.env.SIZE || 10000);

  // ---- Source data and timings on native PostgreSQL --------------------------------------------
  const src = await db.createUser('src@test.local');
  await seedAccount(db, src, SIZE, 101);
  let t = performance.now();
  const ex = await backupOf(c1, src);
  const exportMs = Math.round(performance.now() - t);
  const backup = ex.backup;

  const fresh = await db.createUser('fresh@test.local');
  t = performance.now();
  const r1 = await restoreBackup(rpcOn(c1, fresh), backup, { mode: 'fresh' });
  measurements.push({ movements: SIZE, export_ms: exportMs, restore_fresh_ms: Math.round(performance.now() - t), upload_ms: r1.uploadMs, commit_ms: r1.commitMs, server: r1.report.timings_ms });
  check(`restore of ${SIZE} movements under the 8 s request limit of signed-in users`, r1.report.counts.transactions === SIZE, `final step ${r1.commitMs} ms, writes blocked ${r1.report.timings_ms.write_lock_held} ms`);

  // ---- 1. A writer with an open transaction makes the restore give up cleanly -------------------
  const u1 = await db.createUser('u1@test.local');
  await seedAccount(db, u1, 500, 102);
  const before1 = await fp(u1);
  const safety1 = await backupOf(c1, u1, 'safety');
  const p1 = await prepare(c1, u1, backup, 'replace', safety1.historyId);
  await c2.query('begin');
  await c2.query(`insert into transactions (user_id, date, amount, macro_group) values ($1, '2025-05-05', 1, 'Despesas')`, [u1]);
  t = performance.now();
  const e1 = await codeOf(rpcOn(c1, u1)('backup_restore_commit', { p_operation: p1.op, p_payload_hash: p1.hash }));
  const waited = Math.round(performance.now() - t);
  await c2.query('rollback');
  check('restore waits at most ~5 s for a concurrent writer, then aborts without changes', e1 === 'BACKUP_LOCK_TIMEOUT' && waited >= 4500 && waited < 8000 && (await fp(u1)) === before1, `${e1} after ${waited} ms`);

  // ---- 2. A write committed just before the final step invalidates the safety backup ------------
  await c2.query(`insert into transactions (user_id, date, amount, macro_group) values ($1, '2025-05-06', 2, 'Despesas')`, [u1]);
  const before2 = await fp(u1);
  const e2 = await codeOf(rpcOn(c1, u1)('backup_restore_commit', { p_operation: p1.op, p_payload_hash: p1.hash }));
  check('a movement committed after the safety backup aborts the replacement', e2 === 'BACKUP_DATA_CHANGED' && (await fp(u1)) === before2, e2);
  await rpcOn(c1, u1)('backup_restore_cancel', { p_operation: p1.op });

  // ---- 3. Writes that arrive during the restore wait and land after it, never inside it ---------
  const u3 = await db.createUser('u3@test.local');
  await seedAccount(db, u3, 500, 103);
  const safety3 = await backupOf(c1, u3, 'safety');
  const p3 = await prepare(c1, u3, backup, 'replace', safety3.historyId);
  const other = await db.createUser('other@test.local');
  await seedAccount(db, other, 50, 104);
  const otherBefore = await fp(other);
  const commit3 = rpcOn(c1, u3)('backup_restore_commit', { p_operation: p3.op, p_payload_hash: p3.hash });
  const locked3 = await waitForRestoreLock();
  const tw = performance.now();
  const sameUser = c2.query(`insert into transactions (user_id, date, amount, macro_group, notes) values ($1, '2025-06-06', 3, 'Despesas', 'durante o restauro') returning id`, [u3]).then(() => Math.round(performance.now() - tw));
  const otherUser = c3.query(`insert into transactions (user_id, date, amount, macro_group, notes) values ($1, '2025-06-06', 4, 'Despesas', 'outro utilizador') returning id`, [other]).then(() => Math.round(performance.now() - tw));
  const rep3: any = await commit3;
  const [w1, w2] = await Promise.all([sameUser, otherUser]);
  const [{ n, late }] = await db.admin(`select count(*)::int as n, count(*) filter (where notes = 'durante o restauro')::int as late from transactions where user_id = $1`, [u3]);
  check('a write by the same owner during the restore is applied after it, on top of the verified result', locked3 && rep3.counts.transactions === SIZE && n === SIZE + 1 && late === 1, `owner's write waited ${w1} ms; restore blocked writes for ${rep3.timings_ms.write_lock_held} ms`);
  const otherRows = await db.admin(`select count(*)::int as n from transactions where user_id = $1`, [other]);
  check('another user is only delayed for the duration of the write lock and loses nothing', otherRows[0].n === 51 && (await fp(other)) !== otherBefore, `other user's write waited ${w2} ms`);
  measurements.push({ movements: SIZE, restore_replace_commit_server: rep3.timings_ms, same_owner_write_waited_ms: w1, other_user_write_waited_ms: w2 });

  // ---- 4. The same operation committed from two connections at once runs exactly once -----------
  const u4 = await db.createUser('u4@test.local');
  const p4 = await prepare(c1, u4, backup, 'fresh');
  const both = await Promise.all([
    codeOf(rpcOn(c1, u4)('backup_restore_commit', { p_operation: p4.op, p_payload_hash: p4.hash })),
    codeOf(rpcOn(c2, u4)('backup_restore_commit', { p_operation: p4.op, p_payload_hash: p4.hash })),
  ]);
  const [{ c: n4 }] = await db.admin(`select count(*)::int as c from transactions where user_id = $1`, [u4]);
  const [{ c: logs4 }] = await db.admin(`select count(*)::int as c from audit_logs where user_id = $1 and entity_type = 'backup'`, [u4]);
  check('two simultaneous final steps of one operation: exactly one restores', both.filter(x => x === 'OK').length === 1 && both.some(x => ['BACKUP_RESTORE_IN_PROGRESS', 'BACKUP_OPERATION_NOT_READY'].includes(x)) && n4 === SIZE && logs4 === 1, both.join(' / '));

  // ---- 5. Readers are never blocked while a restore holds its lock ------------------------------
  const u5 = await db.createUser('u5@test.local');
  const p5 = await prepare(c1, u5, backup, 'fresh');
  const commit5 = rpcOn(c1, u5)('backup_restore_commit', { p_operation: p5.op, p_payload_hash: p5.hash });
  const locked5 = await waitForRestoreLock();
  const tr = performance.now();
  const seen = await c2.query(`select count(*)::int as c from transactions where user_id = $1`, [src]);
  const readMs = Math.round(performance.now() - tr);
  const partial = await c2.query(`select count(*)::int as c from transactions where user_id = $1`, [u5]);
  await commit5;
  check('reads are not blocked during a restore, and a half-finished restore is never visible', locked5 && seen.rows[0].c === SIZE && readMs < 1000 && partial.rows[0].c === 0, `read took ${readMs} ms; rows visible mid-restore: ${partial.rows[0].c}`);

  // ---- 6. The request time limit itself -------------------------------------------------------
  const [{ t: effective }] = await db.admin(`select current_setting('statement_timeout') as t`);
  check('signed-in role carries the 8 s statement limit used on the hosted API', (await c1.query(`select rolconfig from pg_roles where rolname = 'authenticated'`)).rows[0].rolconfig.includes('statement_timeout=8s'), `admin session: ${effective}`);

  await Promise.all([c1.end(), c2.end(), c3.end()]);
} finally {
  await admin.end();
  const drop = new pg.Client({ ...base, database: 'postgres' });
  await drop.connect();
  await drop.query(`drop database if exists ${DB} with (force)`);
  await drop.end();
}
mkdirSync('/tmp/backup-tests', { recursive: true });
writeFileSync(`/tmp/backup-tests/concurrency-${process.env.SIZE || 10000}${process.env.HOIST === '0' ? '-nohoist' : ''}.json`, JSON.stringify({ results, measurements }, null, 2));
const failed = results.filter(r => !r.ok).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
