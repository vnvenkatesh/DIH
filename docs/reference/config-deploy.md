# Config files, Vercel deployment, env vars

> Moved verbatim from the root CLAUDE.md. Parts may lag the code (e.g. Grok provider, companies/projects tables); verify against source before relying on details.

## 5. Environment Variables

Create `.env.local` in the project root. **Never commit this file.**

```bash
# ── Required ──────────────────────────────────────────────
JWT_SECRET=your_long_random_secret_string_here

# Neon Postgres (get from Neon dashboard → Connection Details)
PGHOST=ep-xxxx-pooler.region.aws.neon.tech
PGUSER=neondb_owner
PGDATABASE=neondb
PGPASSWORD=your_neon_password

# ── AI Provider Keys (at least one required) ───────────────
GEMINI_API_KEY=AIzaSy...           # Google AI Studio key
# ANTHROPIC_API_KEY=sk-ant-...     # Anthropic key (server fallback)
# OPENAI_API_KEY=sk-...            # OpenAI key (server fallback)

# ── Optional ───────────────────────────────────────────────
API_PORT=3001                      # Express port (default: 3001)
```

**How keys are used:**
- `JWT_SECRET` — signs/verifies all JWT tokens (must be consistent across restarts)
- Postgres vars — `server/db.ts` uses `pg.Pool` with these 4 vars + `ssl: { rejectUnauthorized: false }`
- AI keys — per-user keys stored in Postgres take **precedence** over env vars; env vars are fallback only
- `GEMINI_API_KEY` is also injected into the Vite client bundle via `define` as `process.env.API_KEY` and `process.env.GEMINI_API_KEY`

**For Vercel deployment**, add all of the above to Vercel → Settings → Environment Variables. The `api/index.ts` cold-start validates `PGHOST`, `PGUSER`, `PGDATABASE`, `PGPASSWORD`, `JWT_SECRET` and returns HTTP 500 with a descriptive message if any are missing.

---

## 16. Config Files

### `vite.config.ts`

```typescript
export default defineConfig({
  plugins: [react()],
  server: {
    port: 3000,
    host: '0.0.0.0',
    proxy: {
      '/v1': {
        target: 'http://localhost:3001',
        changeOrigin: true,
        timeout: 120000,          // 2 min socket timeout
        proxyTimeout: 120000,     // 2 min upstream response timeout
      },
      '/api/gemini': {
        target: 'https://generativelanguage.googleapis.com',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api\/gemini/, '/v1beta'),
      },
    },
  },
  define: {
    'process.env.API_KEY': JSON.stringify(env.GEMINI_API_KEY),
    'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY),
  },
  resolve: { alias: { '@': '.' } },
});
```

### `tsconfig.json`

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "lib": ["ES2022", "DOM", "DOM.Iterable"],
    "jsx": "react-jsx",
    "allowJs": true,
    "allowImportingTsExtensions": true,
    "moduleResolution": "bundler",
    "isolatedModules": true,
    "moduleDetection": "force",
    "noEmit": true,
    "skipLibCheck": true,
    "types": ["node"],
    "experimentalDecorators": true,
    "useDefineForClassFields": false,
    "paths": { "@/*": ["./*"] }
  }
}
```

### `vercel.json`

```json
{
  "outputDirectory": "dist",
  "rewrites": [
    { "source": "/v1/:path*", "destination": "/api/index" }
  ],
  "functions": {
    "api/index.ts": { "maxDuration": 300 }
  }
}
```

All `/v1/*` API calls are rewritten to the single serverless function `api/index.ts`. Static frontend is served from `dist/`.

### `index.html` (key features)

```html
<!-- Tailwind CSS via CDN — no PostCSS pipeline -->
<script src="https://cdn.tailwindcss.com"></script>
<script>tailwind.config = { darkMode: 'class' }</script>

<!-- Import map for browser-native ESM -->
<script type="importmap">
{
  "imports": {
    "react": "https://esm.sh/react@19.2.0",
    "react-dom/client": "https://esm.sh/react-dom@19.2.0/client",
    "pdfjs-dist": "https://esm.sh/pdfjs-dist@5.4.624",
    "diff": "https://esm.sh/diff@8.0.2",
    "@google/genai": "https://esm.sh/@google/genai"
  }
}
</script>

<script type="module" src="/index.tsx"></script>
```

### `.gitignore`

Ignores: `node_modules/`, `dist/`, `dist-sr/`, `*.local` (including `.env.local`), `.vscode/*` (except `extensions.json`), `.vercel/`

### `package.json` scripts

```json
{
  "scripts": {
    "dev":     "concurrently \"vite\" \"tsx watch server/index.ts\"",
    "dev:ui":  "vite",
    "dev:api": "tsx watch server/index.ts",
    "build":   "vite build",
    "lint":    "tsc --noEmit",
    "preview": "vite preview"
  }
}
```

---

## 17. Vercel Deployment

**Architecture:** Dual-entry deployment
- `dist/` — static frontend built by Vite
- `api/index.ts` — single serverless function handling all `/v1/*` API calls

**Deploy steps:**
1. Install Vercel CLI: `npm i -g vercel`
2. `vercel link` (link to project)
3. Set all environment variables via Vercel dashboard or `vercel env add`
4. `vercel deploy --prod` — Vite builds frontend → `dist/`; Vercel compiles `api/index.ts`
5. All `/v1/*` requests are rewritten to `api/index.ts` (maxDuration: 300s)

**Cold-start validation:** `api/index.ts` checks `PGHOST`, `PGUSER`, `PGDATABASE`, `PGPASSWORD`, `JWT_SECRET` at cold start. Missing any returns `HTTP 500` with a descriptive error message before any handler runs.

**Warm invocations:** A module-level `initialized` flag prevents `initDb()` from running on every request.

**Runtime:** Fluid Compute (default Node.js, not Edge). Full Node.js APIs available. Streaming works without `runtime = 'edge'`.

---
