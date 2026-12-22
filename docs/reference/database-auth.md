# Database schema & authentication

> Moved verbatim from the root CLAUDE.md. Parts may lag the code (e.g. Grok provider, companies/projects tables); verify against source before relying on details.

## 6. Database Schema

Database: **Neon Postgres** (serverless). Pool: max 5 connections, SSL `rejectUnauthorized: false`. Managed in `server/db.ts → initDb()`.

### Table: `users`

```sql
CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      VARCHAR(100) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role          VARCHAR(20)  NOT NULL CHECK (role IN ('Admin', 'AppUser')),
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  updated_at    TIMESTAMPTZ DEFAULT NOW(),
  -- Preference columns (added with IF NOT EXISTS for idempotency):
  theme         VARCHAR(10)  DEFAULT 'light',
  llm_provider  VARCHAR(20)  DEFAULT 'gemini',
  gemini_api_key TEXT        DEFAULT '',
  claude_api_key TEXT        DEFAULT '',
  openai_api_key TEXT        DEFAULT '',
  gemini_model  VARCHAR(100) DEFAULT 'gemini-2.5-flash',
  claude_model  VARCHAR(100) DEFAULT 'claude-haiku-4-5-20251001',
  openai_model  VARCHAR(100) DEFAULT 'gpt-4o-mini'
);
```

### Table: `llm_usage_logs`

```sql
CREATE TABLE IF NOT EXISTS llm_usage_logs (
  id            SERIAL PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider      VARCHAR(20)  NOT NULL,
  model         VARCHAR(100) NOT NULL,
  input_tokens  INTEGER      NOT NULL DEFAULT 0,
  output_tokens INTEGER      NOT NULL DEFAULT 0,
  cost_usd      NUMERIC(12,8) NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  accelerator   VARCHAR(100) NOT NULL DEFAULT 'Other'
);

CREATE INDEX IF NOT EXISTS idx_llm_usage_logs_user_provider
  ON llm_usage_logs (user_id, provider);
```

### Seed Data

On first startup, if no Admin user exists, `initDb()` seeds:
- Username: `admin`, Password: `Admin@123` (bcrypt rounds=10), Role: `Admin`

---

## 7. Authentication System

### Mechanism
- **JWT** signed with `JWT_SECRET`, expiry **8 hours**
- Client stores `{ user, token }` as JSON in `localStorage` under key `dih_auth`
- Token expiry is checked client-side: `JSON.parse(atob(token.split('.')[1])).exp < Date.now()/1000`

### Middleware (`server/middleware/auth.ts`)

```typescript
requireAuth   // Verifies Bearer JWT → sets req.user = { id, username, role }
requireAdmin  // Calls requireAuth then checks role === 'Admin'; returns 403 otherwise
```

### Basic Auth (`server/middleware/basicAuth.ts`)

```typescript
requireBasicAuth  // Decodes Authorization: Basic <base64>, looks up DB, bcrypt compare
                  // Used ONLY by /v1/api (exactCompareApi) for external API consumers
```

### Routes requiring auth

| Route | Auth type |
|---|---|
| All `/v1/llm/*` | JWT (requireAuth) |
| `/v1/auth/me`, `/v1/auth/preferences` | JWT (requireAuth) |
| All `/v1/users/*` | JWT (requireAdmin) |
| `/v1/pdf-exact-compare` | JWT (requireAuth) |
| `/v1/ghostdraft-generator` | JWT (requireAuth) |
| `/v1/api` | HTTP Basic Auth |

### Roles

| Role | Permissions |
|---|---|
| `Admin` | Full user CRUD, all tools, own preferences |
| `AppUser` | All tools, own preferences only |

### Key flow on login
1. `POST /v1/auth/login` → validates credentials → returns JWT + full user object (including API keys)
2. `App.tsx` receives user → hydrates `SettingsContext` + writes `dih_settings` to localStorage
3. All subsequent LLM calls read API keys from localStorage via `llmService.ts` (outside React tree)
4. API keys are stored in DB and fetched server-side before each LLM proxy call — client receives them only as part of the user object on login

---
