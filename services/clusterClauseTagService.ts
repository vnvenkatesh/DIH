// Cluster-specific optional LLM refinement of clause tags ("Refine with AI").
// Calls the existing /v1/llm/* proxies directly; does not touch shared services.

import { SETTINGS_STORAGE_KEY } from '../contexts/SettingsContext';
import { CLAUSE_TAGS, ClauseTag } from './clusterParagraphService';

const BATCH_SIZE = 12;
const MAX_CHARS = 700;

function readJson(key: string): any {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
}

function buildPrompt(batch: { id: string; text: string }[]): string {
    return `You classify paragraphs from business/legal documents. For each paragraph choose ZERO OR MORE tags from this list:
- Legal: contractual/legal terms (liability, indemnity, governing law, termination, disputes, warranties)
- Proprietary: confidentiality, trade secrets, intellectual property, copyright, restrictions on copying/disclosure
- Privacy: personal data, consent, data protection, retention
- Financial: fees, payments, premiums, interest, penalties, amounts
- Regulatory: regulations, statutes, compliance, required disclosures
Use an empty list when none clearly applies. Respond with JSON only, in the form:
{"results":[{"id":"<id>","tags":["Legal"]}]}

Paragraphs:
${JSON.stringify(batch.map(b => ({ id: b.id, text: b.text.slice(0, MAX_CHARS) })))}`;
}

async function callProvider(prompt: string, token: string): Promise<string> {
    const s = readJson(SETTINGS_STORAGE_KEY) ?? {};
    const provider: string = s.llmProvider || 'gemini';
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
    const accelerator = 'Cluster';
    let url: string, body: any;

    if (provider === 'claude') {
        url = '/v1/llm/claude';
        body = { model: s.claudeModel || 'claude-haiku-4-5-20251001', max_tokens: 4096,
                 messages: [{ role: 'user', content: prompt }], accelerator };
    } else if (provider === 'openai' || provider === 'grok') {
        url = `/v1/llm/${provider}`;
        body = { model: provider === 'grok' ? (s.grokModel || 'grok-4.3') : (s.openaiModel || 'gpt-4o-mini'),
                 messages: [{ role: 'user', content: prompt }], response_format: { type: 'json_object' }, accelerator };
    } else {
        url = '/v1/llm/gemini';
        body = { model: s.geminiModel || 'gemini-2.5-flash',
                 contents: [{ role: 'user', parts: [{ text: prompt }] }],
                 generationConfig: { responseMimeType: 'application/json', temperature: 0 }, accelerator };
    }

    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || data?.error || `LLM request failed (${res.status})`);

    if (provider === 'claude') return (data.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
    if (provider === 'openai' || provider === 'grok') return data.choices?.[0]?.message?.content ?? '';
    return (data.candidates?.[0]?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? '').join('');
}

function parseResults(raw: string): { id: string; tags: ClauseTag[] }[] {
    const cleaned = raw.replace(/```json|```/g, '').trim();
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    const obj = JSON.parse(start >= 0 ? cleaned.slice(start, end + 1) : cleaned);
    const arr = Array.isArray(obj) ? obj : obj.results;
    if (!Array.isArray(arr)) throw new Error('Unexpected AI response');
    return arr.map((r: any) => ({
        id: String(r.id),
        tags: (Array.isArray(r.tags) ? r.tags : []).filter((t: any): t is ClauseTag => CLAUSE_TAGS.includes(t)),
    }));
}

/** Returns id -> tags for every clause the model classified. */
export async function refineClauseTagsWithAI(
    clauses: { id: string; text: string }[],
    onProgress?: (done: number, total: number) => void,
): Promise<Record<string, ClauseTag[]>> {
    const token = readJson('dih_auth')?.token;
    if (!token) throw new Error('Not signed in');
    const out: Record<string, ClauseTag[]> = {};
    for (let i = 0; i < clauses.length; i += BATCH_SIZE) {
        const batch = clauses.slice(i, i + BATCH_SIZE);
        const parsed = parseResults(await callProvider(buildPrompt(batch), token));
        for (const r of parsed) out[r.id] = r.tags;
        onProgress?.(Math.min(i + BATCH_SIZE, clauses.length), clauses.length);
    }
    return out;
}
