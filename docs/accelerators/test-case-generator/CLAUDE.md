# Test Case Generator

Generates categorised test cases from a business-rules CSV; output feeds Synthetic Data Generator bundle mode.

## Files
- UI: `components/TestCaseGenerator.tsx`
- Service: `llmService.generateTestCases(rulesAndHints)` → `TestCaseResult { testCases: TestCase[] }`
- No dedicated server route

## Two phases
1. File select (`handleFileChange`): `parseCsv()` + `validateCsv()` (requires `Field Name`, `Rule Type`; extra columns pass through) → `rules`. No LLM.
2. Generate (`handleGenerate`): `serializeRules(rules)` + `hints` → `generateTestCases`; IDs `TC-001…`.

## State
`rules` (ParsedRule[]), `parseError`, `hints`, `cases` (IndexedTestCase), `activeFilter` (All + 6 categories).

## Categories
Happy Path, Mandatory, Boundary, Conditional, Format, Calculation. Rule chips: Validation=red, Conditional=blue, Calculation=amber, Presentation=green. Priority: High=red, Medium=amber, Low=slate.

## Export
9-column CSV (Test Case ID, Field Section, Category, Description, Input Data, Expected Result, Priority, Preconditions, Test Steps) + JSON. The CSV is the input contract for Synthetic Data Generator; do not rename columns.

## LLM
Gemini `gemini-2.5-flash` with full `responseSchema` / Claude `claude-haiku-4-5-20251001`.

## Gotchas
`hints` are appended verbatim (additive, not filtering). No dedupe; overlapping rules give overlapping cases.

## Save to Project

Accelerator name "Test Cases": payload = file name, ruleCount, hints, all generated test cases (TC ids, first 2000).
