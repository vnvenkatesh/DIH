// PII Detector — optional AI scan.
//
// Sends page TEXT (never the file) to the user's selected LLM provider via the existing
// /v1/llm/* proxies and asks it to list sensitive strings the rule-based detector can't
// reliably catch (person names, free-form addresses, unlabelled dates of birth, IDs, other
// sensitive details). The component then locates every occurrence of each returned string.
// Cluster/PII-specific: kept out of shared llmService per the accelerator isolation rule.

import { SETTINGS_STORAGE_KEY } from '../contexts/SettingsContext';
import type { PiiCategoryId } from './piiDetectionService';

export interface AiTerm { text: string; category: PiiCategoryId }

const CHUNK_CHARS = 7000;
const MAX_CHUNKS = 40; // safety cap (~280k chars)

const CATEGORY_MAP: Record<string, PiiCategoryId> = {
    name: 'name', address: 'address', dob: 'dob', id: 'idDoc', other: 'other',
};

function readJson(key: string): any {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
}

export function currentProviderLabel(): string {
    const s = readJson(SETTINGS_STORAGE_KEY) ?? {};
    return s.llmProvider || 'gemini';
}

function buildPrompt(text: string): string {
    return `You are a privacy analyst. Find personally identifiable or sensitive information in the document text below.

Return ONLY JSON: {"items":[{"text":"<exact text as it appears>","category":"<name|address|dob|id|other>"}]}

Categories:
- name: full names of private individuals (policyholders, claimants, customers, employees, signatories). NOT company/brand names, NOT job titles, NOT public figures in a generic context.
- address: street/postal addresses of individuals or sites (include street, unit, city, state, ZIP when contiguous).
- dob: dates of birth (even without a label).
- id: government, licence, passport, tax, national-insurance numbers or other personal identifiers.
- other: account/policy/claim/member numbers, bank details, health or medical information, usernames, signatures lines with a person's name, or anything else sensitive about an individual.

Rules:
- "text" MUST be copied exactly from the document (same spelling, spacing and punctuation); do not paraphrase, expand or add labels like "Name:".
- One entry per distinct value; do not repeat the same text.
- Skip anything that is clearly template boilerplate, placeholders (e.g. [Name], <<Address>>) or generic words.
- If nothing is found return {"items":[]}.

DOCUMENT TEXT:
---
${text}
---`;
}

async function callProvider(prompt: string, token: string): Promise<string> {
    const s = readJson(SETTINGS_STORAGE_KEY) ?? {};
    const provider: string = s.llmProvider || 'gemini';
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
    const accelerator = 'PII Detector';
    let url: string, body: any;

    if (provider === 'claude') {
        url = '/v1/llm/claude';
        body = { model: s.claudeModel || 'claude-haiku-4-5-20251001', max_tokens: 4096, messages: [{ role: 'user', content: prompt }], accelerator };
    } else if (provider === 'openai' || provider === 'grok') {
        url = `/v1/llm/${provider}`;
        body = { model: provider === 'grok' ? (s.grokModel || 'grok-4.3') : (s.openaiModel || 'gpt-4o-mini'),
                 messages: [{ role: 'user', content: prompt }], response_format: { type: 'json_object' }, accelerator };
    } else {
        url = '/v1/llm/gemini';
        body = { model: s.geminiModel || 'gemini-2.5-flash', contents: [{ role: 'user', parts: [{ text: prompt }] }],
                 generationConfig: { responseMimeType: 'application/json', temperature: 0 }, accelerator };
    }

    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || data?.error || `AI request failed (${res.status})`);
    if (provider === 'claude') return (data.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
    if (provider === 'openai' || provider === 'grok') return data.choices?.[0]?.message?.content ?? '';
    return (data.candidates?.[0]?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? '').join('');
}

function parseItems(raw: string): AiTerm[] {
    const cleaned = raw.replace(/```json|```/g, '').trim();
    const a = cleaned.indexOf('{'), b = cleaned.lastIndexOf('}');
    const obj = JSON.parse(a >= 0 ? cleaned.slice(a, b + 1) : cleaned);
    const arr = Array.isArray(obj) ? obj : obj.items;
    if (!Array.isArray(arr)) throw new Error('Unexpected AI response');
    return arr
        .filter((r: any) => typeof r?.text === 'string' && r.text.trim().length >= 2)
        .map((r: any) => ({ text: r.text.trim(), category: CATEGORY_MAP[String(r.category).toLowerCase()] ?? 'other' }));
}

// Group page texts into chunks of ≤ CHUNK_CHARS, splitting long pages on line boundaries.
function chunkPages(pages: string[]): string[] {
    const chunks: string[] = [];
    let cur = '';
    const push = () => { if (cur.trim()) chunks.push(cur); cur = ''; };
    for (const page of pages) {
        for (const line of page.split('\n')) {
            if (cur.length + line.length + 1 > CHUNK_CHARS) push();
            cur += line + '\n';
        }
        cur += '\n';
    }
    push();
    return chunks;
}

export async function detectPiiWithAI(pages: string[], onProgress?: (done: number, total: number) => void): Promise<AiTerm[]> {
    const token = readJson('dih_auth')?.token;
    if (!token) throw new Error('Not signed in');
    const chunks = chunkPages(pages);
    if (chunks.length > MAX_CHUNKS) throw new Error(`Document is too large for an AI scan (${chunks.length} sections). Scan fewer pages.`);
    const seen = new Map<string, AiTerm>();
    for (let i = 0; i < chunks.length; i++) {
        const items = parseItems(await callProvider(buildPrompt(chunks[i]), token));
        for (const t of items) if (!seen.has(t.text.toLowerCase())) seen.set(t.text.toLowerCase(), t);
        onProgress?.(i + 1, chunks.length);
    }
    return [...seen.values()];
}
