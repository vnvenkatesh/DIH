# Frontend architecture, contexts, shared UI

> Moved verbatim from the root CLAUDE.md. Parts may lag the code (e.g. Grok provider, companies/projects tables); verify against source before relying on details.

## 8. Frontend Architecture

### Entry Point
`index.html` → `index.tsx` → `App.tsx`

### `index.html` key features
- Loads **Tailwind CSS via CDN**: `https://cdn.tailwindcss.com` with `darkMode: 'class'` config
- Contains an **importmap** for browser-native ESM: React 19, react-dom, pdfjs-dist 5.4.624, diff, @google/genai
- Loads `index.tsx` as `type="module"`

### `App.tsx` — Main Shell
- Wraps everything in `<AuthContext>` and `<SettingsContext>` providers
- Unauthenticated: renders `<Login />`
- Authenticated: renders sidebar navigation + tool area
- **Single-SPA with hidden divs**: all tool components are mounted simultaneously; visibility controlled by `className={activeTool === 'X' ? '' : 'hidden'}` — avoids unmount/remount which would lose local state
  - **Exception**: `SettingsPage`, `HelpPage`, `ApiDocs` are conditionally rendered (not hidden) because state loss is acceptable there
- On login, hydrates `SettingsContext` from DB user preferences via `useSettings().updateSettings()`
- `AiInUseIndicator` renders in the top navigation bar — shows current LLM provider and warns if no key configured

---

## 9. React Contexts

### `AuthContext` (`contexts/AuthContext.tsx`)

```typescript
interface AuthContextValue {
  user: ClientUser | null;
  token: string | null;
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
  isAuthenticated: boolean;
}

interface ClientUser {
  id: number;
  username: string;
  role: 'Admin' | 'AppUser';
  theme: string;
  llm_provider: string;
  gemini_api_key: string;
  claude_api_key: string;
  openai_api_key: string;
  gemini_model: string;
  claude_model: string;
  openai_model: string;
}
```

- Persists `{ user, token }` to `dih_auth` localStorage key
- `login()` calls `POST /v1/auth/login`, stores response, triggers settings hydration
- `logout()` clears localStorage and resets state

### `SettingsContext` (`contexts/SettingsContext.tsx`)

```typescript
interface AppSettings {
  theme: 'light' | 'dark';
  llmProvider: 'gemini' | 'claude' | 'openai';
  geminiApiKey: string;
  claudeApiKey: string;
  openaiApiKey: string;
  geminiModel: string;
  claudeModel: string;
  openaiModel: string;
}
```

- Synced to `dih_settings` localStorage key
- `llmService.ts` reads `dih_settings` directly from localStorage (not via React context) so it works outside the component tree
- Theme changes apply `dark` class to `<html>` element

---

## 11. Pages & Shared UI

### Pages

| Component | Purpose |
|---|---|
| `Home.tsx` | Landing page with tool cards and navigation shortcuts |
| `ApiDocs.tsx` | REST API reference documentation (inline, no external fetch) |
| `SettingsPage.tsx` | Theme, LLM provider, per-provider API key + model selection, usage stats table |
| `HelpPage.tsx` | Help and support content |
| `Login.tsx` | Username/password form; calls `useAuth().login()`; always renders in light mode; "Designed by Deloitte" footer |

### Shared UI Components

| Component | Purpose |
|---|---|
| `AiInUseIndicator.tsx` | Top-right dropdown showing active LLM provider; click to switch; shows warning icon when no key configured |
| `UserMenu.tsx` | Top-right avatar dropdown: username + role badge, links to Settings / API Docs / Help / Sign Out |
| `LLMWarning.tsx` | Amber banner when no API key for current provider; "Go to Settings" link; returns `null` if key present |
| `FileUploader.tsx` | Drag-and-drop with file type validation (used by most tools) |
| `SettingsPanel.tsx` | Settings form widget (theme, provider, keys, models) used inside `SettingsPage` |
| `ResultsTable.tsx` | Renders tabular AI output |
| `Loader.tsx` | Spinner / loading indicator |
| `ToggleSwitch.tsx` | Reusable controlled toggle |

---
