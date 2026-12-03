# EmonPlan conventions

- Keep the Go API a modular monolith; separate HTTP parsing, rules and database access.
- Validate at the API boundary and enforce relational integrity in PostgreSQL.
- SQL migrations are versioned and applied at startup; never rewrite an applied migration.
- Money is integer centavos, quantities use explicit precision. Issued quotes preserve historical snapshots.
- Electrical values are user supplied. Never claim regulatory compliance or add undocumented formulas.
- Read modern-web-guidance and retrieve relevant guides before UI changes. Keep labels, focus and keyboard navigation accessible.
- UI responsive & tactile contract: verify Desktop (`1280×720`, `1024×768`) and Mobile touch (`390×844`, `360×740`) with `0` horizontal page overflow, interactive targets `>= 44×44 px` measured in DOM (never distorted inside `svg preserveAspectRatio="none"`), primary workspace visible above the fold, no blind editing when panels stack on mobile, compact labels (`<= 2` lines) on narrow tiles, and fullscreen views with `safe-area-inset` + `body` scroll lock.
- Client deliverables contract (PNG/PDF/JSON): render vector/canvas layers so lines never obscure text/terminals; PDFs must avoid duplicate headers, use print-friendly light diagrams, include installer profile branding when set, encode Spanish accents cleanly (WinAnsi), use landscape A4 for wide layouts, and normalize download filenames with NFD (no broken accents).
- Catalog & sync contract: materials auto-created in `Mis precios` must use realistic Argentine electrical-supply naming, never silently create unsized placeholder rows, and provide replace/update protection to prevent accidental quantity doubling on re-sync.
- For every functional change or bug fix, write a meaningful test first, run it and confirm it fails for the intended reason; then implement the smallest change that makes it pass. Keep the regression test in the suite.
- Run backend tests (using `golang:1.27-alpine` container if `go` is not on host PATH), frontend tests/build, the real Docker end-to-end flow, and `make audit-ux` (`scripts/audit-ux.mjs`, extending it for each new UI package) before declaring completion.
- Never commit .env, credentials or generated artifacts. No external deployment without authorization.
