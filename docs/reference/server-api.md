# Server architecture & shared API routes

> Moved verbatim from the root CLAUDE.md. Parts may lag the code (e.g. Grok provider, companies/projects tables); verify against source before relying on details.

## 13. Server Architecture

### `server/app.ts`

```typescript
const app = express();
app.use(cors());                           // All origins
app.use(express.json({ limit: '50mb' })); // Body size limit

// Route registration order matters — rationalizer/embed before multer
app.use('/v1/auth', authRouter);
app.use('/v1/users', usersRouter);
app.use('/v1/llm', llmRouter);
app.use('/v1/rationalizer', rationalizerRouter);  // includes /embed
app.use('/v1/pdf-compare', pdfCompareRouter);
app.use('/v1/pdf-exact-compare', pdfExactCompareRouter);
app.use('/v1/api', exactCompareApiRouter);
app.use('/v1/data-mapping', dataMappingRouter);
app.use('/v1/xpath-extractor', xpathExtractorRouter);
app.use('/v1/synthetic-data', syntheticDataRouter);
app.use('/v1/layout-recommendation', layoutRecommendationRouter);
app.use('/v1/ghostdraft-generator', ghostDraftRouter);
app.use('/v1/pdf-validator', pdfValidatorRouter);

// Health
app.get('/v1/health', (req, res) => res.json({ status: 'ok', timestamp: new Date().toISOString() }));

// Global error handler
app.use((err, req, res, next) => {
  const status = err.status ?? err.statusCode ?? 500;
  res.status(status).json({ error: err.message });
});
```

### `server/index.ts`

```typescript
dotenv.config({ path: '.env.local' });
initDb()
  .then(() => app.listen(process.env.API_PORT ?? 3001))
  .catch(() => process.exit(1));
```

### `api/index.ts` — Vercel Serverless Entry

```typescript
// Checks 5 required env vars at cold-start
const REQUIRED_ENV = ['PGHOST','PGUSER','PGDATABASE','PGPASSWORD','JWT_SECRET'];
// Uses module-level `initialized` flag to skip re-running initDb on warm invocations
// Wraps Express app as a serverless handler
// maxDuration: 300 (set in vercel.json)
```

### `server/db.ts`

```typescript
const pool = new Pool({
  host: process.env.PGHOST,
  user: process.env.PGUSER,
  database: process.env.PGDATABASE,
  password: process.env.PGPASSWORD,
  max: 5,
  ssl: { rejectUnauthorized: false }
});
```

`initDb()` runs all `CREATE TABLE IF NOT EXISTS` and `ADD COLUMN IF NOT EXISTS` statements (idempotent), then seeds the default admin account if none exists.

### `server/utils/usageLogger.ts`

`logUsage({ userId, provider, model, inputTokens, outputTokens, costUsd, accelerator })` — inserts a row into `llm_usage_logs`. Called by all three LLM proxy routes after successful responses.

---

## Shared routes

### Auth Routes (`/v1/auth`)

**`POST /v1/auth/login`**
```
Body:     { username: string, password: string }
Response: { token: string, user: ClientUser }
Logic:    Case-insensitive username lookup → bcrypt.compare → JWT sign (8h)
Errors:   401 invalid credentials
```

**`GET /v1/auth/me`** _(requireAuth)_
```
Response: { user: ClientUser }
```

**`PUT /v1/auth/preferences`** _(requireAuth)_
```
Body:     { theme?, llm_provider?, gemini_api_key?, claude_api_key?, openai_api_key?,
            gemini_model?, claude_model?, openai_model? }
Response: { user: ClientUser }  (updated)
```

---

### User Management Routes (`/v1/users`) _(requireAdmin)_

**`GET /v1/users`** → `[{ id, username, role, created_at }]`

**`POST /v1/users`**
```
Body:     { username, password, role: 'Admin'|'AppUser' }
Response: { id, username, role, created_at }  (201)
Errors:   409 if username already exists
```

**`PUT /v1/users/:id`**
```
Body:     { username, role, password? }
```

**`DELETE /v1/users/:id`**
```
Guard:    Cannot delete own account
Response: 204 No Content
```

---

### LLM Proxy Routes (`/v1/llm`) _(requireAuth on all)_

**`POST /v1/llm/gemini`**
```
Body:     { model, contents, generationConfig, accelerator? }
Logic:    Fetches per-user gemini_api_key from DB (fallback: env GEMINI_API_KEY)
          Proxies to Gemini REST API; logs usage via usageLogger
Errors:   400 "Gemini API key not configured..." if no key
```

**`POST /v1/llm/claude`**
```
Body:     { model, max_tokens, messages, beta?, accelerator? }
Logic:    Fetches per-user claude_api_key from DB
          Adds anthropic-version: 2023-06-01 header
          If body.beta present → sets anthropic-beta header
          401 from upstream → returns 400 "invalid key"
```

**`POST /v1/llm/openai`**
```
Body:     { model, messages, response_format?, accelerator? }
Logic:    Fetches per-user openai_api_key from DB
          280s AbortSignal timeout → 504 on timeout
```

**`GET /v1/llm/stats`** _(requireAuth)_
```
Response: {
  summary: [{ provider, total_calls, total_input_tokens, total_output_tokens, total_cost_usd }],
  recent:  [last 10 log rows]
}
```

---

### Health Check

**`GET /v1/health`**
```
Response: { status: 'ok', timestamp: ISO string }
```

## 15. TypeScript Types

All in `types.ts`:

```typescript
interface FormField            { field: string; value: string }
interface SyntheticDataResult  { fields: FormField[]; generatedXml?: string }
interface XPathMapping         { value: string; xpath: string; templateName: string; pageNumber: string; fieldType: string }
interface DataMapping          { field: string; xsdPath: string; sampleValue: string; templateName: string; pageNumber: string }
interface DataMappingResult    { mappings: DataMapping[]; generatedXml: string }
interface ConsolidatedDataMapping { field: string; xsdPath: string; sampleValue: string; templateCount: number; templates: string[] }

interface Highlight {
  bbox: { left: number; top: number; width: number; height: number };
  tooltipContent: React.ReactNode;
  highlightKind?: 'diff'|'semantically-same'|'added'|'removed'|'modified'|'font'|'pixel-diff';
}
interface ComparisonDifference { page: number; highlightsA: Highlight[]; highlightsB: Highlight[] }

interface ProcessedDocument    { file: File; text: string; hash?: string; embedding?: number[]; thumbnail?: string }
interface DocumentGroup        { id: number; documents: ProcessedDocument[]; similarity: number }
interface ClauseOccurrence     { documentName: string; count: number }
interface ClauseMatch          { text: string; occurrences: ClauseOccurrence[]; totalCount: number; frequency: number }

interface LayoutRecommendationResult { emailVersion: string; whatsappVersion: string }

interface BusinessRule {
  fieldName: string; ruleType: 'Validation'|'Conditional'|'Calculation'|'Presentation';
  condition: string; actionFormula: string; errorMessage: string;
  dependentFields: string; priority: 'High'|'Medium'|'Low';
  sourceReference?: string; pageReference?: string;
}
interface BusinessRulesResult  { rules: BusinessRule[] }

interface TestCase {
  fieldSection: string; category: 'Happy Path'|'Mandatory'|'Boundary'|'Conditional'|'Format'|'Calculation';
  testDescription: string; inputData: string; expectedResult: string;
  priority: 'High'|'Medium'|'Low'; preconditions: string; testSteps: string;
}
interface TestCaseResult       { testCases: TestCase[] }

interface MockedXmlBundle      { testCaseIds: string[]; description: string; xmlContent: string }
interface MockedXmlsResult     { xmlBundles: MockedXmlBundle[] }

interface AccessibilityCriterion {
  id: string; standard: string; name: string;
  status: 'pass'|'fail'|'warning'|'not-applicable';
  level?: string; severity?: 'critical'|'major'|'minor';
  issue?: string; recommendation?: string;
}
interface AccessibilityStandard { name: string; score: number; criteria: AccessibilityCriterion[] }
interface AccessibilityResult {
  overallScore: number; grade: 'A'|'B'|'C'|'D'|'F';
  summary: string; standards: AccessibilityStandard[];
  criticalIssues: number; majorIssues: number; minorIssues: number;
  passed: number; totalChecked: number;
}
```

---
