# Cópias de Segurança: portable backup and restore

A new "Cópias de Segurança" tab in Integrações that creates an encrypted, versioned JSON backup of your own data and restores it into an empty account or over your existing data, including under a different user and a different Supabase project. The existing CSV import and export stay exactly as they are. All texts in pt-PT, in the current style.

## What I found in the current app

- 18 tables. Your account holds 7,784 movements, 15 categories, 82 subcategories, 396 rules, 16 recurring rules, 2 cards (4 eligible subcategories), 35 imports, 3 bank dates; budgets, saved filters and raw import rows are empty today.
- Amounts have 2 decimals, and 38 movements have negative amounts; both must survive unchanged.
- A movement's event is stored as the event's name, not its id (all 885 tagged movements match an event by name).
- Rules point to categories, subcategories and recurring rules without database-enforced links, so the restore must check those itself.
- Rule conditions hold only `match` and `items` (text and amounts, no ids). Saved filters are not used by any screen yet.
- A new account gets 15 default categories created by the app on first load; some accounts received them more than once.
- Users cannot delete import history today, so replacing data needs a server-side routine.
- When a movement is inserted, an automatic step fills empty categorization fields and stamps the current time; another stamps "updated at" on every change. Both would alter history during a restore unless bypassed.
- The daily recurring job skips a rule when a movement for that rule and day exists, so restored links must stay intact.
- No file storage is used. `avatar_url` is the only external reference.
- Shared access lets a partner read your tables, so "own data only" needs an explicit owner filter on the server.

## Data coverage

| Data | Full | Config only | Notes |
|---|---|---|---|
| Preferences (name, currency, locale, date format, categorization engine) | yes | yes | account identity never touched |
| "Movements updated until" date | yes | no | |
| Categories, subcategories (active and inactive) | yes | yes | |
| Cards and eligible subcategories | yes | yes | |
| Categorization rules (all fields, previous and unified) | yes | yes | usage counters included |
| Recurring rules, budgets, events, saved filters | yes | yes | |
| Movements (all 35 fields) | yes | no | |
| Import history, raw import rows, bank update dates | yes | no | |
| Logs, partnerships, Telegram link and state, avatar link, passwords, sessions, keys, user ids | no | no | listed as excluded in the file and the preview |

Any column that exists in the database but is not in the format's field list stops the export with a clear message instead of being dropped.

## Screen

1. Criar cópia de segurança: choice between "Cópia completa" and "Apenas configuração", record counts per type, password and confirmation (encryption on by default, with the warning that a forgotten password cannot be recovered), an explicit warning and confirmation for an unencrypted file, progress, then a direct download. Nothing is stored in the cloud.
2. Restaurar cópia de segurança: drag-and-drop or file button, then a wizard:
   - Selecionar ficheiro (and password when encrypted)
   - Validar cópia
   - Pré-visualização: table with Tipo de dados, Registos atuais, Registos na cópia, Resultado previsto; date, version and type of the backup; first and last movement date; number of movements; income, expenses and net per currency, shown both as raw totals and as dashboard totals (excluding duplicates and movements left out of KPIs); warnings and exclusions
   - Confirmação and Relatório (downloadable), ending with "Cópia de segurança restaurada com sucesso."
3. Informação e ajuda: what is included and excluded, how to store the file safely, how to restore into a new installation, and that this does not replace a full database backup.

The tab is disabled, with an explanation, in the demo account and while viewing a partner's profile; the server refuses both too.

## Restore modes

- Restaurar numa conta nova: allowed only when the account has no movements, imports, rules, cards, recurring rules, budgets, events or saved filters, and its categories are exactly the app's defaults (even if created more than once). The defaults are replaced by the backup's categories. Anything you created blocks this mode with the reason.
- Substituir dados existentes (full backups only): a fresh safety backup must be created and downloaded first; the screen lists exactly what is replaced; you type RESTAURAR and enter your password again.
- Config-only backups restore only into a fresh account; they are blocked when movements or other dependent data exist.
- No merging of movements in this release.

After a restore the app refreshes all data, the active profile and dashboards, and writes one log entry with counts only.

## Phases

1. Format and local pieces: field lists, validation, canonical form and checksum, encryption, version handling, tests.
2. Export: server snapshot, count check, download, create screen.
3. Restore engine: staging, validation on the server, id mapping, atomic replace, reconciliation, tests.
4. Wizard, report, help section, disabled states.
5. `docs/backup-restore.md`, end-to-end run with throwaway accounts, final report of what was and was not tested.

## Technical details

Format
- `{ metadata, data }`, `backup_version` and `schema_version` 1.0.0, application "Minhas Finanças". Amounts as decimal strings, dates and timestamps as the database's own text, nulls and booleans kept. No user ids in the file.
- Checksum: SHA-256 over the UTF-8 bytes of the canonical JSON of `{metadata without checksum, data}`; canonical means object keys sorted, no whitespace, arrays in stored order (ordered by id), no floating-point numbers. Detects corruption only.
- Encrypted file `…​.json.enc`: envelope with format version, PBKDF2-SHA-256 (600,000 iterations), 16-byte salt, 12-byte IV, AES-256-GCM, ciphertext of the whole backup. Web Crypto only, in the browser; password never stored or sent.
- Names: `minhas-financas-completo-YYYY-MM-DD-HHmmss.json[.enc]`, `minhas-financas-configuracao-…`.
- Limits: 50 MB, 200,000 movements. Newer versions rejected; an explicit migration table for older ones (empty in 1.0.0).

Code (`src/lib/backup/`): `schema.ts` (Zod, strict field lists per entity), `canonical.ts`, `crypto.ts`, `serialize.ts`, `validate.ts` (types, enums, dates, amounts, duplicate ids, every reference, embedded ids in JSON fields), `migrations.ts`, `totals.ts` (reuses `eligible` from `insights.ts`), `export.ts`, `restore.ts`; UI in `src/components/integracoes/backup/`. No new runtime dependency.

Database (one migration)
- `backup_export(kind)`: one statement, so one consistent snapshot; filters on `auth.uid()` only; returns rows plus counts. The browser compares counts before offering the download.
- `backup_restore_staging` table (operation id, owner, entity, chunk, rows): RLS limited to the owner; the browser uploads in chunks; stale operations are cleared when a new one starts. No new scheduled job.
- `backup_restore_begin`, `backup_restore_commit(operation, mode)`, `backup_restore_cancel`: `SECURITY DEFINER`, fixed `search_path`, execute for `authenticated` only, owner always `auth.uid()`, demo account refused, replace mode requires a sign-in within the last 10 minutes (from the token's `amr` time).
- Commit, in one transaction: per-user advisory lock (one restore at a time) and a short lock on the financial tables; re-validation of the staged data; delete of the owner's rows in reverse order; id map per entity (original id kept when unused, otherwise a new one); inserts in the order categories, subcategories, events, recurring rules, cards, card subcategories, rules, budgets, saved filters, imports, import rows, movements, bank dates, preferences. Movements go in as one statement with links already mapped, so self-references and cycles need no later update.
- The two trigger functions on movements get a transaction-local "restoring" switch so history is not recategorized and timestamps stay original. Nothing else about them changes.
- Before commit: counts per entity, totals per year, currency and group, links, active rules, cards, recurring rules, budget totals, import counts and duplicate checks compared with the backup, independent of ids. Any difference raises and rolls everything back.
- RLS stays on everywhere; no service key in the browser; no financial content in logs.

Tests
- Vitest for format, checksum, encryption, wrong password, corruption, versions, accents, decimals and negatives, validation.
- Database behaviour (round trip, different user, 1,000+ and 10,000+ movements, cycles, cards, recurring, rules, CGD/Revolut/WiZink history, re-import duplicates, defaults, rollback on failure, cross-user access, concurrency) in an in-process Postgres (PGlite, dev-only) built from the repository's migrations, with synthetic data.
- One real run in the app with two throwaway accounts and small synthetic data, removed afterwards. Your account is only read.

Docs: `docs/backup-restore.md` with format, data dictionary, exclusions, encryption, id mapping, order, functions, and the steps for a new Supabase project (apply `supabase/migrations` then `drizzle/migrations`, recreate the daily recurring schedule, sign up, restore).

## Risks and limits

- There is only one database for preview and the published app, so "isolated" means the in-process database plus throwaway accounts; a restore into a second real Supabase project cannot be run from here and will be stated as untested.
- If the in-process database cannot run parts of the schema, those tests move to throwaway accounts and I will say which.
- A restore is a burst of writes on a Tiny instance that has had disk-activity warnings; expect it to take longer at busy hours.
- After "Substituir", older Logs entries may point to movements that received new ids and can no longer be rolled back from Logs.
- Usage counters of rules are restored as saved; the avatar link is not.
- A backup without categories restored into an account makes the app create the defaults again on next load.

## Optional ideas

- Scheduled reminder to make a backup.
- Merge mode for movements.
