# Synthetic Data Generator (FieldExtractor)

Generates realistic synthetic XML from an XSD. With a test-cases CSV (from Test Case Generator) it produces per-category XML bundles.

## Files
- UI: `components/FieldExtractor.tsx` (exported as `SyntheticDataGenerator`)
- Layout mirrors Test Cases: stacked cards (XSD upload, optional CSV upload), indigo generate button, spinner + caption, red error banner, then stat tiles + export bar (CSV/XML/Save to Project/Reset) and a Test Cases-style table (basic mode) or `BundleCard` list (bundle mode). Own table markup replaces `ResultsTable`.
- Services: `llmService.generateSyntheticDataFromXsd`; `services/mockedXmlsService.ts` (`generateMockedXmlsFromTestCases`, Gemini+Claude only, no OpenAI)
- Server: `server/routes/syntheticData.ts` → `/v1/synthetic-data` (single `xsd`; basic mode only)

## Inputs / state
`xsdFile` (required), `testCasesCsvFile` (optional). State: `extractedData`, `generatedXml`, `xmlBundles` (MockedXmlBundle[]), `testCaseRows`.

## Modes
- Basic: `generateSyntheticDataFromXsd(xsd)`; silent `parseFieldsFromXml()` DOM fallback when `fields` is empty (intentional, no user notice).
- Bundle: `parseCsv` → `validateTestCasesCsv` (needs `TC_CSV_REQUIRED` headers) → `serializeTestCases` → `generateMockedXmlsFromTestCases` → 3–8 bundles covering all test case IDs; `BundleCard` per bundle with download.

## Category colours
Happy Path=green, Mandatory=red, Boundary=yellow, Conditional=purple, Format=blue, Calculation=orange.

## LLM
Gemini `gemini-2.5-flash` / Claude `claude-haiku-4-5-20251001`.

## Gotchas
- `TC_CSV_REQUIRED` is coupled to Test Case Generator's export columns; renaming a column there breaks bundle mode.
- Component filename ≠ export name.

## Save to Project

Accelerator name "Test Data"; payload: basic mode: extracted fields + generatedXml; bundle mode: bundles (description, testCaseIds, xmlContent), capped at 500.
