# Components

Each accelerator is a self-contained component; its detailed notes live in `docs/accelerators/<name>/CLAUDE.md` (index in the root `CLAUDE.md`). Do not re-add per-accelerator detail here.

## Shared patterns

| Pattern | Detail |
|---|---|
| Auth | `useAuth()` → `token` for `Authorization: Bearer`; `useSettings()` → `llmProvider` |
| LLM routing | Through `services/llmService.ts` → `/v1/llm/*`, except GhostDraftGenerator (own route) and Cluster's tag refinement (`services/clusterClauseTagService.ts`) |
| PDF text | pdfjs-dist `getTextContent()`; XPathExtractor sends raw base64 to the LLM |
| DOCX text | mammoth `convertToHtml()` when tables matter, `extractRawText()` otherwise |
| Shared components | `FileUploader`, `ResultsTable`, `Loader`, `ToggleSwitch`, `LLMWarning` (do not edit for a single accelerator) |
| Isolation | Fixing one accelerator must not modify shared code; make an accelerator-specific copy |
