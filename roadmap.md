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
