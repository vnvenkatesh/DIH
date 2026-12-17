import { Router } from 'express';
import { requireAuth, AuthRequest } from '../middleware/auth.js';

const router = Router();

// Vercel Functions: request and response bodies are limited to 4.5 MB (kept slightly under, in decimal MB).
const VERCEL_BODY_LIMIT = 4_500_000;
const formatMb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(2)} MB`;

router.post('/', requireAuth as any, async (req: AuthRequest, res) => {
    try {
        const reqBody: Record<string, any> = req.body ?? {};
        const {
            method = 'GET',
            url,
            query = [],
            headers = [],
            auth = { type: 'none' },
            body = { mode: 'none' },
        } = reqBody;

        if (!url || typeof url !== 'string') {
            return res.status(400).json({ error: 'url is required' });
        }

        let targetUrl: URL;
        try {
            targetUrl = new URL(url);
        } catch {
            return res.status(400).json({ error: `Invalid URL: ${url}` });
        }

        for (const entry of (query as { enabled?: boolean; key?: string; value?: string }[])) {
            if (entry.enabled && entry.key) targetUrl.searchParams.append(entry.key, String(entry.value ?? ''));
        }

        const requestHeaders: Record<string, string> = {};
        for (const entry of (headers as { enabled?: boolean; key?: string; value?: string }[])) {
            if (entry.enabled && entry.key) requestHeaders[entry.key.toLowerCase()] = String(entry.value ?? '');
        }

        const authObj = (auth ?? { type: 'none' }) as Record<string, any>;
        if (authObj.type === 'bearer' && authObj.token) {
            requestHeaders['authorization'] = `Bearer ${authObj.token}`;
        } else if (authObj.type === 'basic' && (authObj.username || authObj.password)) {
            const credentials = Buffer.from(`${authObj.username ?? ''}:${authObj.password ?? ''}`).toString('base64');
            requestHeaders['authorization'] = `Basic ${credentials}`;
        }

        const bodyObj = (body ?? { mode: 'none' }) as Record<string, any>;
        let requestBody: string | Buffer | undefined;
        if (method !== 'GET' && method !== 'HEAD' && bodyObj.mode !== 'none') {
            if (bodyObj.mode === 'json') {
                requestBody = bodyObj.value;
                if (!requestHeaders['content-type']) requestHeaders['content-type'] = 'application/json';
            } else if (bodyObj.mode === 'raw') {
                requestBody = bodyObj.value;
                if (!requestHeaders['content-type'] && bodyObj.contentType) requestHeaders['content-type'] = bodyObj.contentType;
            } else if (bodyObj.mode === 'form-urlencoded') {
                const params = new URLSearchParams();
                for (const entry of ((bodyObj.entries as { enabled?: boolean; key?: string; value?: string }[]) ?? [])) {
                    if (entry.enabled && entry.key) params.append(entry.key, String(entry.value ?? ''));
                }
                requestBody = params.toString();
                if (!requestHeaders['content-type']) requestHeaders['content-type'] = 'application/x-www-form-urlencoded';
            } else if (bodyObj.mode === 'binary-file' && bodyObj.base64) {
                requestBody = Buffer.from(bodyObj.base64 as string, 'base64');
                if (!requestHeaders['content-type']) {
                    requestHeaders['content-type'] = (bodyObj.contentType as string) || 'application/octet-stream';
                }
            }
        }

        // Echo of what was actually sent upstream, with credentials masked, for debugging.
        const maskSecret = (v: string) => v.length <= 8 ? '••••' : `${v.slice(0, 4)}••••${v.slice(-4)}`;
        const SENSITIVE_REQ_HEADERS = new Set(['authorization', 'proxy-authorization', 'cookie', 'x-api-key']);
        const maskedRequestHeaders: Record<string, string> = {};
        for (const [k, v] of Object.entries(requestHeaders)) {
            if (SENSITIVE_REQ_HEADERS.has(k)) {
                const m = /^(Bearer|Basic)\s+(.*)$/i.exec(v);
                maskedRequestHeaders[k] = m ? `${m[1]} ${maskSecret(m[2])}` : maskSecret(v);
            } else {
                maskedRequestHeaders[k] = v;
            }
        }
        const BODY_PREVIEW_MAX = 4000;
        const bodyIsBuffer = Buffer.isBuffer(requestBody);
        const requestEcho = {
            method,
            url: targetUrl.toString(),
            headers: maskedRequestHeaders,
            bodySize: requestBody !== undefined ? (bodyIsBuffer ? (requestBody as Buffer).length : Buffer.byteLength(requestBody as string)) : 0,
            bodyPreview: requestBody !== undefined
                ? (bodyIsBuffer ? `(binary data, ${(requestBody as Buffer).length} bytes)` : (requestBody as string).slice(0, BODY_PREVIEW_MAX))
                : undefined,
            bodyTruncated: requestBody !== undefined && !bodyIsBuffer && (requestBody as string).length > BODY_PREVIEW_MAX,
        };

        const errorHint = (code?: string, message?: string): string | undefined => {
            switch (code) {
                case 'ENOTFOUND': case 'EAI_AGAIN': return 'DNS lookup failed. Check the hostname spelling and that the server can resolve it (VPN / private DNS?).';
                case 'ECONNREFUSED': return 'Connection refused. The host is reachable but nothing is listening on that port.';
                case 'ECONNRESET': return 'The connection was reset by the remote server (often a proxy/firewall, or the server crashed mid-response).';
                case 'ETIMEDOUT': case 'UND_ERR_CONNECT_TIMEOUT': return 'Timed out connecting. The host may be unreachable from this server (firewall / network allow-list).';
                case 'CERT_HAS_EXPIRED': case 'DEPTH_ZERO_SELF_SIGNED_CERT': case 'SELF_SIGNED_CERT_IN_CHAIN':
                case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE': case 'ERR_TLS_CERT_ALTNAME_INVALID':
                    return 'TLS certificate problem. The target has an expired, self-signed, untrusted or mismatched certificate.';
                case 'UND_ERR_HEADERS_TIMEOUT': case 'UND_ERR_BODY_TIMEOUT': return 'The server accepted the connection but was too slow sending headers/body.';
            }
            if (message && /invalid url|unsupported protocol/i.test(message)) return 'Only http:// and https:// URLs are supported.';
            return undefined;
        };

        const startTime = Date.now();
        const abortController = new AbortController();
        const timeoutHandle = setTimeout(() => abortController.abort(), 30_000);

        try {
            const fetchOptions: RequestInit = {
                method,
                headers: requestHeaders,
                signal: abortController.signal,
            };
            if (requestBody !== undefined) fetchOptions.body = requestBody as BodyInit;

            const upstream = await fetch(targetUrl.toString(), fetchOptions);
            const ttfbMs = Date.now() - startTime;
            const responseContentType = upstream.headers.get('content-type') ?? '';

            const responseHeaders: Record<string, string> = {};
            const headerList: [string, string][] = [];
            const skip = new Set(['transfer-encoding', 'connection', 'keep-alive', 'upgrade',
                'proxy-authenticate', 'proxy-authorization', 'te', 'trailers']);
            upstream.headers.forEach((value, key) => {
                headerList.push([key, value]);
                if (!skip.has(key.toLowerCase())) responseHeaders[key] = value;
            });
            // Headers.forEach folds multiple Set-Cookie values into one; list them individually.
            const setCookies: string[] = typeof (upstream.headers as any).getSetCookie === 'function'
                ? (upstream.headers as any).getSetCookie() : [];
            if (setCookies.length > 1) {
                for (let i = headerList.length - 1; i >= 0; i--) if (headerList[i][0].toLowerCase() === 'set-cookie') headerList.splice(i, 1);
                for (const c of setCookies) headerList.push(['set-cookie', c]);
            }

            const MAX_SIZE = 20 * 1024 * 1024;
            const buffer = await upstream.arrayBuffer();
            const elapsed = Date.now() - startTime;
            const size = buffer.byteLength;
            const declaredLength = upstream.headers.get('content-length');
            const magic = Buffer.from(buffer.slice(0, 5)).toString('latin1');
            const looksLikePdf = magic === '%PDF-';

            const upstreamInfo = {
                finalUrl: upstream.url || targetUrl.toString(),
                redirected: upstream.redirected,
                declaredContentLength: declaredLength !== null && declaredLength !== '' ? Number(declaredLength) : null,
                looksLikePdf,
                ttfbMs,
                downloadMs: elapsed - ttfbMs,
                contentEncoding: upstream.headers.get('content-encoding') ?? '',
            };

            if (size > MAX_SIZE) {
                return res.status(413).json({
                    error: `Response too large (${formatMb(size)}). The maximum this proxy accepts is 20 MB${process.env.VERCEL ? ' (and Vercel itself limits responses to 4.5 MB)' : ''}.`,
                    details: {
                        stage: 'response-too-large',
                        elapsed, request: requestEcho,
                        upstreamStatus: upstream.status, upstreamStatusText: upstream.statusText,
                        headerList, ...upstreamInfo,
                    },
                });
            }

            const isText =
                responseContentType.includes('text/') ||
                responseContentType.includes('application/json') ||
                responseContentType.includes('application/xml') ||
                responseContentType.includes('application/xhtml') ||
                responseContentType.includes('application/javascript') ||
                responseContentType.includes('application/ld+json') ||
                responseContentType.includes('application/atom+xml') ||
                responseContentType.includes('+xml');

            const responsePayload = {
                httpStatus: upstream.status,
                httpStatusText: upstream.statusText,
                contentType: responseContentType,
                headers: responseHeaders,
                headerList,
                elapsed,
                size,
                request: requestEcho,
                ...upstreamInfo,
            };

            const finalPayload = isText
                ? { ...responsePayload, body: new TextDecoder().decode(buffer), bodyEncoding: 'text' }
                : { ...responsePayload, body: Buffer.from(buffer).toString('base64'), bodyEncoding: 'base64' };
            const json = JSON.stringify(finalPayload);

            // Vercel Functions cap response bodies at 4.5 MB. Our payload is the response wrapped in JSON
            // (binary is base64, +33%), so check the real serialized size and fail with a clear message
            // instead of letting the platform return an opaque error.
            if (process.env.VERCEL) {
                const payloadBytes = Buffer.byteLength(json);
                if (payloadBytes > VERCEL_BODY_LIMIT) {
                    return res.status(413).json({
                        error: `Response is too large for Vercel. The upstream returned ${formatMb(size)} (${formatMb(payloadBytes)} once wrapped as JSON${isText ? '' : ' / base64'}), but Vercel Functions can return at most 4.5 MB. Run the app locally (limit 20 MB) or fetch a smaller document.`,
                        details: {
                            stage: 'vercel-response-limit',
                            elapsed, request: requestEcho,
                            upstreamStatus: upstream.status, upstreamStatusText: upstream.statusText,
                            headerList, ...upstreamInfo,
                            hint: 'The upstream call succeeded; only returning it to the browser exceeds the Vercel limit. Its status and headers are shown above.',
                        },
                    });
                }
            }
            return res.type('application/json').send(json);
        } catch (fetchError: any) {
            const elapsed = Date.now() - startTime;
            if (fetchError.name === 'AbortError' || abortController.signal.aborted) {
                return res.status(504).json({
                    error: 'Request timed out after 30 seconds.',
                    details: {
                        stage: 'timeout', elapsed, request: requestEcho,
                        hint: 'The target did not finish responding within 30 seconds. Check that it is up and reachable from the server running this app.',
                    },
                });
            }
            // undici wraps the real reason (ENOTFOUND, ECONNREFUSED, cert errors...) in `cause`.
            const cause = fetchError.cause ?? {};
            const code: string | undefined = cause.code ?? fetchError.code;
            const causeMessage: string | undefined = cause.message ?? undefined;
            return res.status(502).json({
                error: fetchError.message ?? 'Failed to reach the target URL.',
                details: {
                    stage: 'network', elapsed, request: requestEcho,
                    errorName: fetchError.name, errorCode: code, causeMessage,
                    hint: errorHint(code, `${fetchError.message ?? ''} ${causeMessage ?? ''}`),
                },
            });
        } finally {
            clearTimeout(timeoutHandle);
        }
    } catch (outerError: any) {
        return res.status(500).json({ error: outerError.message ?? 'Internal error in fetch-doc proxy.' });
    }
});

export default router;
