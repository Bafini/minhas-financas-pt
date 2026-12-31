# Security validation plan — 2026-12-31

Review branch only; no production deployment.

## Findings
- package-lock.json has 445 package entries and does not include xlsx, Supabase JS or Vitest despite package.json declaring them. bun.lockb also exists. Confirm Cloudflare install command and canonical package manager before regenerating a lockfile. No dependency vulnerability scan has been completed.
- xlsx declared ^0.18.5: prioritize advisory review because imported spreadsheets are untrusted input.
- Tracked .env contains three VITE_SUPABASE_* variables and a publishable key, not a service-role key. No full history scan performed. .gitignore and .env.example added; existing tracked .env intentionally retained until deployment configuration and Lovable compatibility are verified.
- supabase/config.toml references legacy project hgmajnxcczocivtvwypk; never use implicit CLI target. New project tfkwmoenyktsdmeiqlpe. Review config before deployment.
- previewAuthStorage.ts uses localStorage outside Lovable preview hosts; Lovable editor broker and three development packages remain. Remove only after standalone build and login regression tests.

## Isolated test matrix
Use synthetic accounts A/B/C and synthetic financial records, not production data.
1. Anonymous: no financial CRUD, no backup RPC execution, no private table access.
2. A: own financial CRUD and backup export; B cannot see A's rows or export history.
3. B: cannot stage, seal, commit, cancel or inspect A's restore operation.
4. Restore: invalid hash, expired operation, repeated commit and cross-owner references rejected; verify rollback, counts and totals.
5. Partnership: accepted read-only and full access behave as designed; pending and unrelated users denied; helper calls with forged caller ID return null/false. Review email lookup enumeration and invitation design separately.
6. Recurring: anonymous and normal user rejected; service-role only, start/end dates, concurrency/idempotency and calendar boundaries verified. Do not enable schedule until approved.
7. Clean build using canonical lockfile, dependency audit, secret scan including history; verify standalone authentication, imports and backup.
8. Recovery scripts: apply only to fresh disposable database after migrations; compare grants and cleanup jobs; restore synthetic backup and reconcile.

No test results claimed here. Do not run destructive tests against production.
