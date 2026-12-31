# Confirmed partnership authorization finding

2026-12-31, isolated test project only. Two synthetic auth users and transactions created inside a rolled-back SQL transaction. Simulated authenticated A using SET LOCAL ROLE and JWT sub. Existing INSERT policy only checks requester_id; A inserted an accepted read partnership with B without B consent. A then saw two transactions including one belonging to B. No production data accessed.

Severity high for multi-user deployment. Current production single user and closed registration reduce exposure. Helper caller binding alone does not fix this. Review frontend invitation flows and enforce pending-only creation, target-only acceptance, immutable participant identities, controlled permission changes and target email binding. Test all state transitions and forged identities before production rollout. SQL role simulation is not an end-to-end HTTP test.
