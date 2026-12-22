# XPath Extractor

Maps each visible value in a PDF to its full absolute XPath in a companion XML file.

## Files
- UI: `components/XPathExtractor.tsx`; results table = shared `ResultsTable`
- Service: `llmService.extractXPaths(pdfBase64, mimeType, xmlContent, templateName)`
- Server: `server/routes/xpathExtractor.ts` → `/v1/xpath-extractor` (multipart `pdf`,`xml`); prompt `XPATH_PROMPT`

## Critical path (`handleProcess`)
1. `fileToBase64(pdfFile)` (raw binary, NO pdfjs text extraction) and `fileToString(xmlFile)`.
2. `extractXPaths(...)`.
3. Gemini: PDF as multimodal `inlineData`. Claude: `{type:'document', source:{type:'base64',...}}` with `anthropic-beta: pdfs-2024-09-25`; through the `/v1/llm/claude` proxy the header is carried as a `beta` body field.

## LLM
Gemini `gemini-2.5-flash` / Claude `claude-sonnet-4-6`.

## Output
`[{value, xpath, templateName, pageNumber, fieldType}]`; CSV columns: Template Name, Page Number, Field Type, Value from PDF, XPath.

## Gotchas
- Only accelerator that sends raw PDF binary to the LLM.
- `pdfFile.name` becomes `templateName`.
- Large PDFs hit request size limits (Vercel bodies are capped at 4.5 MB).

## Save to Project

Accelerator name "XPath Extractor": payload = pdf/xml file names and the results array (max 500).
