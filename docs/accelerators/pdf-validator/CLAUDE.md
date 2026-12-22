# PDF Validator

## Purpose
Validates a rendered output PDF (e.g. from a CCM/template engine) against the input data it was generated from and a test-cases CSV. Reports per-test PASS/FAIL/NA, unmatched data fields, output-quality issues (spelling, grammar, template artifacts) and optional AI document analysis. Can export an annotated PDF.

## Files
- UI: `components/PdfValidator.tsx` (~1.3k lines; mounted always-hidden in `App.tsx`, `<PdfValidator />` has no props).
- Route: `server/routes/pdfValidator.ts`, mounted at `/v1/pdf-validator` in `server/app.ts`.
- Services: none. Does NOT use `llmService`/`geminiService`/`claudeService`; the route calls Gemini/Claude REST directly via `fetch`.
- DB: none. `Flow.tsx:337` has a comment only; no deep integration exists.

## Inputs (4 slots, `FileSlot`)
`pdf` (required), `data` (.json/.xml, required), `testcases` (.csv, required), `rules` (.csv, optional; only fed to the AI prompt). `detectFileRole()` auto-assigns dropped files by extension; a CSV is "testcases" if the name matches `test|tc[-_ ]|testcase` or the header matches `Test Case ID|TC-\d`, else "rules".
Test-case CSV columns read by the server: `Test Case ID`, `Field / Section`, `Category`, `Test Description`, `Input Data`, `Expected Result`, `Priority` (the Test Case Generator's export format; rows without an ID are dropped).

## Key state (client)
`slots`, `mode: 'deterministic'|'ai'` (default `ai`), `runDocAnalysis`, `summary`, `fieldMap: FieldMatch[]`, `results: ValidationResult[]`, `docAnalysis`, `colFilters`/`globalSearch`, `acceptedIds: Set<string>` (client-only waivers), `viewerPage`. Types are local to the component and route (not in `types.ts`).

## Critical path
1. `handleValidate` posts FormData (`pdf,data,testcases,rules?,mode,provider,includeDocAnalysis,apiKey?`) to `/v1/pdf-validator/validate`.
2. `extractTextItems` - `pdf-parse` with a custom `pagerender` collects positioned text items + a text corpus.
3. `flattenData` (xml/json -> dotted keys) and `parseCsvRows` build `flatData` and `TestCase[]`.
4. `buildFieldMap` - searches each data value in the PDF (`searchInItems`); `exact`, `near` (extra `$` prefix) or `missing`.
5. `isApplicable` filters test cases (skips "User action:", "Error displayed", `(empty)`/`null`, conditionals whose condition field is absent, fields not in data); skipped count is returned as `summary.skipped`.
6. Mode `ai`: `validateWithAI` (batch prompt; corpus truncated to 8000 chars). Mode `deterministic`: `validateDeterministic` (regex/format/calc checks, no LLM).
7. `buildAdditionalResults` adds results for data fields not covered by test cases (uses `isContextApplicable` + `GENERIC_FIELD_WORDS`).
8. `detectOutputIssues` (regex patterns) always; in AI mode also `detectOutputIssuesWithAI` and `analyzeDocumentQuality` run in parallel (corpus sliced to 6000/8000). Output issues get ids `OID-001...`.
9. Response renders in `PdfViewerPanel` (pdfjs overlays by bbox) + filterable table. `handleAnnotate` posts the PDF + `fieldMap` + `results` to `/annotate` -> `buildAnnotatedPdf` (pdf-lib highlights + sticky notes).

## API endpoints (JWT `requireAuth`; client sends `Authorization: Bearer` via local `authHeader()`)
- `POST /v1/pdf-validator/validate` multipart (`pdf,data,rules,testcases`) + body `mode, provider, apiKey, includeDocAnalysis`. 200 `{ summary{total,passed,failed,na,skipped}, fieldMap, results, documentAnalysis }`; 400 if a required file is missing; 500 on error.
- `POST /v1/pdf-validator/annotate` multipart `pdf` + JSON strings `fieldMap`, `results`. Returns `application/pdf` attachment `validated-annotated.pdf`.

## LLM usage
(Updated) LLM calls go through `server/lib/validatorLlm.ts` (`createValidatorLlm`): per-user key (user → company → env) and per-user model from Postgres, providers gemini/claude/openai/grok, usage logged to `llm_usage_logs` (accelerator "PDF Validator"). The body `apiKey` is no longer used. The older notes below describe the previous hard-coded behaviour.

Per-request `provider` is `gemini` (`gemini-2.5-flash`, REST with `?key=`) or anything else falls to Gemini; `claude` uses `claude-haiku-4-5-20251001` (`max_tokens` 1024/2048/4096 per call). OpenAI/Grok are NOT supported here even if selected in Settings (client sends the Gemini key for any non-claude provider). Key = body `apiKey` (from `dih_settings` in the browser) else `ANTHROPIC_API_KEY`/`GEMINI_API_KEY` env. Models are hardcoded - user model selection is ignored. Usage is NOT written to `llm_usage_logs`.

## Outputs / exports
Client-side: HTML report (`validation-report-<pdf>.html`), TXT bug report, CSV `validation-issues.csv`, annotated PDF. "Accepted" results are shown grey and excluded from pass rate and exports' fail lists.

## Gotchas & invariants
- Routes now require the JWT (`/validate`, `/annotate`); Flow's Output Validator step also calls `/validate` with the JWT.
- Accepted/waived state is only in React state; lost on reload and by `handleResetAll` (kept by `handleResetPdfInput`).
- The corpus is truncated before LLM calls (6000-8000 chars): long PDFs are validated only on the head of the text.
- "Skipped" test cases are not shown as results; only the count.
- Coordinates are PDF-space from `pdf-parse`'s page text content; the viewer and `buildAnnotatedPdf` assume that same origin.
- Field status for annotation = worst status per `field` name across results.
- Test-case CSV header names must match exactly (`Field / Section`, not `Field Section`).
- Single-SPA: component stays mounted, so state persists across tab switches.

## Isolation notes
Self-contained: only shared dependencies are `useSettings` (read-only) and `App.tsx` mounting. Do not route its LLM calls through `llmService.ts`; if usage logging, OpenAI, or model selection is added, create validator-specific helpers in this route/file rather than editing shared services, `types.ts` or middleware.

## Save to Project

Accelerator name "Output Validator": payload = mode, provider, file names, summary, results (id/field/category/status/reason/page), fieldMap statuses, docAnalysis, acceptedIds.
