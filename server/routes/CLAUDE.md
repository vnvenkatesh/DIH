# Server routes

Routers are registered in `server/app.ts`. Per-accelerator route internals live in `docs/accelerators/<name>/CLAUDE.md` (index in the root `CLAUDE.md`). Shared routes (auth, users, llm) are in `docs/reference/server-api.md`.

- Multer uses memory storage; files arrive as `Buffer`.
- Register JSON-body endpoints before `router.use(upload...)` on any router that uses multer.
- Shared server utilities: `server/lib/pdf.ts` (`extractFullText`, `extractPagesText`, `extractDocxText`), `server/gemini.ts` (prompt constants, `callGemini`), `server/db.ts` (pool, `initDb`), `server/middleware/auth.ts` (`requireAuth`, `requireAdmin`), `server/middleware/basicAuth.ts`, `server/utils/usageLogger.ts`.
- Accelerator-specific tables should be created lazily in the accelerator's own route (see `cluster.ts`) rather than in shared `initDb`.
