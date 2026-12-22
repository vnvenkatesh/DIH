# AI service layer & provider models

> Moved verbatim from the root CLAUDE.md. Parts may lag the code (e.g. Grok provider, companies/projects tables); verify against source before relying on details.

## 12. AI Service Layer

### Architecture

```
Component
  └── llmService.ts          (reads dih_settings localStorage → routes to provider)
        ├── geminiService.ts  (POST /v1/llm/gemini with Bearer token)
        ├── claudeService.ts  (POST /v1/llm/claude with Bearer token)
        └── openaiService.ts  (POST /v1/llm/openai with Bearer token)
```

### `services/llmService.ts`

Provider router. Reads `llmProvider` from `dih_settings` localStorage. All functions have identical signatures across providers.

| Function | Returns | Notes |
|---|---|---|
| `generateSyntheticDataFromXsd(xsdContent)` | `Promise<SyntheticDataResult>` | |
| `extractXPaths(pdfBase64, mimeType, xmlContent, templateName)` | `Promise<XPathMapping[]>` | |
| `generateDataMap(docxContent, xsdContent, templateName)` | `Promise<DataMappingResult>` | |
| `performSemanticComparison(textA, textB)` | `Promise<{textA,textB,reason,kind}[]>` | |
| `generateLayoutRecommendations(documentText)` | `Promise<LayoutRecommendationResult>` | |
| `scoreAccessibility(documentText, fileName)` | `Promise<AccessibilityResult>` | |
| `extractBusinessRules(docText)` | `Promise<BusinessRulesResult>` | |
| `generateTestCases(rulesAndHints)` | `Promise<TestCaseResult>` | |
| `embedContentBatch(texts)` | `Promise<number[][]>` | Gemini only; client-side word-hash (no API call) |

### `services/geminiService.ts`

- `callGemini(model, contents, generationConfig)` — POSTs to `/v1/llm/gemini` with `Authorization: Bearer <token>` from `dih_auth` localStorage
- `extractJsonText(result)` — filters out Gemini `thought` parts from thinking models
- `getGeminiModel()` — reads from `dih_settings` localStorage
- Module-level `let _accelerator = 'Other'` for usage logging tag
- Uses `responseMimeType: 'application/json'` + `responseSchema` for structured output on all functions **except** `scoreAccessibility` (uses `cleanJson()` post-processing)
- `embedContentBatch(texts)` — pure client-side word-hash function, 768-dim normalized vectors, no API call

### `services/claudeService.ts`

- `callClaude(payload, extraHeaders)` — POSTs to `/v1/llm/claude`; `body.beta` field serialized as `anthropic-beta` header server-side
- `getClaudeModel()` — reads from `dih_settings` localStorage
- **Tier usage**: Claude Sonnet for XPath extraction and data mapping; Haiku for all other tasks

### `services/openaiService.ts`

- `callOpenAI(model, messages, jsonMode)` — POSTs to `/v1/llm/openai`; `jsonMode=true` adds `response_format: { type: 'json_object' }`
- Helper: `cleanJson()` / `cleanJsonArray()` to strip markdown code fences

### `services/mockedXmlsService.ts`

Accelerator-specific service (isolated per the shared-code isolation rule). Provides `generateMockedXmlsFromTestCases(xsdContent, testCasesText)` → `Promise<MockedXmlsResult>`. Supports Gemini and Claude only (no OpenAI). Prompts LLM to produce 3–8 XML bundles covering all test case IDs.

### `services/rationalizerEmbedService.ts`

Drop-in replacement for `llmService.embedContentBatch`. Tries real Gemini `text-embedding-004` via `POST /v1/rationalizer/embed`; falls back to keyword-hash if no API key or API call fails. API key read from `dih_settings` localStorage.

---

## 18. AI Provider Model Defaults & Pricing

### Default Models

| Provider | Default Model | localStorage key |
|---|---|---|
| Gemini | `gemini-2.5-flash` | `dih_settings.geminiModel` |
| Claude | `claude-haiku-4-5-20251001` | `dih_settings.claudeModel` |
| OpenAI | `gpt-4o-mini` | `dih_settings.openaiModel` |

### Supported Models (with pricing tracked in `usageLogger.ts`)

**Gemini:** `gemini-2.5-flash`, `gemini-2.5-pro`, `gemini-2.0-flash`, `gemini-1.5-flash`, `gemini-1.5-pro`

**Claude:** `claude-haiku-4-5-20251001`, `claude-sonnet-4-6`, `claude-opus-4-8`, `claude-3-5-haiku-20241022`, `claude-3-5-sonnet-20241022`

**OpenAI:** `gpt-4.1`, `gpt-4.1-mini`, `gpt-4o`, `gpt-4o-mini`, `gpt-4-turbo`, `gpt-3.5-turbo`

### Per-Task LLM Tier Usage

| Task | Gemini | Claude | OpenAI |
|---|---|---|---|
| Synthetic data, layout, accessibility, test cases | `gemini-2.5-flash` | `claude-haiku-4-5-20251001` | `gpt-4o-mini` |
| XPath extraction, data mapping | `gemini-2.5-flash` | `claude-sonnet-4-6` | `gpt-4o-mini` |

---
