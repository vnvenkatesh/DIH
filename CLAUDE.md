# CLAUDE.md — Document Intelligence Hub

AI-powered document-processing platform (Deloitte). React 19 + Vite 6 + TypeScript SPA, Express API, Neon Postgres, JWT auth, LLM backends (Gemini, Claude, OpenAI, Grok) proxied server-side. Deployed on Vercel (static `dist/` + one serverless function `api/index.ts`).

**This file is deliberately short.** Before changing an accelerator, read its own file from the index below. Cross-cutting detail lives in `docs/reference/`.

## Accelerator index (read the one you are touching)

| Accelerator | Doc | Main files |
|---|---|---|
| Cluster (group PDFs, complexity, repeated clauses) | `docs/accelerators/cluster/CLAUDE.md` | `components/Cluster.tsx`, `server/routes/cluster.ts` |
| PDF Compare (semantic/exact/precise) | `docs/accelerators/pdf-compare/CLAUDE.md` | `components/PdfCompare.tsx` |
| PDF Visual Compare | `docs/accelerators/pdf-visual-compare/CLAUDE.md` | `components/PdfVisualCompare.tsx` |
| Data Mapping Generator | `docs/accelerators/data-mapping-generator/CLAUDE.md` | `components/DataMappingGenerator.tsx` |
| XPath Extractor | `docs/accelerators/xpath-extractor/CLAUDE.md` | `components/XPathExtractor.tsx` |
| Synthetic Data Generator | `docs/accelerators/synthetic-data-generator/CLAUDE.md` | `components/FieldExtractor.tsx` |
| Layout Recommendation | `docs/accelerators/layout-recommendation/CLAUDE.md` | `components/LayoutRecommendation.tsx` |
| Accessibility Scorer | `docs/accelerators/accessibility-scorer/CLAUDE.md` | `components/AccessibilityScorer.tsx` |
| GhostDraft Generator | `docs/accelerators/ghostdraft-generator/CLAUDE.md` | `components/GhostDraftGenerator.tsx`, `server/routes/ghostDraftGenerator.ts` |
| Test Case Generator | `docs/accelerators/test-case-generator/CLAUDE.md` | `components/TestCaseGenerator.tsx` |
| Business Rules Extractor | `docs/accelerators/business-rules-extractor/CLAUDE.md` | `components/BusinessRulesExtractor.tsx` |
| Template Analyser | `docs/accelerators/template-analyser/CLAUDE.md` | `components/TemplateAnalyser.tsx` |
| PDF Validator | `docs/accelerators/pdf-validator/CLAUDE.md` | `components/PdfValidator.tsx`, `server/routes/pdfValidator.ts` |
| PDF Studio | `docs/accelerators/pdf-studio/CLAUDE.md` | `components/PdfStudio.tsx`, `components/PdfStudio/`, `server/routes/pdfStudio.ts`, `pdfRender.ts` |
| PII Detector & Redactor | `docs/accelerators/pii-redactor/CLAUDE.md` | `components/PiiRedactor.tsx`, `services/piiDetectionService.ts` |
| Fetch Doc | `docs/accelerators/fetch-doc/CLAUDE.md` | `components/FetchDoc.tsx`, `server/routes/fetchDoc.ts` |
| Base64 Convert | `docs/accelerators/base64-convert/CLAUDE.md` | `components/Base64Convert.tsx` |
| Flow (chained pipeline) | `docs/accelerators/flow/CLAUDE.md` | `components/Flow.tsx` |
| Projects / workspaces / companies | `docs/accelerators/projects/CLAUDE.md` | `components/Projects.tsx`, `ProjectWorkspace.tsx`, `server/routes/projects.ts`, `companies.ts` |
| Hub Assistant (floating chatbot) | `docs/accelerators/assistant/CLAUDE.md` | `components/ChatAssistant.tsx`, `services/assistant*.ts` |
| Effort Estimate | `docs/accelerators/effort-estimate/CLAUDE.md` | `components/EffortEstimate.tsx` |

**Sidebar groups** (`App.tsx` `navEntries`): *Quality Check* = PDF Visual Compare, Test Cases, Test Data; *Forms Utilities* = Template Analyser, Accessibility Check, Base64 Convert, PII Detector & Redactor; *Build Automation* = GhostDraft.
**Save to Project:** `components/SaveToProjectButton.tsx` is a shared button; accelerators with results use it to store a compact JSON snapshot in `project_results` (see `docs/accelerators/projects/CLAUDE.md`). New result-producing accelerators should add it.

New-accelerator ideas: `docs/ACCELERATOR_OPPORTUNITIES.md`.

## Reference docs (read when relevant)

- `docs/reference/database-auth.md` — Postgres schema, JWT/Basic auth, roles
- `docs/reference/frontend.md` — `App.tsx` shell, Auth/Settings contexts, shared UI
- `docs/reference/ai-services.md` — `llmService` router, provider services, models/pricing
- `docs/reference/server-api.md` — `server/app.ts`, db, shared routes (auth, users, llm), TS types
- `docs/reference/config-deploy.md` — env vars, vite/tsconfig/vercel config, deploy steps

## Architecture in brief

- `App.tsx` mounts every tool at once and shows/hides by `className` (state survives tab switches). `SettingsPage`, `HelpPage` are conditionally rendered; `PdfStudio` is a full-page view.
- Client LLM calls: component → `services/llmService.ts` (reads `dih_settings` from localStorage) → provider service → `POST /v1/llm/{gemini|claude|openai|grok}` (JWT). API keys are stored per user in Postgres and injected server-side.
- Server: `server/app.ts` registers routers under `/v1/*`; `server/db.ts` `initDb()` creates tables idempotently and seeds `admin` / `Admin@123`.
- PDFs: `pdfjs-dist` (client, pinned 5.4.624) and `pdf-parse`/`mammoth` (server, `server/lib/pdf.ts`). Tailwind via CDN; Vite proxies `/v1` to `:3001`.

## Development rules (critical)

1. **Accelerator isolation.** A change for one accelerator must not alter another. If a fix needs a shared file (`services/{llm,gemini,claude,openai,grok}Service.ts`, `types.ts`, `ResultsTable.tsx`, `FileUploader.tsx`, server middleware, or anything used by >1 accelerator), do NOT edit it: create an accelerator-specific copy (e.g. `services/clusterEmbedService.ts`) and use it only there.
2. **Single-SPA mount strategy.** Keep tools mounted and hidden, not conditionally rendered, unless losing state is acceptable.
3. **Route registration order.** JSON/non-multipart endpoints on a router that uses multer (e.g. `/v1/cluster/embed`, `/complexity-settings`) must be registered BEFORE `router.use(upload...)`.
4. **GhostDraft is different.** It bypasses `llmService` and posts to its own JWT route.
5. **Keep intentional behaviours:** Accessibility Scorer's 4000-char truncation; FieldExtractor's silent `parseFieldsFromXml()` fallback; DataMappingGenerator's `"path not found"` sentinel.
6. **Per-accelerator docs:** when you change an accelerator's behaviour, update its `docs/accelerators/<name>/CLAUDE.md` (not this file).

## Commands

```bash
npm install
npm run dev        # Vite :3000 + Express :3001 (concurrently)
npm run dev:ui     # Vite only
npm run dev:api    # Express only (tsx watch)
npm run build      # vite build → dist/
npm run lint       # tsc --noEmit
```

Local login: `admin` / `Admin@123`. Env vars (`JWT_SECRET`, `PGHOST/PGUSER/PGDATABASE/PGPASSWORD`, optional provider keys) go in `.env.local` (never commit) — see `docs/reference/config-deploy.md`.
Key localStorage: `dih_auth` (`{user, token}`), `dih_settings` (theme, provider, keys, models).
