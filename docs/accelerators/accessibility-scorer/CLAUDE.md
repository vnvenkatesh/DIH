# Accessibility Scorer

WCAG 2.1 Level A/AA text-based audit of a PDF; score 0–100, grade A–F, per-criterion detail.

## Files
- UI: `components/AccessibilityScorer.tsx` (`ScoreGauge`, `CriterionRow`)
- Service: `llmService.scoreAccessibility(documentText, fileName)` (no dedicated server route; goes via `/v1/llm/*`)
- Types: `AccessibilityResult`, `AccessibilityStandard`, `AccessibilityCriterion` in `types.ts`

## Critical path (`handleScore`)
1. `extractTextFromPdf(file)` (pdfjs).
2. HARD TRUNCATION `text.slice(0, 4000)` (≈ first two pages). Intentional token limit; do not remove. `pdfMeta.analyzedChars` shows coverage in the UI.
3. `scoreAccessibility(text, file.name)`; `_fileName` is unused.

## Display
Gauge: ≥80 green, ≥60 amber, ≥40 orange, else red. Grades: A 90–100, B 75–89, C 60–74, D 40–59, F 0–39. Criteria sorted fail → warning → pass → N/A; severity badges critical=red, major=orange, minor=amber.

## LLM
Gemini `gemini-2.5-flash` WITHOUT `responseSchema` (uses `cleanJson()` fence/brace stripping, unlike other Gemini calls) / Claude `claude-haiku-4-5-20251001`.

## Gotchas
Visual checks (alt text, contrast, tagged structure) cannot be verified from text; the prompt says to mark them "warning" but the LLM may emit "fail". Only text is analysed, not PDF tags.

## Save to Project

Accelerator name "Accessibility Check"; payload: full AccessibilityResult (score, grade, standards/criteria) plus pdfMeta.
