# GhostDraft Generator

Converts a GhostDraft `.gd` template into a variable-mapped `.gd` XML with fill-point instructions, plus a sample XML.

## Files
- UI: `components/GhostDraftGenerator.tsx`
- Server: `server/routes/ghostDraftGenerator.ts` → `POST /v1/ghostdraft-generator` (`requireAuth`)
- ONLY accelerator that bypasses `llmService`: the UI POSTs `FormData` straight to the route with the JWT (`useAuth().token`); provider routing is server-side. Do not apply llmService patterns here.

## Inputs
Multipart: `gd` (required), `csv` (optional → deterministic mode), `xsd` (optional → sample XML), `gdref` (optional → GUID reuse); body `provider` (gemini|claude|openai). Keys are read per user from Postgres; env vars are fallback. Tiers: Gemini flash / Claude haiku / gpt-4o-mini.

## UI
State `gdFile, csvFile, xsdFile, gdRefFile, result {gdContent, sampleXml, variableMap, skipped, unresolved}`. `isAutoDetect = !csvFile`. `handleNewDocument()` clears only `gdFile` + result (CSV/XSD/gdRef persist). Domain colours: Claim=blue, Company=purple, Person=green. Downloads `${base}.gd` and `${base}-sample.xml`.

## Server pipeline
```
1 extractRtfFromGd          2 normalizeRtfBracketSpaces   3 extractRawTextFromRtf
4 detectVariables(csv) | autoDetectVariables              5 parseGdFile(ref)
6 assignResolvedNodes       7 filter unresolved (when ref .gd given)
8 applySubstitutionsToRtf   9 buildGdXml   10 buildSampleXml
11 findUnresolvedPlaceholders  12 respond {gdContent, sampleXml, variableMap, skipped, unresolved}
```

## Key functions
- `maskRtfPictBlocks(rtf)`: replaces `{\pict…}` groups with `\x00PICTn\x00` using brace-depth parsing (not regex; skips `\\`). Returns `{masked, restore}`. Needed because hex image data false-matches brackets.
- `normalizeRtfBracketSpaces`: masks pict, trims inner spaces (`[ foo ]`→`[foo]`; needs ≥1 leading space to trigger).
- `extractRtfFromGd`: `<rtf><![CDATA[…]]></rtf>` first, then plain `<rtf>` with entity decoding.
- `extractRawTextFromRtf`: strips RTF control codes (no LLM).
- `detectVariables(rawText, rows)` strategies per CSV row: (1) label already bracketed, (2) wrap plain label in bracket variants, (2.5) hyphen/space-normalised doc bracket compare, (3) sample value literal. All fail → `skipped`. No LLM fallback.
- `autoDetectVariables`: `/[\[<]\s*([A-Za-z][^\[\]<>\n\r]*?)\s*[\]>]/g`; first word → domain heuristic; sequential `fillPointId`.
- `heuristicMatch(row, instructions)`: `gdDomainHint(xsdPath)` (contact→Person, claim→Claim, policy|support→Company), PascalCase path-suffix candidates, domain-filtered then global exact `nodeName` match. No LLM (a wrong guess is worse than none).
- `assignResolvedNodes`: sets `v.resolved`; unresolved vars are dropped before substitution when a reference `.gd` is supplied (prevents tags for non-existent nodes).
- `applySubstitutionsToRtf`: replaces with `%[N]`; first occurrence uses `fillPointId`, later ones `nextId++`; zero-occurrence vars are not emitted.
- `buildGdXml`: GhostDraft 5.3 XML with hardcoded annotation-style UUIDs (format constants; do not change).
- `buildSampleXml(rows, xsdText)`: XSD-tree aware (`parseXsdTree`, sequence order, minOccurs, named types); `xsdLeafDefault` gives date/decimal/boolean defaults.
- `findUnresolvedPlaceholders`: rescans substituted RTF (pict masked).

## Gotchas
Always mask `\pict` before any regex over RTF. Route is JWT-protected; the UI must send `Authorization: Bearer`.

## Save to Project

Accelerator name "GhostDraft Template Build": payload = file names, variableMap, skipped, unresolved, sampleXml, gdContent (omitted with gdContentOmitted:true if >=500k chars).
