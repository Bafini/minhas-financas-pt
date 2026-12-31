# Staging security review, 2026-12-31

Supersedes earlier staging counts and invitation instructions. Production unchanged.

## Decisions

- Removed anon and authenticated MAINTAIN, REFERENCES, TRIGGER and TRUNCATE on the 17 remaining tables. Effective checks across public tables returned zero such grants and zero anonymous CRUD grants. Service role unchanged.
- Revoked direct account lookup via find_user_id_by_email. Only the private trigger resolves a confirmed email during invitation creation. Client no longer supplies the recipient ID. Deploy the matching UI together with SQL. A successful invite can still indicate account existence, so keep registration closed and review rate limiting and email retention before wider access.
- Retained ten authenticated SECURITY DEFINER backup functions. All use pg_catalog search_path and backup_private.require_owner(), deny anonymous execution and derive ownership from auth.uid(). Account state, export begin/page/finish and restore begin/stage/seal/commit/status/cancel need controlled access to private helpers, staging or protected data. Keep their privileges under review. The SQL guard verifies account identity, not which profile the browser displays.
- Four informational notices concern restore_operations, restore_staging, restore_id_map and restore_marker. All have RLS enabled and no direct CRUD grants for either client role.

## Verification

[Invitation regression](recovery/partnership-tests.sql) and [backup RPC round trip](recovery/backup-rpc-tests.sql) passed in staging. SQL role simulation, one synthetic movement, fresh destination, cross-owner status and cancellation checks. The test passes the server fingerprint directly and simulates file metadata. Browser encryption, HTTP, replace mode, concurrent invitations and clean rebuild were not tested here. After rollback there were zero users, partnerships, movements, history records or restore operations.

## Dedicated empty rebuild only

After base migrations, keep the app offline and run [application grants](recovery/application-grants.sql), [partnership consent](recovery/partnership-hardening-proposal.sql), then [restricted grants](recovery/restrict-app-grants.sql) in order. Never replay the baseline against a running project. Run both tests on the empty staging project before connecting the preview.
