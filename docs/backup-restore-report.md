# Backup and restore: implementation report (30/12/2026)

Implementation is complete. Migration readiness is not fully verified: see sections 7 and 10.

## 1. Implemented

- Tab "Cópias de Segurança" in Integrações with: Criar cópia de segurança (full or configuration only, counts, encryption on by default, explicit warning for an unencrypted file, progress, direct download), Validar cópia de segurança (local, downloadable report), Restaurar cópia de segurança (five steps, two modes, downloadable report), Histórico de cópias de segurança, Informação e ajuda, and a discreet reminder after 30 days without a full backup.
- Versioned JSON format 1.0.0 with SHA-256 checksum, documented canonical form, source fingerprint and exact financial totals.
- AES-256-GCM encryption with PBKDF2-SHA-256 (600,000 iterations), entirely in the browser.
- Consistent paginated export: fingerprint before, fingerprint of the rows actually read, fingerprint after; all three must match.
- Atomic restore in the database with identifier mapping, dependency order, record-level and totals reconciliation, and automatic rollback.
- Temporary restore data: removed on success, cancel, failure and by a scheduled job (twice a day).
- Disabled in the demo account and while viewing a partner's profile, in the screen and in the database.
- Existing CSV import and export: unchanged. The only edit to the page is the new tab and tabs that wrap on a phone (they overflowed the screen before, by 74 px with four tabs).

## 2. Files

Created
- `src/lib/backup/`: `schema.ts`, `canonical.ts`, `fingerprint.ts`, `crypto.ts`, `serialize.ts`, `validate.ts`, `reconcile.ts`, `migrations.ts`, `limits.ts`, `export.ts`, `restore.ts`, `report.ts`, `errors.ts`, `index.ts`
- `src/components/integracoes/backup/`: `BackupTab.tsx`, `CreateBackupCard.tsx`, `ValidateBackupCard.tsx`, `RestoreWizard.tsx`, `BackupHistoryCard.tsx`, `BackupHelp.tsx`, `shared.tsx`
- `src/test/backup/`: `format.test.ts`, `database.test.ts`, `pgHarness.ts`, `synthetic.ts`
- `scripts/backup-concurrency-test.ts`
- `drizzle/migrations/0002_backup_restore.sql`, `drizzle/migrations/0003_backup_restore_recent_sign_in.sql`
- `docs/backup-restore.md`, `docs/backup-restore-report.md`

Modified
- `src/pages/IntegracoesPage.tsx` (new tab; tab list wraps)
- `src/test/setup.ts` (works without a browser window, for the database tests)
- `src/integrations/supabase/types.ts` (regenerated), `drizzle/migrations/meta/*`, `package.json` and lockfile (dev-only: `@electric-sql/pglite`, `pg`, `@types/pg`)
- `AGENTS.md`, `roadmap.md`

## 3. Database changes applied to the live database

- `0002_backup_restore`: table `public.backup_history`; private schema `backup_private` with four tables and helper functions; ten entry-point functions; index `idx_transactions_linked_transaction_id`; `set_transaction_categorization_meta()` replaced by the same text plus the restore guard on its first line.
- `0003_backup_restore_recent_sign_in`: a background session refresh no longer counts as a recent sign-in.
- Scheduled job `cleanup-backup-restore-staging` (`34 3,15 * * *`), created directly as project state.
- Checked on the live database afterwards (read only): three jobs active; every `backup_private` function except `is_restoring` not executable by signed-in or anonymous users; private tables without privileges and with RLS on; history insert not allowed, select allowed, anonymous select not allowed; anonymous users have no access to the private schema; trigger guard present. Movement count unchanged (8,081 across all accounts before and after).
- Rollback: `docs/backup-restore.md`, section 10.

## 4. Coverage

See `docs/backup-restore.md`, section 2. 15 entities; full backups carry all of them, configuration backups the first 11 without `profile_progress`. A test compares the app's field list with the database's and with the real table columns; a new column or table stops the export.

## 5. Security controls

- Owner always from `auth.uid()`; no user id accepted as a parameter or read from a file.
- Explicit owner filter in every read and write (partners' shared access never applies).
- Demo account and anonymous callers refused in the database.
- Entry points: `SECURITY DEFINER`, fixed `search_path`, no `PUBLIC`/`anon` execution; helpers not executable by API roles.
- Temporary restore tables unreachable by any API role; single-use, expiring operations; upload frozen and fingerprinted before the final step; fingerprint re-checked inside the transaction.
- Replace mode, all inside the transaction: recent real sign-in (≤ 10 min), completed safety backup of the same owner (≤ 60 min), data unchanged since it.
- Restore switch for the movement trigger lives in a private table written only by the restore routine for its own transaction.
- Per-owner advisory lock; write lock with a 5 s wait limit; full rollback on any error.
- Files are validated as untrusted input (strict field lists, types, enums, dates, amounts, identifiers, relationships, limits); no SQL or code from a file is ever executed.
- Passwords and keys never leave the browser, are never stored, and are cleared from the form after use.
- An independent code review ran. Its one finding (the cleanup job is not in a migration) is by design here: the job exists on the live database and is in the deployment instructions. Its question about session refreshes led to migration `0003`.

## 6. Tests executed and their results

All with synthetic data. None touched the live database.

A. Vitest, 97 of 97 passed (`bunx vitest run`): 62 for backup and restore plus the 35 that existed.
- `format.test.ts` (23): canonical form, SHA-256, file names, types and accents kept, configuration backups, encryption round trip, new salt and IV per file, wrong and missing password, tampered ciphertext, non-backup files, checksum, tampering with a recomputed checksum, nine kinds of invalid rows (including an injection attempt in an id), broken relationships, duplicate ids, wrong counts, newer versions, other applications, limits, upload splitting, exact cents, raw versus dashboard totals, restore blockers.
- `database.test.ts` (39), in PGlite built from the repository's own migrations: field lists equal in app and database; unknown column and table detected; enforced relationships equal the real foreign keys; default categories equal `seeds.ts`; canonical JSON equal in both; 1,200 movements exported without loss or duplication; accents, decimals, negatives, nulls, microsecond timestamps, inactive records; restore into a different user with new identifiers and identical content; account with default categories created twice; links and a two-movement cycle; cards and their subcategories; recurring links and no duplicate generation; global and bank-specific rules; CGD, Revolut and WiZink history and duplicate detection after restore; identifiers inside saved filters; configuration-only restore; encrypted file restore; "conta nova" refused with data or custom categories; replace only with a safety backup; original identifiers kept when free; seven kinds of change after the safety backup each abort the restore; change between upload and final step; recent sign-in (old sign-in, refreshed session, missing information); configuration backup cannot replace; rollback on a failure injected at the last step; rollback on an unstorable value; nine invalid uploads; single use; expiry; tampered upload; other user, partner with full access and anonymous caller; own data only in exports; history owner-only and not writable; demo refused; the trigger cannot be switched off by a request; privileges and search path of all 31 functions; cancel and scheduled cleanup; history content; three export consistency cases (change ahead of the read, change behind the read, missing row); 1,000 and 10,000 movements.

B. Local PostgreSQL 17.12 with three independent connections, 8 of 8 passed, at 1,000 and at 10,000 movements, with and without the per-function time limit (`scripts/backup-concurrency-test.ts`): restore completes under the 8 s request limit of signed-in users; an open writer makes the restore give up after 5 s without changes; a movement committed after the safety backup aborts it; a write by the same owner during the restore lands after it; another user is only delayed; two simultaneous final steps run exactly once; reads are never blocked and never see a half-finished restore.

C. Screen flow in a real browser, with the app's network calls answered by the isolated database (no request reached the real backend): create an encrypted full backup and download it; unencrypted configuration backup only after the warning; history and reminder update; tampered file and wrong password rejected; local validation and report; replace blocked without safety download, exact `RESTAURAR` and correct account password; change after the safety backup refused with data intact; successful replacement, report downloaded, temporary data gone; the first downloaded file restores the original 300 movements; phone width without horizontal overflow; demo account sees the feature disabled.

Mapping to the 23 requested cases: 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22 in A; 23 in A (logical) and B (real connections).

## 7. Pending and unverified

- Not run: any backup or restore on the live database, including with the owner's account. I could not sign in as the owner from here this time, and creating a test account there needs your approval. First real use is therefore the first live run.
- Not run: restore into a second, independent Supabase project. The isolated database is built from the same migration files, which is the closest available evidence.
- Unverified assumption: the hosted API applies each function's own `statement_timeout = 120s`. If it does not, the 8 s limit of signed-in requests applies; locally the 10,000-movement restore took about 3.2 s and passed under that limit, but the live instance is small and has had disk-activity warnings, so it will be slower. A timeout rolls everything back.
- Unverified: exact request body limit of the hosted API. Uploads are kept to about 1 MB per request.
- Unverified on a phone: saving the downloaded file through the phone's share sheet.
- Not tested: viewing a partner's profile in the browser (the database side of it is tested).

## 8. Measurements (synthetic data)

In-process database (WebAssembly, slow, worst case):

| Movements | File plain | File encrypted | Export | Encrypt | Decrypt | Validate | Restore, new account | Restore, replace |
|---|---|---|---|---|---|---|---|---|
| 1,000 | 1.03 MB | 1.37 MB | 0.19 s | 0.14 s | 0.10 s | 0.05 s | 1.1 s | 1.2 s |
| 10,000 | 10.1 MB | 13.4 MB | 2.1 s | 0.77 s | 0.20 s | 0.57 s | 11.2 s | 12.7 s |

Local PostgreSQL 17, 10,000 movements: export 2.0 s; restore into a new account 4.3 s (upload 0.9 s in 34 requests, final step 3.2 s); replace final step about 3.7 s; writes blocked for 2.9 to 3.3 s. At 1,000 movements: final step 0.64 s, writes blocked 0.61 s.

Your account today (7,784 movements) would give a file of roughly 8 MB plain, 10.5 MB encrypted.

## 9. Known limitations

`docs/backup-restore.md`, section 11.

## 10. Remaining migration dependencies

To be able to say "verified ready to migrate" you still need: (1) one real backup of your account from the app; (2) a second Supabase project set up as in `docs/backup-restore.md` section 8, including the cleanup job; (3) a restore of that backup there, compared with the report. Accounts and passwords, logs, partnerships and the Telegram link do not travel in a backup and have to be recreated.
