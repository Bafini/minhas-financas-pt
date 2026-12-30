/**
 * Isolated in-process PostgreSQL (PGlite) built from the repository's own migrations.
 * Used only by tests: nothing here ever connects to the live database.
 */
import { PGlite } from '@electric-sql/pglite';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();

/** Stand-ins for what a hosted Supabase project provides before the app's migrations run. */
export const PREAMBLE_SQL = `
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE SCHEMA extensions;
CREATE SCHEMA cron;
CREATE SCHEMA net;
CREATE TABLE auth.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text,
  raw_user_meta_data jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now()
);
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(auth.jwt() ->> 'sub', '')::uuid
$$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT coalesce(auth.jwt() ->> 'role', 'anon')
$$;
CREATE TABLE cron.job (jobid bigserial PRIMARY KEY, jobname text UNIQUE, schedule text, command text, active boolean DEFAULT true);
CREATE FUNCTION cron.schedule(job_name text, schedule text, command text) RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO cron.job (jobname, schedule, command) VALUES (job_name, schedule, command)
  ON CONFLICT (jobname) DO UPDATE SET schedule = excluded.schedule, command = excluded.command RETURNING jobid
$$;
CREATE FUNCTION cron.unschedule(job_name text) RETURNS boolean LANGUAGE sql AS $$
  WITH d AS (DELETE FROM cron.job WHERE jobname = job_name RETURNING 1) SELECT EXISTS (SELECT 1 FROM d)
$$;
CREATE FUNCTION net.http_post(url text, headers jsonb DEFAULT '{}'::jsonb, body jsonb DEFAULT '{}'::jsonb, params jsonb DEFAULT '{}'::jsonb, timeout_milliseconds int DEFAULT 5000) RETURNS bigint LANGUAGE sql AS $$ SELECT 1::bigint $$;
GRANT USAGE ON SCHEMA public, auth TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated, service_role;
`;

function sqlFiles(dir: string): string[] {
  const full = join(ROOT, dir);
  if (!existsSync(full)) return [];
  return readdirSync(full).filter(f => f.endsWith('.sql')).sort().map(f => join(full, f));
}

/** Statements that only make sense on the hosted platform. */
export function adapt(sql: string): string {
  return sql
    .replace(/^\s*CREATE EXTENSION[^;]*;/gim, '')
    .replace(/--> statement-breakpoint/g, '');
}

export const MIGRATION_FILES = () => [
  ...sqlFiles('supabase/migrations'),
  ...sqlFiles('drizzle/migrations'),
  ...sqlFiles('supabase/pending'),
];

export interface TestDb {
  pg: PGlite;
  /** Create a user the way sign-up does (the profile trigger runs). */
  createUser(email: string): Promise<string>;
  /** Run a callback as a signed-in user: API role, token claims, one request = one transaction. */
  rpcFor(userId: string, opts?: { email?: string; authAgeSeconds?: number; role?: string; amr?: unknown[] }): (fn: string, args?: Record<string, unknown>) => Promise<any>;
  /** Run SQL as the given signed-in user through the API role (row-level security applies). */
  queryAs(userId: string, sql: string, params?: unknown[]): Promise<any[]>;
  admin(sql: string, params?: unknown[]): Promise<any[]>;
  /** Several statements at once, without parameters. */
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

export async function createTestDb(): Promise<TestDb> {
  const pg = new PGlite();
  await pg.exec(PREAMBLE_SQL);
  for (const file of MIGRATION_FILES()) {
    try {
      await pg.exec(adapt(readFileSync(file, 'utf8')));
    } catch (e: any) {
      throw new Error(`Migration failed in test database: ${file}: ${e.message}`);
    }
  }
  const emails = new Map<string, string>();

  const claims = (userId: string, opts?: { email?: string; authAgeSeconds?: number; role?: string; amr?: unknown[] }) => JSON.stringify({
    sub: userId,
    role: opts?.role ?? 'authenticated',
    email: opts?.email ?? emails.get(userId) ?? null,
    amr: opts?.amr ?? [{ method: 'password', timestamp: Math.floor(Date.now() / 1000) - (opts?.authAgeSeconds ?? 5) }],
  });

  const asUser = async <T,>(userId: string, opts: any, run: (tx: any) => Promise<T>): Promise<T> =>
    pg.transaction(async tx => {
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [claims(userId, opts)]);
      await tx.exec(`set local role ${opts?.role === 'anon' ? 'anon' : 'authenticated'}`);
      return run(tx);
    }) as Promise<T>;

  return {
    pg,
    async createUser(email) {
      const r = await pg.query<{ id: string }>(`insert into auth.users (email) values ($1) returning id`, [email]);
      emails.set(r.rows[0].id, email);
      return r.rows[0].id;
    },
    rpcFor(userId, opts) {
      return async (fn, args = {}) => asUser(userId, opts, async tx => {
        const keys = Object.keys(args);
        const call = keys.map((k, i) => `${k} => $${i + 1}`).join(', ');
        const params = keys.map(k => {
          const v = (args as any)[k];
          return v !== null && typeof v === 'object' ? JSON.stringify(v) : v;
        });
        const r = await tx.query(`select public.${fn}(${call}) as result`, params);
        return (r.rows[0] as any).result;
      });
    },
    queryAs(userId, sql, params = []) {
      return asUser(userId, undefined, async tx => (await tx.query(sql, params)).rows);
    },
    async admin(sql, params = []) {
      return (await pg.query(sql, params)).rows;
    },
    async exec(sql) { await pg.exec(sql); },
    close: () => pg.close(),
  };
}
