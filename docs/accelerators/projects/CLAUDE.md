# Projects (workspaces, companies, storage)

## Purpose
Multi-user project workspaces for a template-migration workflow: upload templates (PDF/DOCX/XSD/etc.) to company cloud storage, rationalise duplicates, curate a Final Inventory, then generate living documents (Field Mapping, BRD, Test Cases) plus a project chatbot. Sits on a company/tenant model that also owns cloud-storage config and shared LLM keys.

## Files
- UI: `components/Projects.tsx` (list, create, share panel), `components/ProjectWorkspace.tsx` (~2k lines; tabs `home|files|rationalise|inventory|field_mapping|brd|test_cases`, members, chat), `components/StorageSettings.tsx` (user-level storage form inside Settings), `components/CompanySettings.tsx` (company admin: storage, keys, members), `components/CompanyAdmin.tsx` (App Admin: list/create/rename/delete companies).
- Routes: `server/routes/projects.ts` (`/v1/projects`), `server/routes/companies.ts` (`/v1/companies`); storage test is in `server/routes/auth.ts` (`POST /v1/auth/storage/test`).
- Lib: `server/lib/cloudStorage.ts` (S3 / Azure Blob: presign, signed GET, delete, test, CORS).
- `App.tsx` mounts `Projects` and `ProjectWorkspace` (hidden-div pattern); `activeProjectId` lives in App.
- Client LLM calls from workspace: `llmService.generateDataMap / extractBusinessRules / generateTestCases` (shared services, read-only use).

## DB tables (`server/db.ts initDb`)
- `companies` (name, storage_* cols, gemini/claude/openai/grok keys). Seeded `AdminCo` (all App Admins, company_role `admin`) and `General` (solo users); neither deletable.
- `users` extra cols: `company_id`, `company_role` (`admin|member`), `uses_company_keys`, `storage_*`.
- `projects` (company_id, created_by, `visibility` `shared|private`, status).
- `project_members` (project_id, user_id, invited_by; UNIQUE pair) - invite access, also cross-company.
- `project_files` (storage_key, file_type, `role`, `archived`, `lifecycle_status` `original|rationalized|finalized`).
- `final_inventory` (project_id, file_id UNIQUE pair, group_id, variant_count, variations JSONB, business_domain, status, notes).
- `project_documents` (UNIQUE project_id+doc_type: `brd|test_cases|field_mapping`, content JSONB, version).
- `project_results` (accelerator, result_data JSONB, provider, model) and `project_messages` (chat, role, content).
All project children cascade on project delete.

## Access model
`getUserCompany` + `assertProjectAccess`: allowed if creator, OR same company and `visibility='shared'`, OR row in `project_members`. Otherwise 404 (not 403). All project endpoints 403 "Not in a company" if the user has no `company_id`. Company admin = `company_role='admin'` of that company; App Admin = `role='Admin'`.

## Critical path (typical run)
1. `Projects` -> `POST /v1/projects` -> `onOpenProject(id)`.
2. Upload: `files/presign` (`getPresignedUploadUrl`) -> browser PUTs bytes directly to S3/Azure -> `files/confirm` records the row. File bytes never pass through the server.
3. Rationalise: `POST /:id/rationalise {mode: exact|semantic, threshold}` - reads `original|rationalized` files, signed-URL download, text extract (cut to 10k chars), server-side word-hash grouping; PDF/DOCX only, others reported as `skipped`.
4. Finalize: `POST /:id/inventory` upserts into `final_inventory` and sets file `lifecycle_status='finalized'`; `DELETE` inventory restores `rationalized`.
5. Generate documents: field mapping / BRD / test cases (see endpoints); edit via `PUT /documents/:docType` (upsert, version bump).
6. Chat: `POST /:id/chat` stores both messages; context = project name/description, file list, last 5 `project_results`.

## API endpoints (all `requireAuth` JWT)
Projects: `GET/POST /`, `GET/PUT/DELETE /:id`. Files: `POST /:id/files/presign {fileName,mimeType}` -> `{uploadUrl,storageKey,method:'PUT'}`; `POST /:id/files/confirm {storageKey,fileName,mimeType,size,role}`; `GET /:id/files` (adds signed URLs); `PATCH/DELETE /:id/files/:fileId`. Results: `POST/GET /:id/results {accelerator,result_data,provider,model}`. Chat: `GET/POST/DELETE /:id/chat`. Members: `GET/POST /:id/members`, `DELETE /:id/members/:userId`. Inventory: `GET/POST /:id/inventory`, `PATCH/DELETE /:id/inventory/:itemId`. Documents: `GET /:id/documents[/:docType]`, `PUT /:id/documents/:docType`, `POST /:id/documents/{brd|test-cases|field-mapping}/generate`. `POST /:id/rationalise`.
Companies: `GET /` (App Admin), `GET /mine`, `GET /mine/members` (company admin), `POST /` and `PATCH|DELETE /:id` (App Admin), `PUT /:id` (company admin: name, storage, keys; COALESCE so omitted fields persist), `POST /:id/members`, `PATCH|DELETE /:id/members/:userId`.

## Storage settings
Resolution (`getCompanyStorage`): company's `storage_provider` first, else the requesting user's own `storage_*`, else error "No cloud storage configured". Providers `s3` | `azure`. Users configure via `StorageSettings` -> `PUT /v1/auth/preferences` (and `/v1/auth/storage/test`, which on success also applies bucket CORS); company admins via `CompanySettings` -> `PUT /v1/companies/:id`. Presigned S3 uses `requestChecksumCalculation: 'WHEN_REQUIRED'` because browser fetch cannot send CRC32.

## How projects relate to accelerators
Accelerators save into a project with the shared `components/SaveToProjectButton.tsx` (lists `GET /v1/projects`, then `POST /v1/projects/:id/results` with `{accelerator, result_data:{title, summary, note, savedAt, payload}, provider, model}`; 8 MB client cap). Saved items appear in the workspace's **Saved Results** tab (`components/ProjectSavedResults.tsx`: filter by accelerator, view, download JSON, delete via `DELETE /v1/projects/:id/results/:resultId`). The chat context uses the 5 newest results, truncated to 500 chars of JSON, so `title`/`summary` must stay first in `result_data`. Users must belong to a company (otherwise 403 "Not in a company"). Accelerators wired: Cluster, PDF AI Compare, PDF Visual Compare, Dynamic Fields, XPath Extractor, Test Data, Layout Recommendation, Accessibility Check, Template Analyser, Business Rules, Test Cases, GhostDraft, Output Validator, PII Detector. Not wired: DocuComp (PdfStudio), FetchDoc, Base64 Convert, Flow. Projects embed their own mini-pipelines instead: rationalise (server word-hash, a re-implementation of Rationalizer), Field Mapping (= Data Mapping Generator logic), BRD (= Business Rules Extractor), Test Cases (= Test Case Generator).

## LLM usage
Server routes (chat, BRD, test cases, field mapping, rationalise) hard-call Gemini `gemini-2.5-flash` only. Key order: user `gemini_api_key` -> company key if `uses_company_keys` -> env `GEMINI_API_KEY`/`API_KEY` (`getGeminiKeyForUser`). No usage logging. Workspace tabs also call client `llmService` (provider-routed).

## Gotchas & invariants
- Keys/credentials in `companies`/`users` are plaintext columns; `toClientCompany` only exposes `has*Key` booleans.
- `POST /v1/companies` has a dead non-admin branch (route is Admin-only).
- `lifecycle_status` must stay in sync with `final_inventory` (backfill runs every `initDb`).
- Deleting a company cascades projects; `users.company_id` is SET NULL.
- Signed URLs use the project's company storage but the caller's user fallback - cross-company invitees may fail if only user-level storage exists (unverified).
- `projects.ts` is ~1.3k lines; keep new endpoints behind `assertProjectAccess`.

## Isolation notes
Touches shared `types.ts` (Project, ProjectFile, InventoryItem, Company types), `llmService` (read-only), `AuthContext`, `auth.ts` middleware and `/v1/auth/preferences`. Do not edit these for project features; add project-specific types/services. Other accelerators must not import from these components.
