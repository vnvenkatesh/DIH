# PII Detector & Redactor

Finds personal/sensitive data in a PDF or DOCX and exports a redacted PDF. Sidebar: Forms Utilities → "PII Detector & Redactor" (tool id `piiRedactor`). Rule-based detection is fully client-side (no server route, nothing uploaded). An OPTIONAL "Use AI detection" toggle (default OFF) sends the document TEXT (never the file) to the user's selected provider.

## Files
- UI: `components/PiiRedactor.tsx`
- Detection (pure functions): `services/piiDetectionService.ts` (`PII_CATEGORIES`, `findPii`, `maskValue`)
- AI scan: `services/piiAiService.ts` (`detectPiiWithAI`; PII-specific, calls `/v1/llm/{gemini|claude|openai|grok}` with accelerator tag "PII Detector")
- Shared: `components/SaveToProjectButton.tsx`, `components/FileUploader.tsx` (read-only use)

## Pipeline
1. PDF: pdfjs text items → per-page `PageModel` (text + segments with x/y/w/h in PDF points, top-left origin). Items on the same baseline are joined without a space unless the gap > 0.2×font height (so numbers split across items still match); line changes become `\n`. DOCX: mammoth raw text, one model, no rects.
2. `findPii(text, enabledCategories, customTerms)` runs per page; results are memoised, so toggling categories or editing custom terms re-detects instantly without re-parsing.
3. Each match → `Finding` with rects (`rectsFor`: character range mapped proportionally onto the overlapping items).
4. Preview canvas (scale 1.3) with clickable overlay boxes; unticking a finding keeps it.
5. `redactPdf`: renders every page at scale 2.5, paints black boxes (1.5 pt padding), exports JPEG 0.9, rebuilds the PDF with pdf-lib (`embedJpg`, original page size). Text under the boxes is removed because the output is image-only; it is not selectable/searchable. DOCX: only "Download redacted text (.txt)".

## AI detection (opt-in toggle)
The "Use AI detection" switch is OFF by default, so no LLM call happens unless the user turns it on. Turning it on shows a confirmation naming the provider; if a document is loaded it scans immediately, and later uploads are scanned automatically while the switch stays on (`aiEnabledRef`). A "Re-scan" button appears while on. Turning it off cancels any scan in flight (`aiScanId` makes stale results ignored), drops all AI findings (`aiTerms`), and leaves rule-based results. `runAiScan(pageTexts)` → `detectPiiWithAI` chunks text (~7k chars, max 40 chunks) and asks the LLM for exact strings + category (name|address|dob|id|other). `findPii(..., aiTerms)` locates every occurrence (whitespace-tolerant, case-insensitive), so repeated names are redacted everywhere. An AI match that fully contains rule matches replaces them (e.g. a whole address); otherwise rule matches win. AI findings carry an "AI" badge and `Found by` in the CSV; a scan auto-enables name/address/dob/id/other. The UI shows pages/characters read so an empty text layer (scanned PDF) is obvious.

## Categories (`piiDetectionService.ts`)
ssn (dashed, or 9 digits after "SSN"), card (Luhn), iban (mod-97), email, phone, dob (after a DOB label), account/policy/claim no. (after a label, must contain a digit), idDoc (passport/licence after a label), ip (IPv4), address (number + street + street type), name (labelled; default OFF, over-matches), other (AI only), custom (user terms, case-insensitive). Overlaps resolved by `PRIORITY` order. Labelled patterns redact only the value (capture group 1), not the label.

## Output / privacy
CSV report contains MASKED values only (`maskValue`, last 4 chars). Save to Project ("PII Detector") stores counts + masked findings, never raw values.

## Limits / gotchas
- Scanned (image-only) PDFs have no text; the tool shows a message. No OCR.
- Names and free-form addresses are only found by the opt-in AI scan (or labelled-name rule / custom terms). LLM output can miss items or include false positives: always review the preview.
- Rect geometry assumes pdfjs item width/height; rotated text may have imprecise boxes: always review the preview.
- Large PDFs: redaction renders pages one at a time to limit memory.

## Isolation
Self-contained; imports no accelerator code.
