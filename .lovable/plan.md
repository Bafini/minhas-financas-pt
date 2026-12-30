# Cópias de Segurança: portable backup and restore

A new "Cópias de Segurança" tab in Integrações: create an encrypted, versioned JSON backup of your own data, validate a backup, and restore it into an empty account or over existing data, including under a different user and Supabase project. Existing CSV import and export are untouched. Texts in pt-PT, current style. Your financial data is only read during the whole build.

## What I found

- Your account: 7,784 movements, 15 categories, 82 subcategories, 396 rules, 16 recurring rules, 2 cards, 35 imports, 3 bank dates; budgets, saved filters and raw import rows are empty.
- Amounts have 2 decimals; 38 movements are negative.
- A movement's event is stored by name, not id. Rules point to categories, subcategories and recurring rules without database-enforced links.
- Rule conditions contain no ids. Saved filters are not used by any screen.
- New accounts get 15 default categories from the app on first load, sometimes more than once.
- Users cannot delete import history, so replacement needs a server routine.
- Inserting a movement fills empty categorization fields and stamps the current time; every change stamps "updated at". Both must be bypassed during a restore only.
- The daily recurring job skips a rule that already has a movement that day, so restored links must stay intact.
- No file storage is used; `avatar_url` is the only external reference.
- Shared access lets a partner read your tables, so everything here filters on the owner explicitly.

## Data coverage

| Data | Full | Config only |
|---|---|---|
| Preferences (name, currency, locale, date format, categorization engine) | yes | yes |
| "Movements updated until" date | yes | no |
| Categories, subcategories, cards and their subcategories, rules, recurring rules, budgets, events, saved filters (active and inactive) | yes | yes |
| Movements (all 35 fields), import history, raw import rows, bank update dates | yes | no |
| Logs, partnerships, Telegram data, avatar link, backup history, temporary restore data, passwords, sessions, keys, user ids | no | no |

An unknown database column stops the export with a message instead of being dropped.

## Screen

1. Criar cópia de segurança: "Cópia completa" or "Apenas configuração", counts per type, password and confirmation (encryption on by default; forgotten passwords cannot be recovered), explicit warning for an unencrypted file, progress, direct download, and a warning when the data approaches the supported limits.
2. Validar cópia de segurança: checks a file entirely in the browser (decryption, integrity, version, counts, references, financial reconciliation) and reads only your current counts to list restore blockers. Nothing is uploaded or changed. Downloadable report.
3. Restaurar cópia de segurança: drag-and-drop or button, then Selecionar ficheiro, Validar cópia, Pré-visualização (Tipo de dados, Registos atuais, Registos na cópia, Resultado previsto; backup date, version, type; first and last movement; totals per currency, raw and dashboard-adjusted; warnings; exclusions), Confirmação, Relatório (downloadable), ending with "Cópia de segurança restaurada com sucesso." A notice states that encryption and decryption happen on your device, and that restoring temporarily uploads the decrypted records to the destination database, where they are deleted when the operation ends and at most 24 hours later.
4. Histórico de cópias de segurança: date, type, format version, number of movements, file size, encrypted or not, status. No file, password, key or financial content. A discreet reminder appears in the tab when no full backup was made in the last 30 days. No external notifications.
5. Informação e ajuda.

Disabled, with an explanation, in the demo account and while viewing a partner's profile; the server refuses both.

## Restore modes

- Restaurar numa conta nova: only when the account has nothing but the app's default categories; those are replaced. Anything you created blocks it.
- Substituir dados existentes (full backups only): a new safety backup must be created and downloaded; the screen lists what is replaced; you type RESTAURAR and enter your password again. If any of your data changed after the safety backup, the restore stops and asks for a new one.
- Config-only backups restore only into a fresh account. No merging in this release.
- All these rules are enforced on the server, not only on screen.

## Phases

1. Format, validation, checksum, encryption, reconciliation logic, tests.
2. Database changes, export, history, create and validate screens.
3. Restore engine and its isolated database tests, including measurements at 1,000 and 10,000 movements.
4. Restore wizard, report, help.
5. `docs/backup-restore.md` and the implementation report (features, files, migrations, coverage, security controls, tests run, tests pending, measurements, limits, remaining migration dependencies), separating "implemented" from "verified ready to migrate".

## Technical details

Format
- `{ metadata, data }`, versions 1.0.0, application "Minhas Finanças". Amounts as decimal strings, dates and timestamps as database text, no user ids.
- Checksum: SHA-256 of the canonical JSON (sorted keys, no whitespace, arrays ordered by id, no floats) of metadata without checksum plus data.
- Encrypted `….json.enc`: envelope with version, PBKDF2-SHA-256 (600,000 iterations), 16-byte salt, 12-byte IV, AES-256-GCM. Web Crypto, in the browser; password never stored or sent.
- Names `minhas-financas-completo|configuracao-YYYY-MM-DD-HHmmss`. Newer versions rejected; migration table for older ones.

Code: `src/lib/backup/` (`schema`, `canonical`, `crypto`, `serialize`, `validate`, `reconcile`, `migrations`, `limits`, `export`, `restore`), free of React and of Lovable services so it can later run in an automated job; UI in `src/components/integracoes/backup/`. Zod; no new runtime dependency. Money is compared in integer minor units in the browser and exact numeric in the database.

Database (additive migration; your rows are not modified)
- Private schema `backup_private`, not reachable through the API: `restore_operations`, `restore_staging`, a restore marker table. `public.backup_history` with owner-only access (no partner clause).
- `backup_fingerprint()`: SHA-256 over every relevant row of the owner, per table, ordered by id.
- Export: `backup_export_begin` (fingerprint, counts), `backup_export_page(entity, after_id)` in bounded pages, fingerprint again at the end; a difference means data changed mid-export and the export restarts. This avoids one oversized response and still guarantees a consistent copy. The safety backup's fingerprint is saved in history.
- Restore: `backup_restore_begin` (mode, safety backup id, expected counts) returns a single-use operation id valid for 60 minutes; `backup_restore_stage` adds chunks with their hash; `backup_restore_seal` freezes the operation and returns the payload hash; `backup_restore_commit(operation, payload_hash)`; `backup_restore_cancel`; `backup_restore_status`.
- Commit, one transaction, `lock_timeout` 5 s and a bounded `statement_timeout`: per-user advisory lock; operation must be sealed, unexpired, unused and owned by `auth.uid()`; staged hash recomputed and compared with the confirmed one; mode rules re-checked; sign-in within the last 10 minutes for replacement (token `amr` time); a short write lock on the tables being replaced, taken only after all checks (reads never blocked); current fingerprint must equal the safety backup's; delete in reverse order; id map (original id kept when free, otherwise new); inserts in dependency order, movements in a single statement so self-references need no later update.
- Before commit: counts; totals by year, month, currency, bank, category and direction with signed amounts; every restored record compared field by field with the staged one through the id map (relationships, notes, flags, categorization history, timestamps). Any difference rolls everything back.
- Cleanup: staging deleted inside a successful commit; after failure or cancel the browser calls cancel in a separate transaction; a scheduled job every 12 hours deletes operations older than 12 hours (2 runs a day, so nothing lives beyond 24 hours even if the browser closes).
- Privileged functions: `SECURITY DEFINER` only where needed, `search_path` fixed, execute revoked from `PUBLIC` and `anon`, granted to `authenticated`, owner always `auth.uid()`, no user id parameters, demo refused. A review of every existing privileged function is part of phase 2; findings are reported, unrelated behaviour is not changed.
- Restoring switch: the two movement trigger functions ask `backup_private.is_restoring()`, true only when the commit routine registered the current database transaction in the private marker table. It is not a setting, so ordinary requests cannot turn it on.
- Rollback: `docs/backup-restore.md` carries the SQL that restores the two trigger functions to today's text and drops the new objects; no data loss either way.

Limits: file 50 MB, 200,000 movements, staged in chunks sized under request limits; the limits module checks at export time that the file being produced is restorable, including encryption overhead. If the commit request times out at the network level, the screen reads the operation status instead of guessing.

Tests (synthetic data only)
- Vitest: format, checksum, encryption, wrong password, corruption, versions, accents, decimals, negatives, validation, reconciliation.
- Database behaviour in PGlite built from the repository's migrations: round trips, different user, 1,000 and 10,000 movements with timings (size, export, encryption, validation, restore), cycles, cards, recurring, rules, bank history, re-import duplicates, defaults, rollback, replay, expiry, cross-user access, changed-data abort, tampered staging.
- Concurrency: a local real Postgres with separate connections if the sandbox can run one; otherwise marked pending.
- Nothing destructive, large or failing is run against your database, no test accounts are created there, and a failed local test is reported as failed or pending, never moved there. A live restore run needs your explicit approval.
- In the live app I only open the tab with your session to check layout; creating a real backup or history entry is left to you.

Docs (`docs/backup-restore.md`): format, data dictionary, exclusions, encryption, id mapping, order, functions, limits, rollback, and everything needed for an independent Supabase project: migration folders and order, extensions, sign-in configuration, environment variable names, functions, scheduled jobs, storage (none), access policies, remaining Lovable-specific parts.

## Risks and limits

- One database serves preview and the published app; a restore into a second real Supabase project cannot be run from here and will be reported as unverified.
- PGlite is not the hosted database; differences are reported, not papered over.
- A restore is a burst of writes on a Tiny instance with recent disk-activity warnings.
- After "Substituir", older Logs entries may point to movements with new ids.
- Decrypted records sit in the destination database for the duration of a restore.
- Rule usage counters are restored as saved; the avatar link is not.

## Optional ideas

- Automated backups to external storage; merge mode.
