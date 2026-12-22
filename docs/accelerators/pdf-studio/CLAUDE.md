# PDF Studio / DocuComp — accelerator notes

Sidebar label and header say **DocuComp**; code/routes/tables say `pdfStudio` / `pdf-studio` / `pdf_*`. Same tool (App.tsx:170 `tool:'pdfStudio'`, label 'DocuComp').

## Purpose
Template-driven PDF generation. Author a document template (DOCX/HTML/PDF upload), mark `{{field}}` placeholders, conditions and loops, group templates into Projects (with shared fields + header/footer), then render to PDF via a public API-key-protected endpoint (`/v1/pdf-render`).

## Files
- `components/PdfStudio.tsx` (~3.7k lines) — **the active component** (App.tsx:36 `import './components/PdfStudio'` resolves to the file before the directory). Monolith: templates, projects, Layout editor (header/footer zones, rulers, system fields), API keys, curl samples.
- `components/PdfStudio/*.tsx` (TemplateList, TemplateEditor, RuleEditor, SchemaEditor, ApiKeyManager, index.tsx) — older split-out implementation; only importer found is itself (no import from App). Treat as **likely dead/legacy (unverified at runtime)**; check before editing either copy.
- `server/routes/pdfStudio.ts` mounted `/v1/pdf-studio/templates` (app.ts:44) — CRUD, upload, preview, projects, API keys.
- `server/routes/pdfRender.ts` mounted `/v1/pdf-render` (app.ts:45) — Puppeteer render.
- `server/lib/templateEngine.ts` — `renderTemplate`, `extractPdfBase64`, `fillHFPlaceholders`, `PAGE_COUNT_SENTINEL`.
- `server/middleware/apiKeyAuth.ts` — `requireApiKey` (Bearer key, sets `req.apiKeyUserId`).
- DB (server/db.ts:219-318): `pdf_templates` (html_content, original_format, page_size, margin_mm, header_override/footer_override JSONB), `pdf_template_fields`, `pdf_template_rules`, `pdf_api_keys` (key_prefix, key_hash bcrypt, key_encrypted AES, revoked, last_used_at), `pdf_projects` (header_config/footer_config JSONB), `pdf_project_templates` (join), `pdf_project_fields`.

## Inputs
DOCX/DOC (mammoth to HTML), HTML/HTM, or PDF (PDF kept as base64, no html, `originalFormat:'pdf'`). Render input: JSON data per template.

## Data model
Template = HTML + fields (name, type string|number|date|boolean|array|object, required, default, parent_field, is_array, custom_xpath) + rules (`block_id`, `rule_type` condition|loop, `rule_config` {field, operator, value, arrayField}). Project = ordered templates + shared fields + header/footer config `{enabled, heightMm, repeatOnEachPage, htmlContent}`.

## Critical path
1. Upload -> `POST /upload` -> `normalizePlaceholders()` rewrites `<f>`, `[f]`, `{{f}}` into `<span data-placeholder class="pdf-placeholder">{{f}}</span>`; `extractPlaceholders()` returns field names.
2. Editor saves via `POST/PUT /:id` (fields + rules rows replaced).
3. Preview: `POST /preview` -> `renderTemplate(html, rules, sample_data, false)` returns full HTML doc (no PDF).
4. Render: `requireApiKey` -> `loadTemplateRecord` (numeric id OR exact name, scoped to key owner) -> `mergeWithDefaults` (missing required fields -> error) -> `buildSystemData` (`__sys_date__`, `__sys_time__`, `__sys_template_name__`) -> `renderTemplate` -> `launchBrowser()` Puppeteer -> PDF.
5. Multi-template: bodies joined with CSS page breaks in one Puppeteer pass; PDF-original templates are merged as raw PDF (kind:'pdf'); header/footer from request, else project, else template override; page count via sentinel.

## API
Studio routes all `requireAuth` (JWT), scoped `created_by = user.id`:
- `GET /` list; `GET/POST/PUT/DELETE /:id`; `POST /:id/duplicate`; `POST /:id/extract-schema` (re-scan placeholders); `POST /upload` (multipart `file`, 50 MB); `POST /preview` {html_content, rules, sample_data} -> {html}.
- Projects: `GET/POST /projects`, `GET/PUT/DELETE /projects/:id`, `POST /projects/:id/templates`, `DELETE /projects/:id/templates/:tid`.
- Keys: `GET /api-keys` (+`/list`), `POST /api-keys`, `DELETE /api-keys/:id`, `GET /api-keys/:id/reveal` -> `raw_key`.
- Render (Bearer API key, **not JWT**): `POST /v1/pdf-render` body `{templates:[{id|name,data}], shared_data, header_config?, footer_config?}`; `?format=Letter` override; `?debug=1` returns JSON of rendered HTML. `POST /v1/pdf-render/:templateId` body `{data:{...}}` or bare data. Response `application/pdf` inline; `X-Skipped-Templates` header if some failed.

## LLM usage
None. App.tsx:84 lists `pdfStudio` in `NO_LLM_TOOLS`.

## Outputs
PDF (Puppeteer), preview HTML, curl snippets, "Open in FetchDoc" prefilled request.

## FetchDoc link
`onOpenFetchDoc({url, bearerToken, jsonBody})` (PdfStudio.tsx:597, :853; legacy TemplateEditor.tsx:254). Builds the render URL, fetches first API key via `/reveal` to prefill the bearer token, then App sets `fetchDocInit` and switches to the `fetchDoc` tool. PdfStudio is rendered as a full-screen early return (App.tsx:317), not in the hidden-div SPA.

## Gotchas
- Two copies of the UI (file vs directory); the monolith wins module resolution.
- `<field>` and `[field]` normalisation can mangle real HTML-like text; regexes are word-char only.
- API keys: full key shown once at creation, but `reveal` decrypts `key_encrypted` with a scrypt key derived from `JWT_SECRET` (fallback `'fallback-insecure-secret'`). Rotating `JWT_SECRET` breaks reveal (and JWT sessions).
- Key lookup uses first 12 chars as `key_prefix` then bcrypt compare; revoked flag column exists — whether `requireApiKey` checks it: **unverified** (the query shown does not filter `revoked`).
- Serverless uses `@sparticuz/chromium` + `puppeteer-core`; local uses `puppeteer`. Vercel maxDuration 300 s applies.
- PDF-origin templates have empty `html_content`; rules/placeholders do not apply to them.
- Rule `block_id` must match block markers in the HTML; stripping rule badges happens in `templateEngine.stripRuleBadges`.

## Isolation
Uses its own tables, routes, `apiKeyAuth`, `templateEngine`. Touches shared `types.ts` (`PdfTemplate`), `AuthContext` (token), `server/db.ts` initDb, `server/app.ts` registration. Do not edit shared files for DocuComp-only changes; copy instead. `/v1/pdf-render` must remain outside JWT middleware.
