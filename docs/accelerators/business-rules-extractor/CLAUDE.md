# Business Rules Extractor

## Purpose
Extracts structured business rules (Validation, Conditional, Calculation, Presentation) from a DOCX form spec/BRD, including implicit rules and reviewer comments.

## Files
- `components/BusinessRulesExtractor.tsx` (~390 lines; `React.forwardRef`, handle `BusinessRulesExtractorHandle { extract(fileOverride?), preloadFiles(files) }`; tool id `businessRulesExtractor`, rendered as `<BusinessRulesExtractor />` in App.tsx with no ref - the handle has no other caller found in the repo)
- `services/llmService.ts` `extractBusinessRules(docText)` -> provider `extractBusinessRules` in gemini/claude/openai/grok services. Each has its own copy of `businessRulesPrompt`.
- Types: `BusinessRule`, `BusinessRulesResult` in `types.ts`.
- Reused by Flow (`template-testing` step 1) and conceptually feeds TestCaseGenerator (CSV columns).

## Inputs
Single `.docx` via shared `FileUploader` (DOCX only; no PDF).

## Key state
`file`, `loading`, `error`, `result: BusinessRulesResult | null`, `activeFilter` (All|Validation|Conditional|Calculation|Presentation).

## Critical path (`handleExtract`)
1. `extractDocxText(file)`: two independent `arrayBuffer()` reads in parallel (mammoth and the zip reader must not share a buffer).
   - body: `mammoth.convertToHtml` -> `htmlToText` (tables become `cell | cell` lines)
   - comments: `extractDocxComments` -> `readZipEntry(buf,'word/comments.xml')` (hand-written ZIP central-directory parser + `DecompressionStream('deflate-raw')`) -> `DOCUMENT REVIEWER COMMENTS:\n[author]: text`
2. Empty text -> error. 3. `extractBusinessRules(text)` -> `setResult`. 4. Filter chips + counts per type.

## LLM usage
Accelerator tag `Business Rules`. Prompt (identical idea across providers): act as COTS/document-automation analyst; recognise implicit rules (placeholders like `<Field>`/`$x,xxx`/`MM/DD/YYYY`, state/segment-labelled comments -> Conditional, date arithmetic -> Calculation, formatted values -> Presentation); extract exactly 4 rule types; fields returned: fieldName, sourceReference (<=12 word verbatim excerpt, "—" if none), ruleType, condition, actionFormula, errorMessage, dependentFields, priority (High/Medium/Low), pageReference (default "Page 1"). Gemini uses `responseSchema` (required: all but sourceReference/pageReference); Claude (max_tokens 8192), OpenAI (json mode) and Grok parse via `cleanJson`. No truncation of input text; no server route.

## Outputs
CSV (`<base>.csv`, columns Field Name, Source Reference, Rule Type, Condition, Action / Formula, Error Message, Dependent Fields, Priority, Page Ref) and JSON (`<base>.json`).

## Gotchas
- Comments only come from DOCX zip; reviewer comments are treated as valid rule sources.
- `pageReference` is LLM-guessed (DOCX has no real pages) - treat as approximate.
- CSV column order/names differ from TestCaseGenerator's required `Field Name`,`Rule Type` only by superset; keep those two headers if editing export.
- Very large documents are sent whole; may exceed output token limits (Claude 8192) and truncate JSON -> parse error.

## Isolation notes
Prompt lives in 4 shared provider services; tool-specific prompt changes need an accelerator-specific copy, not edits to shared files. Flow imports the same function, so signature changes affect both.

## Save to Project

Accelerator name "Business Rules"; payload: file name and all extracted rules (unfiltered).

## PDF input
Accepts `.docx` or text-based `.pdf` (`extractPdfText`: pdfjs, newline when the baseline moves, `[Page N]` markers). Scanned PDFs yield no text and show an error.
