# Formulários de movimentos no telemóvel
- [x] Adaptar Novo/Editar e acesso aos formulários.
- [x] Adaptar Adicionar Vários e Duplicar.
- [x] Adaptar Adicionar Rápido mantendo os mesmos campos e estado.
- [x] Verificar os formulários em 360 × 602, 390 × 844 e 1280 × 900, incluindo gravação com conta de teste.

# Installable mobile app
- [x] Add home-screen manifest, matching icons and app metadata without offline caching.
- [x] Verify icons, mobile navigation and signed-in entry at 390 × 844 and 412 × 915; physical installation remains a post-publication phone check.

# Job history retention
- [x] Remove job history older than seven days and schedule daily cleanup.
- [x] Verify initial cleanup (about 380,000 old entries removed), active daily schedule and successful vacuum. Final size recheck unavailable because the database query service timed out.

# Job history space
- [x] Compact the job history log (435 MB to 6.8 MB; database 477 MB to 49 MB) and verify entries, jobs and movements unchanged.

# Unified categorization rules
- [x] Additive movement and rule model, with existing rules translated and existing categories marked protected.
- [x] Central engine with tests; previous matching and new engine give the same result on all 323 rules and 7,849 movements.
- [x] Single rules section: editor, test, duplicate, make global, conflicts, migration preview, reclassification with dry run.
- [x] Bank import, generic CSV, Telegram and manual rule creation use the engine; checked end to end with a test account for CGD, Revolut and WiZink files.
- [ ] Owner activates the unified engine in "Pré-visualização da migração" (waits on the user's validation).
- [ ] Retire the previous rule fields after the user confirms the unified engine (waits on the activation above).

# Dashboard and year summary
- [x] Shared insight calculations and tests (10 insight tests; 35 suite tests passed).
- [x] Dashboard expense contribution, movers, monthly split and navigation.
- [x] Resumo do Ano page and historical perspective.
- [x] Verify desktop/mobile, privacy and filtered movement links with the owner's read-only session.

# Telegram switched off
- [x] Stop the every-minute Telegram check; daily automations untouched.
- [x] Replace the Telegram block in Definições with a switched-off note.

# Cópias de Segurança (portable backup and restore)
- [x] Phase 1: format, validation, checksum, encryption, reconciliation logic and tests.
- [x] Phase 2: database changes, consistent paginated export (source fingerprint checked against the exported rows), history, create and validate screens.
- [x] Phase 3: restore engine; 62 isolated tests and 8 concurrency checks on a local PostgreSQL passed; timings at 1,000 and 10,000 movements recorded.
- [x] Phase 4: restore wizard, report, help; full screen flow checked against the isolated database.
- [x] Phase 5: docs/backup-restore.md (with the cleanup schedule for an independent Supabase project) and docs/backup-restore-report.md.
- [ ] First real backup of the owner's account from the app (waits on the owner).
- [ ] Live restore run with test accounts, and a restore into a second Supabase project (wait on the owner's explicit approval).
