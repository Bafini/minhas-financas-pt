# Confirmed partnership authorization finding

2026-12-31, isolated test project only. Two synthetic auth users and transactions created inside a rolled-back SQL transaction. Simulated authenticated A using SET LOCAL ROLE and JWT sub. Existing INSERT policy only checks requester_id; A inserted an accepted read partnership with B without B consent. A then saw two transactions including one belonging to B. No production data accessed.

Severity high for multi-user deployment. Current production single user and closed registration reduce exposure. Helper caller binding alone does not fix this. Review frontend invitation flows and enforce pending-only creation, target-only acceptance, immutable participant identities, controlled permission changes and target email binding. Test all state transitions and forged identities before production rollout. SQL role simulation is not an end-to-end HTTP test.


## Staging remediation, 2026-12-31

Applied enforce_partnership_consent in the isolated test project only. Recovery SQL is in [partnership-hardening-proposal.sql](recovery/partnership-hardening-proposal.sql). Apply once after baseline grants, never reapply broad grants afterwards. The script refuses any existing partnership rows, including historical ones. Review those separately. Deploy the matching PartnershipSection UI together with database changes. Both accounts must have confirmed email addresses. The database supplies the requester email, visible to both participants and retained on rejected and dissolved records. The requester gets full access on acceptance. The selected permission governs the recipient's access only.

[Regression tests](recovery/partnership-tests.sql) passed with three synthetic accounts under simulated authenticated roles. Repeated with RETURNING id for the UI. Both runs rolled back and zero users, transactions and partnerships remained. Verified pending isolation, requester cancellation, rejection, recipient consent, immutable permission, both access levels, third-party isolation, owner-only transaction export and dissolution by either participant.

Before production, build and test in a staging-only browser preview with real Auth and PostgREST, including email confirmation and simultaneous invitations. No concurrency or browser tests performed for this change. Review email retention and the existing find_user_id_by_email lookup before opening registration. Security Advisor still reports 11 authenticated definer functions and four RLS informational findings. Broad unrelated table grants need separate review. Production unchanged.
