# FetchDoc — accelerator notes

## Purpose
Postman-style HTTP client for calling document-generation APIs (e.g. DocuComp `/v1/pdf-render`, CCM platforms) and viewing the returned PDF/JSON/XML. Also converts RDI print-stream text into XML for use as a request body.

## Files
- `components/FetchDoc.tsx` (~1.8k lines; props `initialUrl`, `initialBearerToken`, `initialJsonBody`, `initialMethod`).
- `server/routes/fetchDoc.ts` mounted `/v1/fetch-doc` (app.ts:41), JWT `requireAuth`.
- No DB tables, no service file. Mounted in App.tsx:598 as a hidden-div tool (state persists); sidebar label "FetchDoc" (App.tsx:278).

## Inputs
URL, method, query params, headers, auth (none|bearer|basic), body (none|json|raw|form-urlencoded|binary-file as base64). Raw body can be RDI text.

## State / data model
`useReducer` request state (url, method, activeTab params|auth|headers|body, authMode, bodyMode, tokens, bodies, content types, validationError); separate `response` state ('loading'|ok|error), `activeRespTab` pdf|body|headers|request|details, `elapsed` timer. Saved profiles in localStorage `dih_fetchdoc_profiles` (`PROFILES_STORAGE_KEY`) — may include tokens in plaintext.

## Critical path
1. `handleSend` (FetchDoc.tsx:906): validate URL via `new URL`, abort previous request, revoke old PDF object URL, start elapsed timer.
2. `fetch('/v1/fetch-doc')` with JWT and the request description JSON.
3. Server builds target URL (enabled query rows), headers (lower-cased; auth applied after), body per mode; 30 s AbortController timeout; global `fetch` to target.
4. Server reads body (cap 20 MB), flags `looksLikePdf` (magic `%PDF-`), returns JSON wrapper `{httpStatus, contentType, headers, headerList, elapsed, size, request (masked echo), finalUrl, redirected, ttfbMs, downloadMs, body, bodyEncoding: 'text'|'base64'}`.
5. Client: PDF -> object URL for viewer tab (`viewerSrc`); otherwise body/headers/request/details tabs. `handleCancel` aborts.
6. RDI: `rdiIsLikelyContent` detects; `rdiConvertToFlatXml` / `rdiConvertToSpoolXml` convert raw body (reducer, ~line 327).

## API
`POST /v1/fetch-doc` (JWT). Body `{method, url, query[{enabled,key,value}], headers[...], auth{type,token|username,password}, body{mode,value|entries|base64,contentType}}`. 200 always wraps the upstream result (even upstream 4xx/5xx). Errors: 400 bad url; 413 response >20 MB or (on Vercel) wrapped JSON >4.5 MB; 502 network (with `details.errorCode`, `hint`); 504 timeout; 500 other.

## LLM usage
None (App.tsx:84 `NO_LLM_TOOLS` does NOT list fetchDoc — LLM warning banner behaviour for it unverified).

## Outputs
In-browser PDF viewer, response body/headers copy, request echo; download behaviour unverified (look for handlers near `handleCopy`, line ~1087).

## PdfStudio link
App state `fetchDocInit {url, bearerToken, jsonBody}` set by PdfStudio's `onOpenFetchDoc`; a `useEffect` (line ~808) seeds the reducer once per distinct seed key (`initSeedRef`), forces method POST, bearer auth, JSON body mode. Re-seeding with an identical seed is deliberately ignored.

## Gotchas
- It is a **server-side proxy**: target must be reachable from the server (SSRF-capable for any authenticated user; no allow/deny list found — flag before exposing).
- Credentials are masked only in the echo (`maskSecret`), not in transit logs or localStorage profiles.
- Vercel 4.5 MB request/response limit; binary payloads are base64 (+33%) inside JSON. `binary-file` uploads also travel as base64 in the request, subject to `express.json` 50 MB and the Vercel limit.
- Content-Type auto-set only if absent; header names lower-cased.
- Redirects followed by default fetch behaviour; `redirected`/`finalUrl` reported.
- Since mounted hidden, state (incl. in-flight request) survives tab switches; don't convert to conditional rendering.

## Isolation
Self-contained: own route + component; uses only `AuthContext` token and `requireAuth`. Receives seed props from App.tsx only. Keep RDI helpers local to FetchDoc.tsx (not shared). Do not modify `types.ts`/shared services for it.
