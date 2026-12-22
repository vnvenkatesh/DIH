# Template Analyser

## Purpose
Batch-analyses PDF/Word communication documents: type, industry, purpose, audience, channel, completeness, regulatory compliance, sentiment/readability, overall score and A-F grade.

## Files
- `components/TemplateAnalyser.tsx` (~420 lines, default export; tool id `templateAnalyser`, rendered hidden/shown in `App.tsx`)
- `llmService.analyseTemplate(documentText, documentName)` routes to `analyseTemplate` in `services/geminiService.ts`, `claudeService.ts`, `openaiService.ts`, `grokService.ts`
- Types: `TemplateAnalysisResult`, `RegulationCheck`, `CompletenessAnalysis`, `SentimentAnalysis` in `types.ts`
- Also reused (own copy of the result card `TAResultCard`) in `components/PdfStudio/TemplateEditor.tsx` - uses same types/service.

## Inputs
One or more `.pdf/.doc/.docx` via local `MultiFileDropZone` (FileUploader is single-file only). Invalid extensions silently filtered.

## Key state
`files`, `fileStatuses` (pending|processing|done|error per file), `results: TemplateAnalysisResult[]`, `isProcessing`, `error`. `ResultCard` has tab state: overview | completeness | regulations | sentiment.

## Critical path (`handleProcess`)
1. Sequential loop over files; mark `processing`.
2. `extractText(file)`: pdf -> `extractTextFromPdf` (uses `window.pdfjsLib` global, throws "PDF.js not loaded" if absent); other -> `extractTextFromDocx` (`window.mammoth` `extractRawText`, else falls back to `FileReader.readAsText`, which yields garbage for real .docx binary).
3. `llmService.analyseTemplate(text, file.name)`.
4. Push result, update status; a per-file error does not stop the batch.

## LLM usage
Provider-routed through llmService; accelerator tag `Template Analyser`. Gemini: text truncated to **6000 chars**, `responseMimeType: application/json` with full `responseSchema`, then `documentName` overwritten with the filename. Claude: system prompt + max_tokens 4000, JSON regex-extracted. OpenAI/Grok: `cleanJson` parse. Prompt demands JSON with fields documentName, documentType, industry, purpose, targetAudience, channel, completeness{score,presentElements,missingElements,recommendations}, regulations[{name,status,accuracyScore,findings,recommendation}], sentiment{overall,tone,readabilityScore,readabilityGrade,complexity,keyEmotions}, overallScore, grade, summary, keyFindings, criticalIssues. Always checks FCA Consumer Duty, GDPR, Plain Language, WCAG (UK/FCA-oriented). No server route.

## Outputs
Result cards; `Export CSV` -> `template-analysis.csv` (one row/document: name, type, industry, purpose, channel, scores, grade, sentiment, readability, critical issues, key findings; only summary columns, no per-regulation detail).

## Gotchas
- Truncation limits verified only for Gemini (6000 chars); other providers' truncation unverified.
- `window.pdfjsLib` / `window.mammoth` globals: verify they are actually loaded in index.html/App, unlike other tools that import packages. Unverified in this pass.
- Results are not persisted; `error` state is set nowhere except initial reset (errors show per file).
- Status/grade colours: A green, B blue, C amber, D orange, F red; ScoreBar thresholds 80/60/40.

## Isolation notes
Shared `types.ts` and the four provider services hold the prompt - to change the prompt for this tool only, create a Template-Analyser-specific copy rather than editing shared services. PdfStudio TemplateEditor depends on the same `analyseTemplate`, so shared edits affect both.

## Save to Project

Accelerator name "Template Analyser"; payload: file names and the full analysis result objects.

## Library imports
(Updated) PDF/DOCX extraction now uses npm imports of `pdfjs-dist` and `mammoth` (it used to read `window.pdfjsLib`/`window.mammoth`, which nothing set, so PDFs failed with "PDF.js not loaded").
