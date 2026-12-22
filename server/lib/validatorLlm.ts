// PDF Validator-specific LLM helper.
//
// Resolves the signed-in user's API key (user → company → env) and model from
// Postgres, supports all four providers, and writes usage to llm_usage_logs.
// Kept separate from routes/llm.ts (shared proxy) per the accelerator isolation rule.

import pool from '../db.js';
import { logUsage } from '../utils/usageLogger.js';

export type ValidatorProvider = 'gemini' | 'claude' | 'openai' | 'grok';

export interface ValidatorLlm {
  provider: ValidatorProvider;
  model: string;
  /** Returns the model's text with markdown fences stripped. Throws if no key is configured. */
  call(prompt: string, maxTokens: number): Promise<string>;
}

const DEFAULT_MODELS: Record<ValidatorProvider, string> = {
  gemini: 'gemini-2.5-flash',
  claude: 'claude-haiku-4-5-20251001',
  openai: 'gpt-4o-mini',
  grok: 'grok-4.3',
};

const ENV_KEYS: Record<ValidatorProvider, (string | undefined)[]> = {
  gemini: [process.env.GEMINI_API_KEY, process.env.API_KEY],
  claude: [process.env.ANTHROPIC_API_KEY, process.env.CLAUDE_API_KEY],
  openai: [process.env.OPENAI_API_KEY],
  grok:   [process.env.GROK_API_KEY, process.env.XAI_API_KEY],
};

function stripFences(s: string): string {
  return s.replace(/^```[a-z]*\n?/i, '').replace(/\n?```$/i, '').trim();
}

export function normalizeProvider(p: unknown): ValidatorProvider {
  return p === 'claude' || p === 'openai' || p === 'grok' ? p : 'gemini';
}

export async function createValidatorLlm(userId: number, providerInput: unknown): Promise<ValidatorLlm> {
  const provider = normalizeProvider(providerInput);
  const keyCol = `${provider}_api_key`;
  const modelCol = `${provider}_model`;

  const { rows } = await pool.query(
    `SELECT u.${keyCol} AS user_key, u.${modelCol} AS model, u.uses_company_keys, c.${keyCol} AS company_key
     FROM users u LEFT JOIN companies c ON u.company_id = c.id WHERE u.id = $1`,
    [userId],
  );
  const r = rows[0];
  const apiKey: string =
    r?.user_key || (r?.uses_company_keys ? r?.company_key : '') || ENV_KEYS[provider].find(Boolean) || '';
  const model: string = r?.model || DEFAULT_MODELS[provider];
  const accelerator = 'PDF Validator';

  async function call(prompt: string, maxTokens: number): Promise<string> {
    if (!apiKey) throw new Error(`No ${provider} API key configured. Add one in Settings → AI Providers.`);

    if (provider === 'claude') {
      const resp = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }] }),
      });
      const data = await resp.json() as any;
      if (!resp.ok) throw new Error(data?.error?.message ?? `Claude request failed (${resp.status})`);
      logUsage(userId, 'claude', model, data.usage?.input_tokens ?? 0, data.usage?.output_tokens ?? 0, accelerator);
      return stripFences((data.content ?? []).filter((b: any) => b.type === 'text').map((b: any) => b.text).join(''));
    }

    if (provider === 'openai' || provider === 'grok') {
      const url = provider === 'openai' ? 'https://api.openai.com/v1/chat/completions' : 'https://api.x.ai/v1/chat/completions';
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }] }),
        signal: AbortSignal.timeout(280_000),
      });
      const data = await resp.json() as any;
      if (!resp.ok) throw new Error(data?.error?.message ?? `${provider} request failed (${resp.status})`);
      logUsage(userId, provider, model, data.usage?.prompt_tokens ?? 0, data.usage?.completion_tokens ?? 0, accelerator);
      return stripFences(data.choices?.[0]?.message?.content ?? '');
    }

    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0, responseMimeType: 'application/json' },
        }),
      },
    );
    const data = await resp.json() as any;
    if (!resp.ok) throw new Error(data?.error?.message ?? `Gemini request failed (${resp.status})`);
    logUsage(userId, 'gemini', model, data.usageMetadata?.promptTokenCount ?? 0, data.usageMetadata?.candidatesTokenCount ?? 0, accelerator);
    const parts = (data.candidates?.[0]?.content?.parts ?? []).filter((p: any) => !p.thought);
    return stripFences(parts.map((p: any) => p.text ?? '').join(''));
  }

  return { provider, model, call };
}
