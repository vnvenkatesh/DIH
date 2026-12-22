# PDF Visual Compare

Word-level visual diff with DP page matching (handles inserted/deleted pages). No LLM, fully client-side. Largest comparison component (~68 KB).

## Files
- UI: `components/PdfVisualCompare.tsx`
- Server equivalents (JWT, deterministic): `server/routes/pdfExactCompare.ts` → `/v1/pdf-exact-compare` (`requireAuth`, `mode` simple|precise); external Basic-Auth API `server/routes/exactCompareApi.ts` → `/v1/api` (`diffMode`; returns `areDocumentsSame` + `differences.difference[]` with diffID, PageNumber, typeOfDiff, positionInPage, diffSeverity, textA, textB)
- Also `server/lib/pdfFont.ts` for font-aware extraction on the server

## Inputs / state
`fileA`, `fileB`, `exclusionInput` (comma/newline strings stripped from BOTH docs), `diffMode` (simple|precise). State: `pdfDocA/B`, `pageResults`, `summary`, `navList`, `navIndex`, `controlsCollapsed`, `summaryCollapsed`.

## Critical path (`handleCompare`)
1. `extractPageWords(pdfDoc, exclusions)` in parallel (char X ≈ `item.width / charCount`; punctuation merged into previous token).
2. `buildParagraphs()` global paragraph bag (page-shift suppression).
3. `matchPages(bagsA, bagsB)` DP on Jaccard, `MATCH_THRESHOLD = 0.25`; traceback 1=match, 2=skipA, 3=skipB.
4. Per pair: `diffLines()` (paragraph LCS → `diffWordsWithSpace`) + optional pixel diff.
5. `mergeRunHighlights()` merges adjacent same-type highlights on a line (within 70% height, gap ≤1.2× line height).

## Precise mode
`checkWordStyleReasons()`; `colorBucket()` maps pixel average to light/red/warm/blue/green/dark; strips font subset prefixes (`ABCDEF+`, `g_d0_`).

## Normalisers
`normForCompare` (NFKC+whitespace), `normForLineIdentity` (alpha+spaces), `normForParaIdentity` (alpha only).

## Navigation
`navList` ordered ids; `navigate(1|-1)` scrolls paired L/R DOM nodes.

## Gotchas
- `MATCH_THRESHOLD = 0.25` is intentionally low for sparse pages.
- Font-prefix stripping is essential; pdfjs reports subset names.
- External `/v1/api` uses HTTP Basic Auth (`requireBasicAuth`), not JWT.

## Save to Project

Accelerator name "PDF Visual Compare": payload = file names, diffMode, summary counts, per-page pairing + difference list (type, text, styleReason; no coordinates).
