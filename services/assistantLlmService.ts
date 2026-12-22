// Floating assistant — chat call to the user's selected provider through the existing /v1/llm/* proxies.
// Assistant-specific (kept out of shared llmService per the accelerator isolation rule).

import { SETTINGS_STORAGE_KEY } from '../contexts/SettingsContext';

export interface ChatTurn { role: 'user' | 'assistant'; content: string }

export type AssistantAction =
    | { type: 'navigate'; tool: string }
    | { type: 'load_files'; tool: string }
    | { type: 'open_flow'; flowId: string; loadFiles?: boolean }
    | { type: 'set_setting'; setting: 'theme' | 'llmProvider'; value: string }
    | { type: 'report_bug'; summary: string };

export interface AssistantReply { reply: string; actions: AssistantAction[] }

function readJson(key: string): any { try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; } }

async function call(system: string, turns: ChatTurn[], token: string): Promise<string> {
    const s = readJson(SETTINGS_STORAGE_KEY) ?? {};
    const provider: string = s.llmProvider || 'gemini';
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
    const accelerator = 'Assistant';
    let url: string, body: any;

    if (provider === 'claude') {
        url = '/v1/llm/claude';
        body = { model: s.claudeModel || 'claude-haiku-4-5-20251001', max_tokens: 1500, system, messages: turns.map(t => ({ role: t.role, content: t.content })), accelerator };
    } else if (provider === 'openai' || provider === 'grok') {
        url = `/v1/llm/${provider}`;
        body = { model: provider === 'grok' ? (s.grokModel || 'grok-4.3') : (s.openaiModel || 'gpt-4o-mini'),
                 messages: [{ role: 'system', content: system }, ...turns.map(t => ({ role: t.role, content: t.content }))],
                 response_format: { type: 'json_object' }, accelerator };
    } else {
        // The Gemini proxy forwards only contents + generationConfig, so the instructions go in the first turn.
        url = '/v1/llm/gemini';
        body = { model: s.geminiModel || 'gemini-2.5-flash',
                 contents: [{ role: 'user', parts: [{ text: system }] }, { role: 'model', parts: [{ text: '{"reply":"Understood.","actions":[]}' }] },
                            ...turns.map(t => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.content }] }))],
                 generationConfig: { responseMimeType: 'application/json', temperature: 0.3 }, accelerator };
    }
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || data?.error || `AI request failed (${res.status})`);
    if (provider === 'claude') return (data.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
    if (provider === 'openai' || provider === 'grok') return data.choices?.[0]?.message?.content ?? '';
    return (data.candidates?.[0]?.content?.parts ?? []).filter((p: any) => !p.thought).map((p: any) => p.text ?? '').join('');
}

function parse(raw: string): AssistantReply {
    const cleaned = raw.replace(/```json|```/g, '').trim();
    const a = cleaned.indexOf('{'), b = cleaned.lastIndexOf('}');
    try {
        const obj = JSON.parse(a >= 0 ? cleaned.slice(a, b + 1) : cleaned);
        return { reply: String(obj.reply ?? '').trim() || '…', actions: Array.isArray(obj.actions) ? obj.actions : [] };
    } catch {
        return { reply: cleaned || 'Sorry, I could not produce an answer.', actions: [] };   // model ignored the JSON format
    }
}

export async function askAssistant(system: string, turns: ChatTurn[]): Promise<AssistantReply> {
    const token = readJson('dih_auth')?.token;
    if (!token) throw new Error('Not signed in');
    return parse(await call(system, turns.slice(-14), token));
}
