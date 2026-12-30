// @vitest-environment node
/**
 * Database behaviour of backup and restore, in an isolated in-process PostgreSQL built from the
 * repository's migrations, with synthetic data only. Nothing here can reach the live database.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { TestDb, createTestDb } from './pgHarness';
import { seedAccount, seedDefaultCategories } from './synthetic';
import {
  Backup, BackupError, ENTITIES, Rpc, canonicalJson, colNames, exportBackup, finishExport, jsonCols, readBackupFile,
  restoreBackup, serializeBackup, validateBackup, fingerprintData,
} from '@/lib/backup';

let db: TestDb;
let n = 0;
const newUser = () => db.createUser(`user${++n}@test.local`);
const seedsSource = readFileSync('src/lib/seeds.ts', 'utf8');
const SEEDS: { name: string; group_type: string; subcategories: string[] }[] =
  new Function(`return ${seedsSource.slice(seedsSource.indexOf('= [', seedsSource.indexOf('SEED_CATEGORIES')) + 2, seedsSource.indexOf('];', seedsSource.indexOf('SEED_CATEGORIES')) + 1)}`)();

beforeAll(async () => { db = await createTestDb(); }, 120_000);
afterAll(async () => { await db?.close(); });

const code = async (p: Promise<unknown>) => {
  try { await p; return 'NO_ERROR'; } catch (e: any) {
    if (e instanceof BackupError) return e.code;
    return /(BACKUP_[A-Z_]+)/.exec(String(e.message))?.[1] ?? String(e.message);
  }
};
async function backupOf(userId: string, kind: 'full' | 'config' = 'full', purpose: 'manual' | 'safety' = 'manual') {
  const rpc = db.rpcFor(userId);
  const ex = await exportBackup(rpc, { kind, purpose });
  await finishExport(rpc, ex, { bytes: 1234, encrypted: true });
  return ex;
}
const fingerprintOf = async (userId: string) =>
  (await db.admin(`select backup_private.fingerprint($1, 'full') ->> 'fingerprint' as f`, [userId]))[0].f as string;

/** Business content with identifiers replaced by what they point to: equal for equal data under any ids. */
function normalize(b: Backup) {
  const name = new Map<string, string>();
  const d = b.data;
  d.categories.forEach(c => name.set(c.id as string, `cat:${c.name}|${c.group_type}`));
  d.subcategories.forEach(s => name.set(s.id as string, `sub:${name.get(s.category_id as string)}|${s.name}`));
  d.recurring_rules.forEach(r => name.set(r.id as string, `rec:${r.name}`));
  d.fuel_cards.forEach(c => name.set(c.id as string, `card:${c.card_name}`));
  d.import_rules.forEach(r => name.set(r.id as string, `rule:${r.match_pattern}|${r.bank_source}`));
  (d.imports ?? []).forEach(i => name.set(i.id as string, `imp:${i.filename}`));
  (d.transactions ?? []).forEach(t => name.set(t.id as string, `tx:${t.created_at}|${t.amount}|${t.date}`));
  const out: Record<string, string[]> = {};
  for (const e of ENTITIES) {
    if (!d[e.entity]) continue;
    out[e.entity] = d[e.entity].map(row => {
      const r: Record<string, unknown> = { ...row };
      delete r.id;
      for (const ref of e.refs) if (r[ref.col] !== null) r[ref.col] = name.get(r[ref.col] as string) ?? `?${r[ref.col]}`;
      if (e.entity === 'saved_filters') r.filter_config = JSON.parse(JSON.stringify(r.filter_config).replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, m => name.get(m) ?? m));
      return canonicalJson(r);
    }).sort();
  }
  return out;
}

describe('format definition', () => {
  it('the database and the app agree on every entity, field, JSON field and relationship', async () => {
    const ents = await db.admin(`select entity, tbl, cols, json_cols, financial from backup_private.entities() order by ord`);
    expect(ents.map((e: any) => ({ entity: e.entity, table: e.tbl, cols: e.cols, json: e.json_cols, financial: e.financial })))
      .toEqual(ENTITIES.map(e => ({ entity: e.entity, table: e.table, cols: colNames(e), json: jsonCols(e), financial: e.financial })));
    const refs = await db.admin(`select entity, col, target, hard from backup_private.refs() order by entity, col`);
    const local = ENTITIES.flatMap(e => e.refs.map(r => ({ entity: e.entity, ...r }))).sort((a, b) => (a.entity + a.col < b.entity + b.col ? -1 : 1));
    expect(refs).toEqual(local.map(r => ({ entity: r.entity, col: r.col, target: r.target, hard: r.hard })));
  });
  it('covers every column of every backed-up table, and flags a new column or table', async () => {
    expect((await db.admin(`select backup_private.unsupported() as u`))[0].u).toEqual([]);
    await db.exec(`alter table public.transactions add column zz_new text; create table public.zz_new_table (id uuid primary key, user_id uuid);`);
    try {
      const u = await newUser();
      expect((await db.admin(`select backup_private.unsupported() as u`))[0].u).toEqual(['transactions.zz_new', 'zz_new_table.*']);
      expect(await code(exportBackup(db.rpcFor(u), { kind: 'full' }))).toBe('BACKUP_UNSUPPORTED_SCHEMA');
    } finally {
      await db.exec(`alter table public.transactions drop column zz_new; drop table public.zz_new_table;`);
    }
  });
  it('hard relationships are exactly the database foreign keys between backed-up tables', async () => {
    const fks = await db.admin(`
      select c.conrelid::regclass::text as entity, a.attname::text as col, c.confrelid::regclass::text as target
      from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f' and c.connamespace = 'public'::regnamespace and c.confrelid::regclass::text <> 'auth.users'
        and c.conrelid::regclass::text = any($1) order by 1, 2`, [ENTITIES.map(e => e.table)]);
    const hard = ENTITIES.flatMap(e => e.refs.filter(r => r.hard).map(r => ({ entity: e.table, col: r.col, target: r.target })))
      .sort((a, b) => (a.entity + a.col < b.entity + b.col ? -1 : 1));
    expect(fks).toEqual(hard);
  });
  it('the default categories known to the database are the ones the app creates', async () => {
    const rows = await db.admin(`select category, group_type, subcategory from backup_private.default_categories()`);
    const local = SEEDS.flatMap(c => c.subcategories.map(s => `${c.name}|${c.group_type}|${s}`)).sort();
    expect(rows.map((r: any) => `${r.category}|${r.group_type}|${r.subcategory}`).sort()).toEqual(local);
  });
  it('canonical JSON is identical in the database and in the app', async () => {
    const samples = [
      { b: 1, a: [3, 1.5, { z: null, y: 'ç' }], 'é': true, Z: -0.25, 'aa': 'x', A: 100 },
      { s: 'aspas " barra \\ nova\nlinha\ttab \u0001 \u007f € 日本 😀 \u2028', n: [0, 10, 1000000, 0.1, 12.5] },
      [], {}, 'texto', null, true, 42,
    ];
    for (const s of samples) {
      const [r] = await db.admin(`select backup_private.canon($1::jsonb) as c`, [JSON.stringify(s)]);
      expect(r.c).toBe(canonicalJson(s));
    }
  });
});

describe('round trips', () => {
  let source: string, original: Backup;
  beforeAll(async () => {
    source = await newUser();
    await seedAccount(db, source, 1200, 7);
    original = (await backupOf(source)).backup;
  }, 120_000);

  it('exports more than 1,000 movements without loss, duplication or truncation', async () => {
    expect(original.data.transactions.length).toBe(1200);
    expect(new Set(original.data.transactions.map(t => t.id)).size).toBe(1200);
    const [{ c }] = await db.admin(`select count(*)::int as c from transactions where user_id = $1`, [source]);
    expect(original.metadata.record_counts.transactions).toBe(c);
    expect(original.metadata.source_fingerprint).toBe(await fingerprintOf(source));
    expect((await validateBackup(JSON.parse(JSON.stringify(original)))).errors).toEqual([]);
  });

  it('keeps accents, decimals, negatives, nulls, timestamps and inactive records', async () => {
    const d = original.data;
    expect(d.categories.some(c => c.name === 'Férias “Açores”')).toBe(true);
    expect(d.subcategories.some(s => s.name === 'Çã õ ü € 日本 😀')).toBe(true);
    expect(d.categories.filter(c => c.is_active === false).length).toBe(1);
    expect(d.import_rules.filter(r => r.is_active === false).length).toBe(1);
    expect(d.recurring_rules.filter(r => r.is_active === false).length).toBe(1);
    expect(d.event_labels.filter(l => l.is_active === false).length).toBe(1);
    expect(d.transactions.some(t => String(t.amount).startsWith('-'))).toBe(true);
    expect(d.transactions.every(t => /^-?\d+\.\d{2}$/.test(t.amount as string))).toBe(true);
    expect(d.fuel_cards.map(c => c.monthly_limit).sort()).toEqual(['150.00', '75.125']);
    expect(d.transactions.some(t => t.notes === null)).toBe(true);
    expect(d.transactions.find(t => (t.created_at as string).includes('.000005'))).toBeTruthy();
    expect((d.import_rules[0].conditions as any).items[1]).toMatchObject({ value: '1.50', value2: '99.90' });
  });

  it('restores a full backup into a different user with new identifiers and identical content', async () => {
    const dest = await newUser();
    await seedDefaultCategories(db, dest, SEEDS);
    await seedDefaultCategories(db, dest, SEEDS); // the app sometimes created the defaults twice
    const res = await restoreBackup(db.rpcFor(dest), original, { mode: 'fresh' });
    expect(res.report.counts).toEqual(original.metadata.record_counts);
    expect(res.report.ids_preserved).toBe(0);
    expect(res.report.ids_regenerated).toBeGreaterThan(1200);
    const restored = (await backupOf(dest)).backup;
    expect(normalize(restored)).toEqual(normalize(original));
    // No default category survived next to the restored ones, and nothing belongs to the source user.
    expect(restored.data.categories.length).toBe(original.data.categories.length);
    const ids = new Set(original.data.transactions.map(t => t.id));
    expect(restored.data.transactions.some(t => ids.has(t.id))).toBe(false);
    // Historical totals: identical per currency, per year and per group.
    const a = original.metadata.financial_totals as any, b = restored.metadata.financial_totals as any;
    expect(b.raw).toEqual(a.raw);
    expect(b.kpi_adjusted).toEqual(a.kpi_adjusted);
    expect(b.by_year).toEqual(a.by_year);
    expect(b.first_date).toBe(a.first_date);
    // The source account is untouched.
    expect(await fingerprintOf(source)).toBe(original.metadata.source_fingerprint);
    // Uploaded rows are gone and the log entry holds counts only.
    expect((await db.admin(`select count(*)::int as c from backup_private.restore_staging`))[0].c).toBe(0);
    expect((await db.admin(`select count(*)::int as c from backup_private.restore_id_map`))[0].c).toBe(0);
    const [log] = await db.admin(`select action, entity_type, new_data, old_data from audit_logs where user_id = $1`, [dest]);
    expect(log).toMatchObject({ action: 'restore', entity_type: 'backup', old_data: null });
    expect(Object.keys(log.new_data).sort()).toEqual(['counts', 'kind', 'mode']);
  }, 120_000);

  it('keeps movement links (including a cycle), cards, recurring links and rule links', async () => {
    const dest = await newUser();
    await restoreBackup(db.rpcFor(dest), original, { mode: 'fresh' });
    const linkCount = async (u: string) => (await db.admin(`
      select count(*)::int as links,
             count(*) filter (where exists (select 1 from transactions p where p.id = t.linked_transaction_id and p.linked_transaction_id = t.id and p.user_id = t.user_id))::int as cycles
      from transactions t where t.user_id = $1 and t.linked_transaction_id is not null`, [u]))[0];
    expect(await linkCount(dest)).toEqual(await linkCount(source));
    expect((await linkCount(dest)).cycles).toBe(2);
    const shape = async (u: string) => (await db.admin(`
      select (select count(*) from fuel_cards where user_id = $1)::int as cards,
             (select count(*) from card_expense_subcategories x join fuel_cards f on f.id = x.card_id join subcategories s on s.id = x.subcategory_id where x.user_id = $1 and f.user_id = $1 and s.user_id = $1)::int as card_subs,
             (select count(*) from transactions t join fuel_cards f on f.id = t.fuel_card_id where t.user_id = $1 and f.user_id = $1)::int as card_tx,
             (select count(*) from transactions t join recurring_rules r on r.id = t.recurring_rule_id where t.user_id = $1 and r.user_id = $1)::int as rec_tx,
             (select count(*) from transactions t join import_rules r on r.id = t.categorized_by_rule_id where t.user_id = $1 and r.user_id = $1)::int as rule_tx,
             (select count(*) from import_rules r join recurring_rules x on x.id = r.recurring_rule_id where r.user_id = $1 and x.user_id = $1)::int as rule_rec,
             (select count(*) from import_rules where user_id = $1 and is_active)::int as active_rules,
             (select count(*) from import_rules where user_id = $1 and bank_source = 'all')::int as global_rules,
             (select sum(amount)::text from budgets where user_id = $1) as budget_total`, [u]))[0];
    const s = await shape(source);
    expect(await shape(dest)).toEqual(s);
    expect(s).toMatchObject({ cards: 2, card_subs: 4, active_rules: 11, global_rules: 3, rule_rec: 1, budget_total: '620.55' });
  }, 120_000);

  it('does not recategorize history or touch timestamps while restoring', async () => {
    const dest = await newUser();
    await restoreBackup(db.rpcFor(dest), original, { mode: 'fresh' });
    const stamp = async (u: string) => (await db.admin(`
      select count(*) filter (where category_id is not null and categorization_method is null)::int as no_method,
             count(*) filter (where categorized_at is null)::int as no_time,
             min(created_at)::text as c0, max(created_at)::text as c1, min(updated_at)::text as u0, max(updated_at)::text as u1
      from transactions where user_id = $1`, [u]))[0];
    expect(await stamp(dest)).toEqual(await stamp(source));
  }, 120_000);

  it('recurring generation does not duplicate after a restore', async () => {
    const dest = await newUser();
    await restoreBackup(db.rpcFor(dest), original, { mode: 'fresh' });
    // The daily job creates a movement only when none exists for that rule and day.
    const pairs = await db.admin(`select t.recurring_rule_id, t.date::text as date from transactions t where t.user_id = $1 and t.recurring_rule_id is not null limit 25`, [dest]);
    expect(pairs.length).toBeGreaterThan(0);
    for (const p of pairs) {
      const existing = await db.admin(`select id from transactions where recurring_rule_id = $1 and date = $2 limit 1`, [p.recurring_rule_id, p.date]);
      expect(existing.length).toBe(1);
    }
    const [{ c }] = await db.admin(`select count(*)::int as c from recurring_rules r where r.user_id = $1 and not exists (select 1 from recurring_rules o where o.user_id = $2 and o.name = r.name)`, [dest, source]);
    expect(c).toBe(0);
  }, 120_000);

  it('keeps CGD, Revolut and WiZink import history, and a re-imported statement is still seen as duplicate', async () => {
    const dest = await newUser();
    await restoreBackup(db.rpcFor(dest), original, { mode: 'fresh' });
    const hist = async (u: string) => db.admin(`
      select i.bank_source, i.filename, i.total_rows, i.imported_rows, i.duplicate_rows, i.error_rows, i.status,
             (select count(*) from import_rows r where r.import_id = i.id)::int as raw_rows,
             (select count(*) from transactions t where t.import_id = i.id)::int as movements,
             (select last_date::text from bank_update_dates b where b.user_id = i.user_id and b.bank_source = i.bank_source) as last_date
      from imports i where i.user_id = $1 order by i.bank_source`, [u]);
    const h = await hist(dest);
    expect(h).toEqual(await hist(source));
    expect(h.map((x: any) => x.bank_source)).toEqual(['cgd', 'revolut', 'wizink']);
    // The bank import looks up existing movements by bank, date, amount and reference.
    const lines = await db.admin(`select bank_source, date::text as date, amount::text as amount, external_ref from transactions where user_id = $1 and bank_source is not null order by external_ref limit 60`, [source]);
    for (const l of lines) {
      const match = await db.admin(`select id from transactions where user_id = $1 and bank_source = $2 and date = $3 and amount = $4 and external_ref = $5`, [dest, l.bank_source, l.date, l.amount, l.external_ref]);
      expect(match.length).toBe(1);
    }
  }, 120_000);

  it('follows identifiers inside saved filters when they are regenerated', async () => {
    const dest = await newUser();
    await restoreBackup(db.rpcFor(dest), original, { mode: 'fresh' });
    const [f] = await db.admin(`select filter_config from saved_filters where user_id = $1`, [dest]);
    const owned = await db.admin(`select (select count(*) from categories where id = $2 and user_id = $1)::int as cat,
      (select count(*) from subcategories where id = any($3::uuid[]) and user_id = $1)::int as subs`, [dest, f.filter_config.category, f.filter_config.subs]);
    expect(owned[0]).toEqual({ cat: 1, subs: 2 });
    expect(f.filter_config).toMatchObject({ year: 2025, ratio: 1.5, note: 'não é um id' });
  }, 120_000);

  it('restores a configuration-only backup into a fresh account, without any financial data', async () => {
    const cfg = (await backupOf(source, 'config')).backup;
    expect(Object.keys(cfg.data)).not.toContain('transactions');
    const dest = await newUser();
    await seedDefaultCategories(db, dest, SEEDS);
    const res = await restoreBackup(db.rpcFor(dest), cfg, { mode: 'fresh' });
    expect(res.report.kind).toBe('config');
    const back = (await backupOf(dest, 'config')).backup;
    expect(normalize(back)).toEqual(normalize(cfg));
    const [c] = await db.admin(`select (select count(*) from transactions where user_id = $1)::int as tx, (select count(*) from imports where user_id = $1)::int as imp,
      (select movements_updated_until from profiles where user_id = $1) as until, (select categorization_engine from profiles where user_id = $1) as engine`, [dest]);
    expect(c).toEqual({ tx: 0, imp: 0, until: null, engine: 'unified' });
  }, 120_000);

  it('an encrypted file restores exactly like the plain one', async () => {
    const s = await serializeBackup(original, 'uma-palavra-passe');
    const { raw } = await readBackupFile(s.bytes, 'uma-palavra-passe');
    const v = await validateBackup(raw, s.bytes.length);
    expect(v.ok).toBe(true);
    const dest = await newUser();
    const res = await restoreBackup(db.rpcFor(dest), v.backup!, { mode: 'fresh' });
    expect(res.report.fingerprint).toBe(original.metadata.source_fingerprint);
  }, 120_000);
});

describe('restore rules enforced by the database', () => {
  let source: string, backup: Backup;
  beforeAll(async () => {
    source = await newUser();
    await seedAccount(db, source, 150, 3);
    backup = (await backupOf(source)).backup;
  }, 120_000);

  it('refuses "conta nova" when the account has data or changed categories', async () => {
    const used = await newUser();
    await seedAccount(db, used, 5, 11);
    expect(await code(restoreBackup(db.rpcFor(used), backup, { mode: 'fresh' }))).toBe('BACKUP_ACCOUNT_NOT_EMPTY');
    const custom = await newUser();
    await seedDefaultCategories(db, custom, SEEDS);
    await db.admin(`insert into categories (user_id, name, group_type) values ($1, 'Minha categoria', 'Despesas')`, [custom]);
    expect((await db.rpcFor(custom)('backup_account_state')).fresh).toBe(false);
    expect(await code(restoreBackup(db.rpcFor(custom), backup, { mode: 'fresh' }))).toBe('BACKUP_ACCOUNT_NOT_EMPTY');
    expect((await db.admin(`select count(*)::int as c from categories where user_id = $1 and name = 'Minha categoria'`, [custom]))[0].c).toBe(1);
  }, 120_000);

  it('replaces existing data only with a fresh safety backup, and keeps original ids when free', async () => {
    const u = await newUser();
    await seedAccount(db, u, 80, 21);
    const mine = (await backupOf(u)).backup;
    const rpc = db.rpcFor(u);
    expect(await code(restoreBackup(rpc, mine, { mode: 'replace' }))).toBe('BACKUP_SAFETY_REQUIRED');
    const manual = await backupOf(u, 'full', 'manual');
    expect(await code(restoreBackup(rpc, mine, { mode: 'replace', safetyBackupId: manual.historyId }))).toBe('BACKUP_SAFETY_REQUIRED');
    const safety = await backupOf(u, 'full', 'safety');
    // Replace with another account's backup: content becomes that backup's.
    await restoreBackup(rpc, backup, { mode: 'replace', safetyBackupId: safety.historyId });
    expect(normalize((await backupOf(u)).backup)).toEqual(normalize(backup));
    // Restore the user's own safety backup: all ids are free again, so they are kept and the data is byte-identical.
    const safety2 = await backupOf(u, 'full', 'safety');
    const res = await restoreBackup(rpc, safety.backup, { mode: 'replace', safetyBackupId: safety2.historyId });
    expect(res.report.ids_regenerated).toBe(0);
    expect(await fingerprintOf(u)).toBe(mine.metadata.source_fingerprint);
    expect(await fingerprintOf(source)).toBe(backup.metadata.source_fingerprint);
  }, 120_000);

  it('aborts when anything changed after the safety backup, even with identical counts', async () => {
    const u = await newUser();
    await seedAccount(db, u, 40, 31);
    const rpc = db.rpcFor(u);
    const changes = [
      `update transactions set notes = 'alterada' where id = (select id from transactions where user_id = $1 limit 1)`,
      `update transactions set amount = amount + 0.01 where id = (select id from transactions where user_id = $1 limit 1)`,
      `update import_rules set priority = priority + 1 where id = (select id from import_rules where user_id = $1 limit 1)`,
      `update recurring_rules set amount = 1 where id = (select id from recurring_rules where user_id = $1 limit 1)`,
      `update imports set status = 'x' where id = (select id from imports where user_id = $1 limit 1)`,
      `update categories set name = name || '!' where id = (select id from categories where user_id = $1 limit 1)`,
      `update profiles set display_name = 'Outro' where user_id = $1`,
    ];
    for (const sql of changes) {
      const safety = await backupOf(u, 'full', 'safety');
      await db.admin(sql, [u]);
      const before = await fingerprintOf(u);
      expect(await code(restoreBackup(rpc, backup, { mode: 'replace', safetyBackupId: safety.historyId })), sql).toBe('BACKUP_DATA_CHANGED');
      expect(await fingerprintOf(u)).toBe(before);
    }
  }, 120_000);

  it('detects a change made after the upload and before the final step', async () => {
    const u = await newUser();
    await seedAccount(db, u, 30, 41);
    const safety = await backupOf(u, 'full', 'safety');
    const inner = db.rpcFor(u);
    const rpc: Rpc = async (fn, args) => {
      if (fn === 'backup_restore_commit') await db.admin(`insert into event_labels (user_id, name) values ($1, 'Durante o restauro')`, [u]);
      return inner(fn, args);
    };
    expect(await code(restoreBackup(rpc, backup, { mode: 'replace', safetyBackupId: safety.historyId }))).toBe('BACKUP_DATA_CHANGED');
    expect((await db.admin(`select count(*)::int as c from event_labels where user_id = $1 and name = 'Durante o restauro'`, [u]))[0].c).toBe(1);
    expect((await db.admin(`select count(*)::int as c from backup_private.restore_staging`))[0].c).toBe(0);
  }, 120_000);

  it('requires a recent sign-in for replacement', async () => {
    const u = await newUser();
    await seedAccount(db, u, 10, 51);
    const safety = await backupOf(u, 'full', 'safety');
    expect(await code(restoreBackup(db.rpcFor(u, { authAgeSeconds: 3600 }), backup, { mode: 'replace', safetyBackupId: safety.historyId }))).toBe('BACKUP_REAUTH_REQUIRED');
    // A background session refresh is not a sign-in, and a token without sign-in information is refused.
    const nowS = Math.floor(Date.now() / 1000);
    const refreshed = db.rpcFor(u, { amr: [{ method: 'password', timestamp: nowS - 7200 }, { method: 'token_refresh', timestamp: nowS - 2 }] });
    expect(await code(restoreBackup(refreshed, backup, { mode: 'replace', safetyBackupId: safety.historyId }))).toBe('BACKUP_REAUTH_REQUIRED');
    expect(await code(restoreBackup(db.rpcFor(u, { amr: [] }), backup, { mode: 'replace', safetyBackupId: safety.historyId }))).toBe('BACKUP_REAUTH_REQUIRED');
    // Signed in recently for the upload, but not any more at the final step.
    const fresh = db.rpcFor(u), stale = db.rpcFor(u, { authAgeSeconds: 3600 });
    const mixed: Rpc = (fn, args) => (fn === 'backup_restore_commit' ? stale : fresh)(fn, args);
    const before = await fingerprintOf(u);
    expect(await code(restoreBackup(mixed, backup, { mode: 'replace', safetyBackupId: safety.historyId }))).toBe('BACKUP_REAUTH_REQUIRED');
    expect(await fingerprintOf(u)).toBe(before);
  }, 120_000);

  it('a configuration backup cannot replace existing data', async () => {
    const u = await newUser();
    await seedAccount(db, u, 10, 61);
    const cfg = (await backupOf(source, 'config')).backup;
    const safety = await backupOf(u, 'full', 'safety');
    expect(await code(restoreBackup(db.rpcFor(u), cfg, { mode: 'replace', safetyBackupId: safety.historyId }))).toBe('BACKUP_MODE_NOT_ALLOWED');
    expect(await code(restoreBackup(db.rpcFor(u), cfg, { mode: 'fresh' }))).toBe('BACKUP_ACCOUNT_NOT_EMPTY');
    expect(await code(db.rpcFor(u)('backup_restore_begin', { p_mode: 'merge', p_kind: 'full', p_safety_backup: null }))).toBe('BACKUP_INVALID_REQUEST');
  }, 120_000);

  it('rolls everything back when the restore fails at the very last step', async () => {
    const u = await newUser();
    await seedAccount(db, u, 60, 71);
    const before = await fingerprintOf(u);
    const safety = await backupOf(u, 'full', 'safety');
    await db.exec(`create function public.zz_fail() returns trigger language plpgsql as $$ begin
      if new.entity_type = 'backup' and new.user_id = '${u}' then raise exception 'injected failure'; end if; return new; end $$;
      create trigger zz_fail before insert on public.audit_logs for each row execute function public.zz_fail();`);
    try {
      const err = await code(restoreBackup(db.rpcFor(u), backup, { mode: 'replace', safetyBackupId: safety.historyId }));
      expect(err).toBe('BACKUP_DB_ERROR');
    } finally {
      await db.exec(`drop trigger zz_fail on public.audit_logs; drop function public.zz_fail();`);
    }
    expect(await fingerprintOf(u)).toBe(before);
    const [left] = await db.admin(`select (select count(*) from backup_private.restore_operations where user_id = $1)::int as ops,
      (select count(*) from backup_private.restore_staging)::int as staging, (select count(*) from backup_private.restore_marker)::int as marker`, [u]);
    expect(left).toEqual({ ops: 0, staging: 0, marker: 0 });
    // And the same restore works once the cause is gone.
    const safety2 = await backupOf(u, 'full', 'safety');
    await restoreBackup(db.rpcFor(u), backup, { mode: 'replace', safetyBackupId: safety2.historyId });
    expect(normalize((await backupOf(u)).backup)).toEqual(normalize(backup));
  }, 120_000);

  it('rolls back when a value cannot be stored, leaving the account as it was', async () => {
    const dest = await newUser();
    await seedDefaultCategories(db, dest, SEEDS);
    const before = await fingerprintOf(dest);
    const bad: Backup = JSON.parse(JSON.stringify(backup));
    bad.data.transactions[10].amount = '123456789012345.00'; // does not fit the database column
    bad.metadata.source_fingerprint = (await fingerprintData('full', bad.data)).fingerprint;
    expect(await code(restoreBackup(db.rpcFor(dest), bad, { mode: 'fresh' }))).toBe('BACKUP_DB_ERROR');
    expect(await fingerprintOf(dest)).toBe(before);
    expect((await db.admin(`select count(*)::int as c from transactions where user_id = $1`, [dest]))[0].c).toBe(0);
  }, 120_000);

  it('rejects uploads with unknown fields, broken links, bad ids, duplicates or forbidden data types', async () => {
    const stageOne = async (mutate: (rows: any) => void, kind: 'full' | 'config' = 'full') => {
      const u = await newUser();
      const rpc = db.rpcFor(u);
      const { operation_id } = await rpc('backup_restore_begin', { p_mode: 'fresh', p_kind: kind, p_safety_backup: null });
      const rows: any = {
        profile: [{ display_name: 'x', currency: 'EUR', locale: 'pt-PT', date_format: 'DD/MM/YYYY', categorization_engine: 'legacy' }],
        profile_progress: [{ movements_updated_until: null }],
        categories: [{ id: '00000000-0000-4000-8000-000000000001', name: 'A', group_type: 'Despesas', is_active: 'true', sort_order: '0', created_at: null }],
        subcategories: [{ id: '00000000-0000-4000-8000-000000000002', category_id: '00000000-0000-4000-8000-000000000001', name: 'B', is_active: 'true', sort_order: '0', created_at: null }],
      };
      mutate(rows);
      return code((async () => {
        for (const [entity, list] of Object.entries(rows)) if ((list as any[]).length) await rpc('backup_restore_stage', { p_operation: operation_id, p_entity: entity, p_chunk: 0, p_rows: list });
        await rpc('backup_restore_seal', { p_operation: operation_id });
      })());
    };
    expect(await stageOne(() => undefined)).toBe('NO_ERROR');
    expect(await stageOne(r => { r.categories[0].user_id = '00000000-0000-4000-8000-000000000009'; })).toBe('BACKUP_INVALID_ROW');
    expect(await stageOne(r => { delete r.categories[0].name; })).toBe('BACKUP_INVALID_ROW');
    expect(await stageOne(r => { r.subcategories[0].category_id = '00000000-0000-4000-8000-000000000077'; })).toBe('BACKUP_BROKEN_REFERENCE');
    expect(await stageOne(r => { r.categories[0].id = 'ABC'; })).toBe('BACKUP_INVALID_ID');
    expect(await stageOne(r => { r.categories.push({ ...r.categories[0] }); })).toBe('BACKUP_DUPLICATE_ID');
    expect(await stageOne(r => { r.profile = []; })).toBe('BACKUP_INVALID_ROW');
    expect(await stageOne(r => { r.audit_logs = [{ id: 'x' }]; })).toBe('BACKUP_ENTITY_NOT_ALLOWED');
    expect(await stageOne(r => { r.imports = [{ id: 'x' }]; delete r.profile_progress; }, 'config')).toBe('BACKUP_ENTITY_NOT_ALLOWED');
  }, 120_000);
});

describe('security of the restore operation', () => {
  let source: string, backup: Backup;
  beforeAll(async () => {
    source = await newUser();
    await seedAccount(db, source, 40, 5);
    backup = (await backupOf(source)).backup;
  }, 120_000);

  /** Begin, upload and seal, without the final step. */
  async function prepared(u: string) {
    const rpc = db.rpcFor(u);
    let op = '';
    const stop: Rpc = async (fn, args) => {
      if (fn === 'backup_restore_begin') { const r = await rpc(fn, args); op = r.operation_id; return r; }
      if (fn === 'backup_restore_commit') throw new Error('BACKUP_STOP_HERE');
      if (fn === 'backup_restore_cancel') return false;
      return rpc(fn, args);
    };
    await code(restoreBackup(stop, backup, { mode: 'fresh' }));
    return { op, hash: backup.metadata.source_fingerprint };
  }

  it('an operation is single use: a second run of the same operation is refused', async () => {
    const u = await newUser();
    const { op, hash } = await prepared(u);
    const rpc = db.rpcFor(u);
    await rpc('backup_restore_commit', { p_operation: op, p_payload_hash: hash });
    expect(await code(rpc('backup_restore_commit', { p_operation: op, p_payload_hash: hash }))).toBe('BACKUP_OPERATION_NOT_READY');
    expect(await code(rpc('backup_restore_stage', { p_operation: op, p_entity: 'categories', p_chunk: 99, p_rows: [{}] }))).toBe('BACKUP_OPERATION_NOT_OPEN');
    expect((await rpc('backup_restore_status', { p_operation: op })).status).toBe('committed');
    expect((await db.admin(`select count(*)::int as c from transactions where user_id = $1`, [u]))[0].c).toBe(40);
  }, 120_000);

  it('an expired operation cannot be used', async () => {
    const u = await newUser();
    const { op, hash } = await prepared(u);
    await db.admin(`update backup_private.restore_operations set expires_at = now() - interval '1 second' where id = $1`, [op]);
    expect(await code(db.rpcFor(u)('backup_restore_commit', { p_operation: op, p_payload_hash: hash }))).toBe('BACKUP_OPERATION_EXPIRED');
    expect((await db.admin(`select count(*)::int as c from transactions where user_id = $1`, [u]))[0].c).toBe(0);
  }, 120_000);

  it('the upload cannot change between validation and the final step', async () => {
    const u = await newUser();
    const { op, hash } = await prepared(u);
    const rpc = db.rpcFor(u);
    expect(await code(rpc('backup_restore_stage', { p_operation: op, p_entity: 'event_labels', p_chunk: 50, p_rows: [{ a: 1 }] }))).toBe('BACKUP_OPERATION_NOT_OPEN');
    expect(await code(rpc('backup_restore_commit', { p_operation: op, p_payload_hash: 'f'.repeat(64) }))).toBe('BACKUP_PAYLOAD_MISMATCH');
    // Even a change made directly in the database (which no API request can do) is caught.
    await db.admin(`update backup_private.restore_staging set rows = jsonb_set(rows, '{0,amount}', '"999999.99"') where operation_id = $1 and entity = 'transactions' and chunk = 0`, [op]);
    expect(await code(rpc('backup_restore_commit', { p_operation: op, p_payload_hash: hash }))).toBe('BACKUP_PAYLOAD_CHANGED');
    expect((await db.admin(`select count(*)::int as c from transactions where user_id = $1`, [u]))[0].c).toBe(0);
  }, 120_000);

  it('another user, a partner with full access and anonymous callers cannot touch an operation or its data', async () => {
    const owner = await newUser(), other = await newUser();
    await db.admin(`insert into partnerships (requester_id, target_email, target_id, status, permission_level) values ($1, 'p@test.local', $2, 'accepted', 'full')`, [owner, other]);
    const { op, hash } = await prepared(owner);
    const rpcOther = db.rpcFor(other);
    expect(await code(rpcOther('backup_restore_commit', { p_operation: op, p_payload_hash: hash }))).toBe('BACKUP_OPERATION_NOT_FOUND');
    expect(await code(rpcOther('backup_restore_stage', { p_operation: op, p_entity: 'categories', p_chunk: 9, p_rows: [{}] }))).toBe('BACKUP_OPERATION_NOT_FOUND');
    expect(await code(rpcOther('backup_restore_seal', { p_operation: op }))).toBe('BACKUP_OPERATION_NOT_FOUND');
    expect((await rpcOther('backup_restore_status', { p_operation: op })).status).toBe('not_found');
    expect(await rpcOther('backup_restore_cancel', { p_operation: op })).toBe(false);
    expect((await db.admin(`select count(*)::int as c from backup_private.restore_staging where operation_id = $1`, [op]))[0].c).toBeGreaterThan(0);
    for (const t of ['restore_staging', 'restore_operations', 'restore_id_map', 'restore_marker']) {
      await expect(db.queryAs(other, `select * from backup_private.${t}`)).rejects.toThrow(/permission denied/);
      await expect(db.queryAs(owner, `select * from backup_private.${t}`)).rejects.toThrow(/permission denied/);
    }
    await expect(db.queryAs(owner, `select backup_private.fingerprint(auth.uid(), 'full')`)).rejects.toThrow(/permission denied/);
    await expect(db.queryAs(owner, `select backup_private.cleanup_expired()`)).rejects.toThrow(/permission denied/);
    const anon = db.rpcFor(owner, { role: 'anon' });
    for (const fn of ['backup_account_state', 'backup_restore_cancel']) {
      expect(await code(anon(fn, fn === 'backup_restore_cancel' ? { p_operation: op } : {}))).toMatch(/permission denied/);
    }
    await db.rpcFor(owner)('backup_restore_cancel', { p_operation: op });
  }, 120_000);

  it('exports only the caller\'s own data, never a partner\'s, and history is owner-only', async () => {
    const a = await newUser(), b = await newUser();
    await seedAccount(db, a, 12, 81);
    await seedAccount(db, b, 7, 82);
    await db.admin(`insert into partnerships (requester_id, target_email, target_id, status, permission_level) values ($1, 'p2@test.local', $2, 'accepted', 'full')`, [a, b]);
    // The partner really can read the other's movements through normal access…
    expect((await db.queryAs(b, `select count(*)::int as c from transactions`))[0].c).toBe(19);
    // …but a backup contains only the caller's.
    const mine = (await backupOf(b)).backup;
    expect(mine.data.transactions.length).toBe(7);
    const aIds = new Set((await db.admin(`select id from transactions where user_id = $1`, [a])).map((r: any) => r.id));
    expect(mine.data.transactions.some(t => aIds.has(t.id))).toBe(false);
    await backupOf(a);
    expect((await db.queryAs(b, `select count(*)::int as c from backup_history where user_id <> auth.uid()`))[0].c).toBe(0);
    expect((await db.queryAs(b, `select count(*)::int as c from backup_history`))[0].c).toBe(1);
    await expect(db.queryAs(b, `insert into backup_history (user_id, kind, format_version, purpose, status, fingerprint) values (auth.uid(), 'full', '1.0.0', 'safety', 'completed', 'x')`)).rejects.toThrow(/permission denied/);
    await expect(db.queryAs(b, `update backup_history set status = 'completed'`)).rejects.toThrow(/permission denied/);
    // A safety backup of one user cannot authorise a replacement by another.
    const safetyA = await backupOf(a, 'full', 'safety');
    expect(await code(restoreBackup(db.rpcFor(b), backup, { mode: 'replace', safetyBackupId: safetyA.historyId }))).toBe('BACKUP_SAFETY_REQUIRED');
  }, 120_000);

  it('the demo account is refused by the database', async () => {
    const demo = await db.createUser('demo@demo.com');
    const rpc = db.rpcFor(demo);
    expect(await code(rpc('backup_account_state'))).toBe('BACKUP_DEMO_FORBIDDEN');
    expect(await code(exportBackup(rpc, { kind: 'full' }))).toBe('BACKUP_DEMO_FORBIDDEN');
    expect(await code(restoreBackup(rpc, backup, { mode: 'fresh' }))).toBe('BACKUP_DEMO_FORBIDDEN');
  }, 120_000);

  it('ordinary requests cannot switch off the movement rules', async () => {
    const u = await newUser();
    await seedAccount(db, u, 2, 91);
    expect((await db.queryAs(u, `select backup_private.is_restoring() as r`))[0].r).toBe(false);
    await expect(db.queryAs(u, `insert into backup_private.restore_marker (xid, pid, operation_id) values (pg_current_xact_id(), pg_backend_pid(), gen_random_uuid())`)).rejects.toThrow(/permission denied/);
    // Even after trying a made-up setting, a normal insert still gets its categorization filled in.
    const rows = await db.queryAs(u, `
      with s as (select set_config('app.restoring', 'on', true), set_config('backup.restoring', 'true', true))
      insert into transactions (user_id, date, amount, macro_group, category_id)
      select auth.uid(), '2025-01-01', 1, 'Despesas', (select id from categories where user_id = auth.uid() limit 1) from s
      returning categorization_method, direction, ingestion_source, categorized_at is not null as stamped`);
    expect(rows[0]).toEqual({ categorization_method: 'manual', direction: 'debit', ingestion_source: 'manual', stamped: true });
    expect((await db.admin(`select count(*)::int as c from backup_private.restore_marker`))[0].c).toBe(0);
  }, 120_000);

  it('privileged functions have a fixed search path and no public or anonymous execution', async () => {
    const fns = await db.admin(`
      select n.nspname || '.' || p.proname as name, p.prosecdef as definer, coalesce(array_to_string(p.proconfig, ','), '') as config,
             has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('public', p.oid, 'execute') as pub,
             has_function_privilege('authenticated', p.oid, 'execute') as auth
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where (n.nspname = 'backup_private') or (n.nspname = 'public' and p.proname like 'backup\\_%') order by 1`);
    expect(fns.length).toBeGreaterThan(20);
    for (const f of fns) {
      expect(f.config, f.name).toMatch(/search_path=pg_catalog/);
      expect(f.anon, f.name).toBe(false);
      expect(f.pub, f.name).toBe(false);
      if (f.name.startsWith('backup_private.')) expect(f.auth, f.name).toBe(f.name === 'backup_private.is_restoring');
      else { expect(f.auth, f.name).toBe(true); expect(f.definer, f.name).toBe(true); }
    }
  });
});

describe('temporary data and history', () => {
  it('cancel removes the upload, and the scheduled cleanup removes abandoned operations', async () => {
    const source = await newUser();
    await seedAccount(db, source, 20, 13);
    const backup = (await backupOf(source)).backup;
    const u = await newUser();
    const rpc = db.rpcFor(u);
    let op = '';
    const abandon: Rpc = async (fn, args) => {
      if (fn === 'backup_restore_begin') { const r = await rpc(fn, args); op = r.operation_id; return r; }
      if (fn === 'backup_restore_seal') throw new Error('browser closed');
      if (fn === 'backup_restore_cancel') return false;
      return rpc(fn, args);
    };
    await code(restoreBackup(abandon, backup, { mode: 'fresh' }));
    const staged = async () => (await db.admin(`select count(*)::int as c from backup_private.restore_staging where operation_id = $1`, [op]))[0].c;
    expect(await staged()).toBeGreaterThan(0);
    // Not yet 12 hours old: kept. Older: removed, with its rows.
    await db.admin(`select backup_private.cleanup_expired()`);
    expect(await staged()).toBeGreaterThan(0);
    await db.admin(`update backup_private.restore_operations set created_at = now() - interval '12 hours 1 minute' where id = $1`, [op]);
    expect((await db.admin(`select backup_private.cleanup_expired() as n`))[0].n).toBe(1);
    expect(await staged()).toBe(0);
    // Starting again also clears anything left by the same owner, and cancel works on its own.
    await code(restoreBackup(abandon, backup, { mode: 'fresh' }));
    expect(await staged()).toBeGreaterThan(0);
    expect(await rpc('backup_restore_cancel', { p_operation: op })).toBe(true);
    expect(await staged()).toBe(0);
  }, 120_000);

  it('history records metadata only, and only completed exports count', async () => {
    const u = await newUser();
    await seedAccount(db, u, 15, 17);
    const rpc = db.rpcFor(u);
    const ex = await exportBackup(rpc, { kind: 'full' });
    await finishExport(rpc, ex, { bytes: 4321, encrypted: true });
    const cfg = await exportBackup(rpc, { kind: 'config' });
    await finishExport(rpc, cfg, { bytes: 99, encrypted: false });
    const rows = await db.queryAs(u, `select * from backup_history order by created_at`);
    expect(Object.keys(rows[0]).sort()).toEqual(['completed_at', 'created_at', 'encrypted', 'file_size_bytes', 'fingerprint', 'format_version', 'id', 'kind', 'purpose', 'status', 'transaction_count', 'user_id']);
    expect(rows.map((r: any) => [r.kind, r.status, r.transaction_count, Number(r.file_size_bytes), r.encrypted, r.format_version]))
      .toEqual([['full', 'completed', 15, 4321, true, '1.0.0'], ['config', 'completed', 0, 99, false, '1.0.0']]);
    expect(await code(finishExport(rpc, ex, { bytes: 1, encrypted: false }))).toBe('BACKUP_INVALID_REQUEST');
  }, 120_000);

  it('a change to rows not yet read makes the export start over', async () => {
    const u = await newUser();
    await seedAccount(db, u, 1500, 19);
    const inner = db.rpcFor(u);
    let pages = 0;
    const rpc: Rpc = async (fn, args) => {
      const r = await inner(fn, args);
      if (fn === 'backup_export_page' && args?.p_entity === 'transactions' && ++pages === 1) {
        await db.admin(`update transactions set amount = amount + 1 where id = (select max(id::text)::uuid from transactions where user_id = $1)`, [u]);
      }
      return r;
    };
    const ex = await exportBackup(rpc, { kind: 'full' });
    // First read: the rows no longer match the fingerprint taken at the start. Second read: consistent.
    expect(ex.attempts).toBe(2);
    expect(ex.fingerprint).toBe(await fingerprintOf(u));
    expect((await db.queryAs(u, `select status from backup_history order by created_at`)).map((h: any) => h.status)).toEqual(['failed', 'started']);
    await finishExport(inner, ex, { bytes: 1, encrypted: false });
    expect((await validateBackup(JSON.parse(JSON.stringify(ex.backup)))).ok).toBe(true);
  }, 120_000);

  it('a change to rows already read is caught before the file is accepted', async () => {
    const u = await newUser();
    await seedAccount(db, u, 1500, 23);
    const inner = db.rpcFor(u);
    let pages = 0;
    const rpc: Rpc = async (fn, args) => {
      const r = await inner(fn, args);
      if (fn === 'backup_export_page' && args?.p_entity === 'transactions' && ++pages === 1) {
        await db.admin(`update transactions set notes = 'mudou a meio' where id = (select min(id::text)::uuid from transactions where user_id = $1)`, [u]);
      }
      return r;
    };
    // The rows read still describe the state at the start, so the read itself is consistent…
    const ex = await exportBackup(rpc, { kind: 'full' });
    expect(ex.attempts).toBe(1);
    expect(ex.backup.data.transactions.some(t => t.notes === 'mudou a meio')).toBe(false);
    // …but the database has moved on, so the final confirmation refuses the file.
    expect(ex.fingerprint).not.toBe(await fingerprintOf(u));
    expect(await code(finishExport(inner, ex, { bytes: 1, encrypted: false }))).toBe('BACKUP_EXPORT_CHANGED');
    expect((await db.queryAs(u, `select status from backup_history order by created_at desc limit 1`))[0].status).toBe('failed');
  }, 120_000);

  it('a file whose rows do not match the server fingerprint is never accepted', async () => {
    const u = await newUser();
    await seedAccount(db, u, 20, 29);
    const inner = db.rpcFor(u);
    // A faulty or truncated page: one movement silently missing from the response.
    const lossy: Rpc = async (fn, args) => {
      const r = await inner(fn, args);
      return fn === 'backup_export_page' && args?.p_entity === 'transactions' ? r.slice(1) : r;
    };
    expect(await code(exportBackup(lossy, { kind: 'full' }))).toBe('BACKUP_EXPORT_CHANGED');
    expect(await code(inner('backup_export_finish', { p_history: (await db.queryAs(u, `select id from backup_history limit 1`))[0].id, p_ok: true, p_file_size: 1, p_encrypted: false, p_client_fingerprint: 'f'.repeat(64) }))).toBe('BACKUP_INVALID_REQUEST');
    const ex = await exportBackup(inner, { kind: 'full' });
    const res = await inner('backup_export_finish', { p_history: ex.historyId, p_ok: true, p_file_size: 1, p_encrypted: false, p_client_fingerprint: 'f'.repeat(64) });
    expect(res).toEqual({ status: 'failed', reason: 'changed' });
  }, 120_000);
});

describe('size and duration with synthetic data', () => {
  const results: Record<string, unknown>[] = [];
  for (const size of [1000, 10000]) {
    it(`${size.toLocaleString('en')} movements: backup, encryption, validation and restore`, async () => {
      const src = await newUser(), dst = await newUser(), rep = await newUser();
      await seedAccount(db, src, size, size);
      const rpc = db.rpcFor(src);
      const t = () => performance.now();
      let t0 = t();
      const ex = await exportBackup(rpc, { kind: 'full' });
      const exportMs = t() - t0;
      t0 = t();
      const file = await serializeBackup(ex.backup, 'palavra-passe-de-teste');
      const encryptMs = t() - t0;
      await finishExport(rpc, ex, { bytes: file.bytes.length, encrypted: true });
      t0 = t();
      const { raw } = await readBackupFile(file.bytes, 'palavra-passe-de-teste');
      const decryptMs = t() - t0;
      const v = await validateBackup(raw, file.bytes.length);
      expect(v.errors).toEqual([]);
      t0 = t();
      const res = await restoreBackup(db.rpcFor(dst), v.backup!, { mode: 'fresh' });
      const restoreMs = t() - t0;
      expect(res.report.counts.transactions).toBe(size);
      expect(normalize((await backupOf(dst)).backup).transactions).toEqual(normalize(ex.backup).transactions);
      // Replace mode on an account that already holds the same volume.
      await restoreBackup(db.rpcFor(rep), v.backup!, { mode: 'fresh' });
      const safety = await backupOf(rep, 'full', 'safety');
      t0 = t();
      const res2 = await restoreBackup(db.rpcFor(rep), v.backup!, { mode: 'replace', safetyBackupId: safety.historyId });
      const replaceMs = t() - t0;
      results.push({
        movements: size, plain_bytes: file.plainBytes, encrypted_bytes: file.bytes.length,
        export_ms: Math.round(exportMs), encrypt_ms: Math.round(encryptMs), decrypt_ms: Math.round(decryptMs),
        validate_ms: v.durationMs, restore_fresh_ms: Math.round(restoreMs), restore_fresh_upload_ms: res.uploadMs,
        restore_fresh_commit_ms: res.commitMs, fresh_lock_ms: res.report.timings_ms.write_lock_held,
        restore_replace_ms: Math.round(replaceMs), restore_replace_commit_ms: res2.commitMs,
        replace_lock_ms: res2.report.timings_ms.write_lock_held, upload_requests: res.chunks,
      });
      mkdirSync('/tmp/backup-tests', { recursive: true });
      writeFileSync('/tmp/backup-tests/measurements.json', JSON.stringify(results, null, 2));
    }, 600_000);
  }
});
