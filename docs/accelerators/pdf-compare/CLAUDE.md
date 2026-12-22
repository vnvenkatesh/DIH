# PDF Compare (Semantic / Exact / Precise)

Side-by-side comparison of two PDFs: AI semantic diff, client-side exact diff, or pixel-block diff.

## Files
- UI: `components/PdfCompare.tsx` (props `initialFiles?: [File, File]`, `onInitialFilesConsumed?`)
- Services: `llmService.performSemanticComparison` → `/v1/llm/gemini|claude`
- Server (API use): `server/routes/pdfCompare.ts` → `/v1/pdf-compare`; prompt `SEMANTIC_COMPARE_PROMPT` in `server/gemini.ts`; helpers `server/lib/pdf.ts` (`extractPagesText`)

## Modes (`comparisonMode`, `exactDiffMode`)
- Semantic: pdfjs text → `performSemanticComparison(textA, textB)` → `{textA,textB,reason,kind}[]` → `findBboxForSnippet()` locates highlights.
- Exact: `groupIntoParagraphs()` → `diffArrays()` (npm `diff`) → added/removed/modified.
- Precise: `findPixelDiffRegions()` renders pages to canvas, 10px grid, >5% pixel diff = purple (expensive).

## State
`pdfDocA/B` (PDFDocumentProxy), `results` (ComparisonDifference[]), `flatDifferences`, `currentDifferenceIndex`, `activeTooltip`, `hasCompared` (ref).

## Highlight colours
green = semantically same, blue = added, red = removed, yellow = modified, orange = font diff, purple = pixel diff.

## API (`POST /v1/pdf-compare`, multipart `fileA`,`fileB`, body `mode`)
Returns `{ totalDifferences, differences: [{page,type,textA,textB,reason}] }`. Semantic mode uses Gemini `gemini-2.5-flash` with structured schema; exact uses `diffWordsWithSpace`. No auth middleware on this route.

## LLM
Gemini `gemini-2.5-flash` / Claude `claude-haiku-4-5-20251001` (UI path).

## Gotchas
- `findBboxForSnippet()` is substring-only; snippets spanning pdfjs item boundaries may not highlight.
- Changing `comparisonMode`/`exactDiffMode` auto-recompares if `hasCompared.current` is true.
- `initialFiles` (from Cluster) is consumed once via `onInitialFilesConsumed` to avoid re-init loops.
- Sync scroll is proportional (`viewerARef`/`viewerBRef`, `handleScroll`).

## Save to Project

Accelerator name "PDF AI Compare": payload = file names, mode/depth, totalDifferences, differences (page, kind, detail text flattened from tooltip; max 500).
