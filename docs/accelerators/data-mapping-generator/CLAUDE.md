# Data Mapping Generator

Extracts variable fields from DOCX templates, maps them to XSD XPaths, and generates populated XML plus a consolidated cross-template field inventory.

## Files
- UI: `components/DataMappingGenerator.tsx`
- Service: `llmService.generateDataMap(docxContent, xsdContent, templateName)`
- Server: `server/routes/dataMapping.ts` → `/v1/data-mapping` (direct API; UI normally bypasses it); prompt `DATA_MAPPING_PROMPT` in `server/gemini.ts`

## Inputs / state
`docxFiles` (one or more DOCX/text), `xsdFile`. State: `fileProgress` (`pending|processing|done|error`), `consolidated` (ConsolidatedDataMapping[]), `generatedXml`.

## Critical path (`handleProcess`, sequential per file for progress)
1. `fileToString(file)`: mammoth `convertToHtml()` for .docx (keeps tables), FileReader for text.
2. `htmlToStructuredText(html)`: 2-col tables → `label: value`; multi-col → `header: cell`.
3. `generateDataMap(...)`.
4. `consolidateMappings(all)`: key = `normalizeKey(field)` (lowercase, `_-`→space, split camelCase, strip punctuation); `mostCommon(xsdPaths)` wins; groups `templateName`; sorted by `templateCount` desc.

## LLM
Gemini `gemini-2.5-flash` / Claude `claude-sonnet-4-6` (higher tier). Server route uses Gemini flash only.

## Outputs
CSV and XML (`formatXml()` pretty-printer). `generatedXml` reflects the FIRST file only (no XML merge).

## Gotchas
- `"path not found"` is the sentinel `xsdPath` when no match; exports and consolidation filter on it. Do not rename.
- `TemplatesBadge` popover lists templates per field.
- Response shape: `{ mappings:[{field,xsdPath,sampleValue,templateName,pageNumber}], generatedXml }`.

## Save to Project

Accelerator name "Dynamic Fields": payload = template names, xsd name, consolidated mappings (max 500), generatedXml string.
