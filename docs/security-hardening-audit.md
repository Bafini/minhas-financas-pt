# Security baseline — 2026-12-31

Production remains unchanged. This branch is for review only. Do not deploy or enable recurring scheduling without approval.

## Verified baseline
- All public tables have RLS enabled; anon has no CRUD privileges on public tables and no EXECUTE on public SECURITY DEFINER functions.
- backup_private: no direct CRUD grants to anon or authenticated; authenticated has schema USAGE and EXECUTE on is_restoring only; anon cannot execute private functions.
- generate-recurring deployed version 1 has verify_jwt=true, POST-only business operation, service-role bearer check, start/end date filters and error handling. Source copied to this branch; no end-to-end execution performed.
- Public registration disabled per operator confirmation. One auth user observed.
- Recurring scheduler intentionally not enabled. Existing cleanup jobs must be preserved.

## Advisor findings
15 warnings: 10 backup RPCs, 4 partnership RPCs, leaked password protection disabled. Four informational findings for private restore tables with RLS and no policies. No ERROR findings in advisor output. Private tables should remain inaccessible directly.

Backup RPCs sampled use require_owner() and owner scoping; remaining RPCs and helper chain require individual review and negative authorization tests before changing grants. Partnership functions find_user_id_by_email, get_partner_id, get_partner_permission, is_partnership_member lack explicit caller binding in their definitions. Review RLS and frontend dependencies before restricting them. Do not blindly revoke helper execution because policies may depend on it.

## Pending
Capture exact production grants and cleanup job definitions in a reviewed reproducible SQL script; record auth and function deployment settings without secrets. Review dependency vulnerabilities and repository secret exposure. Validate recurrence idempotency, date/time semantics and authorization before enabling scheduler. Test restore on independent environment. No claim of complete security audit or reproducibility yet.

References: https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable ; https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection
