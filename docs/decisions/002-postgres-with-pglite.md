# 2. Postgres everywhere, with PGlite

27 December 2026

**Situation.** Setup has to work on Windows without Docker, tests need a clean database each time, and teams will want a normal Postgres.

**Decision.** PGlite, which is Postgres compiled to WebAssembly, runs in tests, in the browser and as a local folder. `DATABASE_URL` switches to a real Postgres. All SQL goes through one small interface in `db.ts`.

**What it costs.** PGlite has one connection, so requests queue up. It suits one person or a small team. The browser build must save after every transaction. Its faster "relaxed" saving crashed while Postgres was removing temporary files, and then stopped saving.

**What it gives.** One schema, one set of policies and the same behaviour in every place.
