# Backup and restore ("Cópias de Segurança")

Portable, versioned JSON backups of one owner's data, created and encrypted in the browser, restored atomically by the database. The format and the logic in `src/lib/backup/` do not depend on Lovable services or on React.

## 1. File format

```json
{
  "metadata": {
    "application": "Minhas Finanças",
    "backup_version": "1.0.0",
    "schema_version": "1.0.0",
    "backup_type": "full | config",
    "created_at": "ISO-8601 UTC",
    "record_counts": { "<entity>": 0 },
    "financial_totals": { "…": "full backups only, otherwise null" },
    "source_fingerprint": "sha-256 hex",
    "exclusions": [{ "item": "…", "reason": "…" }],
    "checksum": { "algorithm": "SHA-256", "canonicalization": "sorted-keys-json-v1", "value": "sha-256 hex" }
  },
  "data": { "<entity>": [ { "…": "…" } ] }
}
```

File names (UTC time): `minhas-financas-completo-YYYY-MM-DD-HHmmss.json`, `minhas-financas-configuracao-YYYY-MM-DD-HHmmss.json`; encrypted files add `.enc`.

Value rules
- Amounts and other decimals: strings exactly as the database prints them (`"12.50"`, `"-750.00"`). Never floating point.
- Dates `YYYY-MM-DD`; timestamps as the database prints them in UTC with microseconds (`2024-01-02T03:04:05.123456+00:00`).
- Booleans and integers are JSON booleans and numbers; `null` stays `null`; text is UTF-8, untouched.
- JSON columns (`import_rules.conditions`, `saved_filters.filter_config`, `import_rows.raw_data`) are stored as JSON. Numbers inside them must be writable without exponent (a value such as `1e21` stops the export instead of being rounded).
- No user ids anywhere. Rows are ordered by `id`.

### Canonical form (`sorted-keys-json-v1`)
UTF-8; object keys sorted by Unicode code point; no whitespace; arrays keep their order; strings escaped as `JSON.stringify`; numbers without exponent and without trailing zeros; `-0` is `0`. Implemented twice and tested to be identical: `canonicalJson()` in `src/lib/backup/canonical.ts` and `backup_private.canon()` in the database.

### Checksum
`checksum.value` = SHA-256 of the canonical form of `{ "metadata": <metadata without checksum>, "data": <data> }`. It detects accidental corruption. It is not proof that a file is trustworthy: anyone can recompute it.

### Fingerprint
A second hash, computable by both the browser and the database, over the rows in transport form (every plain value as text or null, JSON columns as JSON):
- per entity: SHA-256 of the canonical rows, ordered by `id`, joined with `\n`;
- overall: SHA-256 of the lines `entity:count:hash` joined with `\n`, entities in restore order.

It is used to (a) prove a paginated export is one consistent state, (b) prove the uploaded rows are the validated file, (c) detect any change since the safety backup, (d) compare every restored record with the backup.

### Financial totals (`metadata.financial_totals`)
`transaction_count`, `first_date`, `last_date`; `raw` (every movement) and `kpi_adjusted` (without duplicates and without movements excluded from KPIs) per currency with `income`, `expenses`, `investments`, `net` (= income − expenses − investments, as the dashboard) and `count`; `by_year` per year, currency and group; `breakdown_hash` and `breakdown_groups` over the totals by month, currency, bank, category, direction and group. All sums are exact integer cents; negative amounts keep their sign.

### Encryption envelope (`*.json.enc`)
```json
{ "format": "minhas-financas-backup-encrypted", "envelope_version": "1.0.0", "cipher": "AES-256-GCM",
  "kdf": { "name": "PBKDF2", "hash": "SHA-256", "iterations": 600000, "salt": "base64(16 bytes)" },
  "iv": "base64(12 bytes)", "ciphertext": "base64" }
```
The ciphertext is the whole backup JSON, metadata included. Key = PBKDF2-HMAC-SHA-256(password, salt, iterations) → 256 bits. Web Crypto only, in the browser. A wrong password and a modified file fail the same way (GCM authentication). To decrypt outside the app: derive the key with the parameters in the envelope and AES-GCM-decrypt `ciphertext` (the last 16 bytes are the tag) with `iv`.

### Versions
`backup_version` newer (major or minor) than the app's → refused with a clear message. Older versions go through `MIGRATIONS` in `src/lib/backup/migrations.ts` (empty: 1.0.0 is the first format). A format change needs: new version, a migration entry, updates to `schema.ts` and to `backup_private.entities()`/`refs()`.

## 2. Data dictionary and coverage

Entities in restore order. "Full" = `backup_type: full`; "Config" = `config`.

| Entity (table) | Full | Config | Fields |
|---|---|---|---|
| `profile` (profiles) | yes | yes | display_name, currency, locale, date_format, categorization_engine |
| `profile_progress` (profiles) | yes | no | movements_updated_until |
| `categories` | yes | yes | id, name, group_type, is_active, sort_order, created_at |
| `subcategories` | yes | yes | id, category_id→categories, name, is_active, sort_order, created_at |
| `event_labels` | yes | yes | id, name, description, color, created_at, is_active |
| `recurring_rules` | yes | yes | id, name, amount, frequency, start_date, end_date, category_id, subcategory_id, macro_group, notes, is_active, created_at, updated_at, day_of_period |
| `fuel_cards` | yes | yes | id, card_name, monthly_limit, income_subcategory_id→subcategories, effective_from, effective_to, is_active, created_at, updated_at, card_type, limit_type |
| `card_expense_subcategories` | yes | yes | id, card_id→fuel_cards, subcategory_id→subcategories, created_at |
| `import_rules` | yes | yes | id, bank_source, rule_type, match_field, match_pattern, category_id, subcategory_id, macro_group, priority, auto_learned, is_active, hit_count, last_used_at, created_at, updated_at, recurring_rule_id, name, conditions (JSON), account_ref |
| `budgets` | yes | yes | id, category_id, subcategory_id, amount, month, year, created_at, updated_at |
| `saved_filters` | yes | yes | id, name, filter_config (JSON), created_at |
| `imports` | yes | no | id, filename, total_rows, imported_rows, duplicate_rows, error_rows, status, created_at, bank_source |
| `import_rows` | yes | no | id, import_id→imports, row_number, raw_data (JSON), status, error_message, is_duplicate, created_at |
| `transactions` | yes | no | all 34 business columns: id, date, category_id, subcategory_id, amount, notes, macro_group, import_id, is_duplicate, is_recurring, recurring_rule_id, event_label, is_extraordinary, exclude_from_kpis, created_at, updated_at, fuel_card_id, linked_transaction_id, auto_generated, bank_source, external_ref, original_description, normalized_description, counterparty, booking_date, value_date, currency, direction, transaction_type, account_ref, ingestion_source, categorization_method, categorized_by_rule_id, categorized_at |
| `bank_update_dates` | yes | no | id, bank_source, last_date, updated_at |

Relationships. Enforced by the database (a broken one rejects the file): every `→` above, plus on `transactions`: category_id, subcategory_id, import_id, recurring_rule_id, fuel_card_id, linked_transaction_id (self, cycles allowed), categorized_by_rule_id; on `recurring_rules` and `budgets`: category_id, subcategory_id. Not enforced by the database (`import_rules.category_id`, `.subcategory_id`, `.recurring_rule_id`): mapped when the target exists, otherwise kept as they were and reported as a warning. `transactions.event_label` holds the event's name, so it needs no mapping. Identifiers found inside `saved_filters.filter_config` follow the identifier map.

Excluded, always: `user_id` columns, `profiles.id`/`avatar_url`/`created_at`/`updated_at`, `audit_logs`, `partnerships`, `telegram_user_links`, `telegram_bot_state`, `backup_history`, everything in `backup_private`, and all authentication data. The app uses no file storage, so there are no external files to include.

Nothing is dropped silently: `backup_private.unsupported()` lists any column of a backed-up table, or any new table with a `user_id` column, that the format does not know, and the export refuses to run until the format is extended.

## 3. Export

1. `backup_export_begin(kind, purpose, format_version)` → history row (`started`), fingerprint F0, counts, field lists (compared with `schema.ts`).
2. `backup_export_page(entity, after_id, limit ≤ 1000)` in keyset pages until an entity is exhausted.
3. The browser computes the fingerprint F1 of the rows it actually received. F1 ≠ F0 → the read is discarded and repeated (up to 3 times).
4. The file is built, encrypted and measured in the browser.
5. `backup_export_finish(history, ok, size, encrypted, F1)` recomputes the fingerprint F2 in the database. Only F0 = F1 = F2 marks the export `completed`; only then is the download offered.

So the file is byte-for-byte the state the database had at one moment, with no row lost, duplicated or changed between pages. Nothing is stored server-side except the history row (date, type, version, movement count, size, encrypted, status, fingerprint).

## 4. Restore

Modes: `fresh` (account holds nothing but the app's default categories, even if created twice; they are replaced) and `replace` (full backups only). Configuration backups restore only as `fresh`. No merge.

1. `backup_restore_begin(mode, kind, safety_backup)` → single-use operation id, valid 60 minutes. Removes any unfinished operation of the same owner. Checks the mode rules already here.
2. `backup_restore_stage(operation, entity, chunk, rows)` → uploads rows (≤ 1000 rows per call; the app sends ≤ 500 rows and ≤ ~1 MB).
3. `backup_restore_seal(operation)` → validates field sets, id format, duplicates and enforced relationships, freezes the upload and returns its fingerprint, which the browser compares with the validated file.
4. `backup_restore_commit(operation, fingerprint)` → one transaction:
   - `lock_timeout` 5 s; per-owner advisory lock (one restore at a time);
   - operation must be the caller's, sealed, unexpired, unused; the uploaded rows are re-fingerprinted and must equal the confirmed fingerprint;
   - short write lock (`SHARE ROW EXCLUSIVE`, reads unaffected) on the 13 data tables;
   - under the lock: mode rules again; for `replace`, sign-in within 10 minutes (real sign-in methods only, a token refresh does not count), a `completed` safety backup of the caller from the last 60 minutes, and current fingerprint = safety backup fingerprint;
   - delete (reverse order): import_rows, transactions, bank_update_dates, imports, budgets, saved_filters, import_rules, card_expense_subcategories, fuel_cards, recurring_rules, event_labels, subcategories, categories (`fresh`: only subcategories and categories);
   - identifier map per entity: the original id is kept when no row uses it, otherwise a new UUID;
   - insert (dependency order): categories, subcategories, event_labels, recurring_rules, fuel_cards, card_expense_subcategories, import_rules, budgets, saved_filters, imports, import_rows, transactions, bank_update_dates; then preferences. Each table is one statement, so movements linking to each other need no second pass and no timestamp is touched;
   - verification: fingerprint of the restored rows, translated back to the backup's identifiers, must equal the backup's (every record, every field); totals by month (hence year), currency, bank, category, direction and group must match exactly; any difference raises and everything rolls back;
   - one `audit_logs` row (`action = restore`, `entity_type = backup`, counts only); uploaded rows and the map are deleted; the operation becomes `committed` with its report.
5. On any failure the browser calls `backup_restore_cancel(operation)` in a separate request (separate transaction). `backup_restore_status(operation)` tells the outcome when the answer to step 4 is lost.

Triggers and jobs during a restore: `set_transaction_categorization_meta` returns the row untouched while `backup_private.is_restoring()` is true. That function reads `backup_private.restore_marker`, which only the commit routine can write and only for its own transaction, so no API request can switch the trigger off. The daily recurring job is unaffected: restored movements keep their link to the restored rule, so "already generated today" still holds.

## 5. Temporary data retention

`backup_private.restore_staging` holds decrypted rows only between step 2 and the end of the operation. It is deleted inside a successful commit, by cancel, by the next `begin` of the same owner, and by the scheduled job below. No API role has any privilege on `backup_private` tables; partners have no path to them.

Scheduled cleanup (required in every installation):

```sql
SELECT cron.schedule('cleanup-backup-restore-staging', '34 3,15 * * *',
  $$SELECT backup_private.cleanup_expired();$$);
```
It deletes operations older than 12 hours and runs every 12 hours, so nothing survives 24 hours. It must be created by the owner of the functions (the role that ran the migrations).

## 6. Database objects and security

- `public.backup_history`: `SELECT` for the owner only (`user_id = auth.uid()`, no partnership clause); no insert/update/delete privilege for API roles.
- Schema `backup_private` (not exposed by the API): tables `restore_operations`, `restore_staging`, `restore_id_map`, `restore_marker` (RLS on, no policies, no grants); helper functions with execution revoked from every API role except `is_restoring()`.
- Entry points in `public` (`backup_account_state`, `backup_export_begin/page/finish`, `backup_restore_begin/stage/seal/commit/cancel/status`): `SECURITY DEFINER`, `search_path = pg_catalog` with every object schema-qualified, execute revoked from `PUBLIC` and `anon`, granted to `authenticated` only. Each starts with `backup_private.require_owner()`: the owner is `auth.uid()`, never a parameter; anonymous callers and the demo account are refused.
- Dynamic SQL only ever interpolates table names from the fixed list in `backup_private.entities()`; file contents are always parameters or JSON values, never SQL.
- Existing privileged functions were reviewed and left unchanged: `get_partner_id`, `get_partner_permission`, `is_partnership_member`, `find_user_id_by_email` (fixed search path, signed-in callers only) and `handle_new_user` (trigger only). Note for a later decision: `find_user_id_by_email` lets any signed-in user learn whether an email has an account; it is used by partnership invites.

## 7. Limits

50,000 rows per entity (enforced by the database while staging) and 50 MB per file (checked before reading and before offering a download). Warnings from 80%. Encryption adds about one third to the size. Requests: export pages ≤ 1,000 rows; uploads ≤ 500 rows and ≤ ~1 MB. Timeouts: lock wait 5 s; the heavy entry points declare `statement_timeout = 120s` (see "Unverified" in the report).

## 8. Restoring into an independent Supabase project

1. Create the project. Extensions: `pg_cron` and `pg_net` (used by the daily recurring job), `pgcrypto`/`uuid-ossp` as provided by default. Backup and restore itself needs no extension beyond `pg_cron` for the cleanup job.
2. Apply the SQL files in this order: every file in `supabase/migrations/` by name, then `drizzle/migrations/0000…` to `0003…` in order. They create all tables, row-level security policies, functions and triggers.
3. Scheduled jobs (they are project state, not part of the migrations):
   - the cleanup job in section 5 (required);
   - `generate-recurring-daily` at `0 6 * * *`, calling the `generate-recurring` function over HTTP (optional feature);
   - `cleanup-job-history-daily`: `DELETE FROM cron.job_run_details WHERE start_time < now() - interval '7 days'` at `41 2 * * *`.
4. Authentication: email and password sign-in enabled. Accounts and passwords are not part of a backup: each person signs up again in the new project.
5. Edge Functions to deploy from `supabase/functions/`: `generate-recurring` (daily recurring movements), `seed-demo` (demo data), `telegram-link` and `telegram-poll` (switched off; optional). Secrets by name: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`; only for Telegram: `TELEGRAM_API_KEY`, `LOVABLE_API_KEY`.
6. Front end environment variables by name: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_SUPABASE_PROJECT_ID`.
7. Storage: none required.
8. Sign up, open Integrações › Cópias de Segurança › Restaurar, choose the file, "Restaurar numa conta nova".

Remaining Lovable-specific parts (none are used by backup and restore): the generated client `src/integrations/supabase/client.ts` with `previewAuthStorage.ts` (falls back to the browser's own storage outside Lovable previews), the dev-only build plugins `lovable-tagger`, `@lovable.dev/vite-plugin-dev-server-bridge` and `@lovable.dev/vite-plugin-hmr-gate`, and the Telegram function, which talks to Telegram through the Lovable connector gateway and would need the bot token wired directly.

## 9. Code map

`src/lib/backup/`: `schema.ts` (entities, fields, relationships, row validation), `canonical.ts`, `fingerprint.ts`, `crypto.ts`, `serialize.ts`, `validate.ts`, `reconcile.ts`, `migrations.ts`, `limits.ts`, `export.ts`, `restore.ts`, `report.ts`, `errors.ts`. `export.ts` and `restore.ts` take a plain `rpc(name, args)` function, so the same code runs in the app, in tests and could run in a future scheduled job.
UI: `src/components/integracoes/backup/`. Tests: `src/test/backup/` (isolated in-process database) and `scripts/backup-concurrency-test.ts` (local PostgreSQL only; refuses any other host).

## 10. Rollback of the database change

No financial data is touched by the migrations or by this rollback.

```sql
SELECT cron.unschedule('cleanup-backup-restore-staging');
-- 1. Put the movement trigger function back: run the CREATE OR REPLACE FUNCTION
--    public.set_transaction_categorization_meta() statement from
--    drizzle/migrations/0001_transaction_categorization_meta_trigger.sql (the version without the restore guard).
-- 2. Then remove the new objects:
DROP FUNCTION IF EXISTS public.backup_account_state(), public.backup_export_begin(text, text, text),
  public.backup_export_page(text, uuid, integer), public.backup_export_finish(uuid, boolean, bigint, boolean, text),
  public.backup_restore_begin(text, text, uuid), public.backup_restore_stage(uuid, text, integer, jsonb),
  public.backup_restore_seal(uuid), public.backup_restore_commit(uuid, text),
  public.backup_restore_cancel(uuid), public.backup_restore_status(uuid);
DROP SCHEMA backup_private CASCADE;
DROP TABLE public.backup_history;
DROP INDEX IF EXISTS public.idx_transactions_linked_transaction_id;
```
Step 1 must come before `DROP SCHEMA`, because the current trigger function calls `backup_private.is_restoring()`.

## 11. Known limitations

- A restore into a second real Supabase project has not been run; see the report.
- After "Substituir dados existentes", older entries in Logs can point to movements that received new identifiers and can no longer be rolled back from Logs.
- A backup without any category, restored into an account, makes the app create its default categories again on the next load.
- Rule usage counters (`hit_count`, `last_used_at`) are restored as saved. The profile picture link is not restored.
- Numbers inside JSON columns must be expressible without exponent.
- Other users' writes to the same tables wait while a restore holds its write lock (measured: about 0.6 s at 1,000 movements and 3 s at 10,000 on a local PostgreSQL 17).
