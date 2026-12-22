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
ssn (dashed, or 9 digits after "SSN"), card (Luhn), iban (mod-97), email, phone, dob (after a DOB label), account/policy/claim no. (after a label, must contain a digit; PLUS a fallback: when the page has a label like "POLICY NUMBER" but the value is printed elsewhere, e.g. a footer box, identifier-shaped tokens of 8-20 upper-case alphanumerics with ≥6 digits and an optional " - NN" suffix are flagged), idDoc (passport/licence after a label), ip (IPv4), address (number + street + street type), name (labelled; default OFF, over-matches), other (AI only), custom (user terms, case-insensitive). Overlaps resolved by `PRIORITY` order. Labelled patterns redact only the value (capture group 1), not the label.

## Output / privacy
CSV report contains MASKED values only (`maskValue`, last 4 chars). Save to Project ("PII Detector") stores counts + masked findings, never raw values.

## Limits / gotchas
- Scanned (image-only) PDFs have no text; the tool shows a message. No OCR.
- Names and free-form addresses are only found by the opt-in AI scan (or labelled-name rule / custom terms). LLM output can miss items or include false positives: always review the preview.
- Rect geometry assumes pdfjs item width/height; rotated text may have imprecise boxes: always review the preview.
- Large PDFs: redaction renders pages one at a time to limit memory.

## Isolation
Self-contained; imports no accelerator code.

- **Reading order:** pdfjs `getTextContent()` items are in content-stream order, not visual order (labels and adjacent values can be far apart). `buildPdfModels` passes positioned items to `assemblePageText()` (`services/piiDetectionService.ts`), which groups items into lines by y, sorts left→right, and inserts spaces by gap. The labelled `account` match also captures an optional ` - NN` suffix (e.g. `3602HF059663 - 26`).

## Layout, OCR, tags, verification (latest)
- **OCR:** `services/piiOcrService.ts` (tesseract.js 7, lazy-loaded, English; engine + language data download from the jsdelivr CDN on first use). `buildPdfModels` OCRs any page with < 25 non-space characters (render 2.5×, word boxes → `PositionedItem` → same `assemblePageText`). OCR failure shows a warning (those pages are unchecked); OCR'd pages are flagged "review in preview".
- **Label / table detection:** `findLabelledByLayout(text, segs)` (called by `findPii` when `segs` are passed). Merges nearby segments into cells; a cell that is a known label (SSN, DOB, Policy/Member/Account no., Passport/Licence, Phone, Email, Name…) takes the value to its right, else the value below it; when the label sits in a header row (other labels on the same line) the whole column beneath is taken. "Label: value" inside one cell needs a colon/#. Values are validated per category (digits, date shape, `@`, capitalised name). Layout matches replace smaller rule matches they contain.
- **Redaction tags:** `PII_TAGS` + `redactText()`; option "Label each redaction" paints white `[SSN]` text on the black box (skipped if the box is too small) and writes `[SSN]` instead of `[REDACTED]` in the .txt export.
- **Verify output:** after building the PDF: (1) text layer of the output is extracted and must not contain redacted values; (2) unless unticked, each redacted page canvas is OCR'd and re-scanned with the rules plus an exact check for every redacted value (values the user chose to keep are ignored). Result panel: green "Verified" or red list of possible residuals. DOCX .txt export is re-scanned too. Not a guarantee.
