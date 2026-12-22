# Cluster (formerly Rationalizer)

Groups many PDFs by similarity, scores each document's complexity, and surfaces repeated paragraphs ("clauses") across the set.

## Files
- UI: `components/Cluster.tsx` (single large file; sub-components GroupCard, ClauseCard, ComplexitySummary, ComplexitySettings)
- Services (Cluster-only): `services/clusterEmbedService.ts`, `services/clusterParagraphService.ts`, `services/clusterClauseTagService.ts`
- Server: `server/routes/cluster.ts` → `/v1/cluster` (legacy batch route, `/embed`, `/complexity-settings`)
- Prop: `onCompareRequest([File, File])` → App.tsx feeds PdfCompare `initialFiles`
- No DB table in `initDb`; `cluster_complexity_settings` is created lazily in `cluster.ts`

## Pipeline (`handleProcess`)
1. `processPdf(file)` per PDF: pdfjs text (lowercased, whitespace-collapsed, pages joined by `\n`), thumbnail, `scoreComplexity()`, and `paragraphs` (`extractPageParagraphs` per page → `finalizeParagraphs`).
2. Exact mode: SHA-256 of normalised text; identical hash = group. Semantic mode: `embedContentBatch` from `clusterEmbedService` (real Gemini `text-embedding-004` via `POST /v1/cluster/embed`, falls back to 768-dim keyword hash) → cosine matrix → greedy agglomerative clustering at `threshold/100`; similarity capped at 99.
3. Groups sorted by similarity desc and re-indexed; `computeUniqueClausesByGroup` + `generateGroupSummary` use the OLD 3-sentence windows (`extractClauses`, Jaccard 0.65). Do not change these when editing paragraph logic.
4. `detectRepeatedParagraphs` → Repeated Clauses tab.

## Complexity scoring (client-only, no API)
- `scoreComplexity(text, pageCount)` yields raw metrics: `fieldCount`, `pageCount`, `tableScore` (cap 12), `logicScore` (cap 20).
- Tier = `assignTier(metrics, thresholds)`; Static / Very Complex are implicit. Raw metrics are stored in `rawComplexityMap`; displayed `complexityMap` is a `useMemo` so threshold edits re-tier instantly.
- `ComplexitySettings` panel: default thresholds (`DEFAULT_THRESHOLDS`), auto-saved to localStorage `dih_cluster_complexity`; "Save to my account" → `PUT /v1/cluster/complexity-settings` (JWT, JSONB); account value overrides local on mount; Reset also `DELETE`s.

## Repeated Clauses (paragraph-based)
- Paragraph = reconstructed from pdfjs item positions (line gap, font-size change, bullet/number start, short last line); stitched across pages; kept only if ≥20 words, ends with terminal punctuation, ≥60% letters.
- Qualifies if a near-identical paragraph (word-set Jaccard ≥ 0.9, length ratio ≥ 0.8) occurs ≥2 times anywhere (cross-doc or repeated in one doc).
- Default sort: most referred (`totalCount`), tiebreak doc count; also sort by docs / coverage %.
- Tags (keyword score ≥2): Legal, Proprietary, Privacy, Financial, Regulatory; none = "General". "Refine tags with AI" posts batches of 12 to `/v1/llm/{gemini|claude|openai|grok}` (accelerator `Cluster`) using `dih_settings` provider/model; AI tags override keyword tags (`aiTags` state).
- Filters: tags (any-match), search, min occurrences (≥2), min documents, document. Exports (CSV with Tags column, Master HTML) use the filtered+sorted list.

## Gotchas
- Server `POST /v1/cluster` (multer) is the legacy API path; the UI does everything client-side except `/embed`. `/embed` and `/complexity-settings` must stay registered BEFORE `router.use(upload.array('files'))`.
- Text is lowercased for grouping, but paragraphs keep original case (separate extraction).
- Large batches (≥20 files) show a warning; progress steps = files + 3.
- Semantic similarity is capped at 99 because keyword embeddings can round non-identical docs to 100.

## Save to Project

Accelerator name "Cluster": payload = groups (id, similarity, files, summary), complexity per file (tier + metrics), filtered+sorted repeated clauses (text, tags, totalCount, docCount, occurrences; max 500).
