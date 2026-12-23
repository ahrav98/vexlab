/**
 * AI provider adapters for the VEX Lab AI server.
 * API keys stay on the server and are never sent to the browser.
 */

export interface AiEnv {
  gemini?: string;
  groq?: string;
  openrouter?: string;
  exa?: string;
  geminiModel?: string;
  groqModel?: string;
  groqVisionModel?: string;
  openrouterModel?: string;
}

export function readAiEnv(...sources: Record<string, string | undefined>[]): AiEnv {
  const pick = (...names: string[]): string | undefined => {
    for (const n of names) {
      for (const source of sources) {
        const v = source[n];
        if (typeof v === 'string' && v.trim()) return v.trim();
      }
    }
    return undefined;
  };
  return {
    gemini: pick('GEMINI_API_KEY', 'GOOGLE_API_KEY'),
    groq: pick('GROQ_API_KEY'),
    openrouter: pick('OPENROUTER_API_KEY'),
    exa: pick('EXA_API_KEY'),
    geminiModel: pick('GEMINI_MODEL'),
    groqModel: pick('GROQ_MODEL'),
    groqVisionModel: pick('GROQ_VISION_MODEL'),
    openrouterModel: pick('OPENROUTER_MODEL'),
  };
}

export class AiError extends Error {
  code: string;
  status?: number;
  constructor(message: string, code = 'provider_error', status?: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

type Role = 'user' | 'assistant';
export interface Turn {
  role: Role;
  content: string;
}
export interface Source {
  title: string;
  url: string;
}
export interface LlmResult {
  text: string;
  provider: string;
  model: string;
  sources?: Source[];
}
export interface LlmRequest {
  system: string;
  messages: Turn[];
  temperature?: number;
  search?: boolean;
  json?: boolean;
  image?: { mime: string; data: string };
}

export async function fetchJson(
  url: string,
  init: RequestInit,
  timeoutMs = 45000,
): Promise<{ status: number; ok: boolean; data: any; text: string }> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { status: res.status, ok: res.ok, data, text };
}

export function providerMessage(provider: string, status: number, data: any, text: string): string {
  const raw =
    (data && (data.error?.message || data.message || (typeof data.error === 'string' ? data.error : ''))) || '';
  const detail = String(raw).slice(0, 220);
  if (status === 401 || status === 403) return `${provider} rejected the API key. Check that the key is correct and active.`;
  if (status === 429) return `${provider} says the rate limit or free daily limit is used up. Try again later, or add another provider key.`;
  if (status === 404) return `${provider} could not find a usable model. ${detail}`.trim();
  return `${provider} returned an error (${status}). ${detail || String(text).slice(0, 160)}`.trim();
}

/* ------------------------------------------------------------------ */
/* Gemini (Google AI Studio, free tier)                                */
/* ------------------------------------------------------------------ */

const geminiModelCache = new Map<string, string[]>();

async function geminiModels(key: string): Promise<string[]> {
  const cached = geminiModelCache.get(key);
  if (cached) return cached;
  const r = await fetchJson(
    `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}&pageSize=1000`,
    { method: 'GET' },
    15000,
  );
  if (!r.ok) throw new AiError(providerMessage('Google Gemini', r.status, r.data, r.text), 'provider_error', r.status);
  const models: string[] = (r.data?.models || [])
    .filter((m: any) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
    .map((m: any) => String(m.name || '').replace(/^models\//, ''))
    .filter(Boolean);
  // Best first: stable Flash models with the newest version number.
  const scored = models
    .map((name: string) => ({ name, score: scoreGemini(name) }))
    .filter((x: { score: number }) => x.score > -500)
    .sort((a: { score: number }, b: { score: number }) => b.score - a.score);
  const list = scored.map((x: { name: string }) => x.name);
  if (list.length === 0) throw new AiError('Google Gemini has no usable text model for this key.');
  geminiModelCache.set(key, list);
  return list;
}

function scoreGemini(name: string): number {
  if (!/gemini/i.test(name)) return -1000;
  if (/embedding|aqa|imagen|veo|tts|audio|live|native|robotics|computer-use|gemma/i.test(name)) return -1000;
  let s = 0;
  if (/flash/i.test(name)) s += 50;
  else if (/pro/i.test(name)) s += 8;
  else s -= 10;
  if (/lite/i.test(name)) s -= 12;
  if (/preview|experimental|exp\b/i.test(name)) s -= 25;
  const v = name.match(/gemini-(\d+)(?:\.(\d+))?/);
  if (v) s += parseInt(v[1], 10) * 2 + parseInt(v[2] || '0', 10) * 0.3;
  return s;
}

async function geminiGenerate(key: string, model: string, req: LlmRequest): Promise<LlmResult> {
  const contents = req.messages.map((m) => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }] as any[],
  }));
  if (req.image && contents.length > 0) {
    contents[contents.length - 1].parts.push({ inline_data: { mime_type: req.image.mime, data: req.image.data } });
  }
  const body: any = {
    contents,
    generationConfig: { temperature: req.temperature ?? 0.4, maxOutputTokens: 2048 },
  };
  if (req.system) body.system_instruction = { parts: [{ text: req.system }] };
  if (req.json) body.generationConfig.responseMimeType = 'application/json';
  if (req.search) body.tools = [{ google_search: {} }];

  const r = await fetchJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    req.image ? 30000 : req.search ? 20000 : 15000,
  );
  if (!r.ok) {
    // Google Search grounding is not in the free Gemini tier for new models.
    // The API reports this as a generic quota (429) error on grounded calls.
    if (req.search && r.status === 429) {
      throw new AiError(
        'Google Search grounding is not included in the free Gemini tier, or its limit is used up.',
        'provider_error',
        r.status,
      );
    }
    throw new AiError(providerMessage('Google Gemini', r.status, r.data, r.text), 'provider_error', r.status);
  }
  const candidate = r.data?.candidates?.[0];
  const parts: any[] = candidate?.content?.parts || [];
  const text = parts
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim();
  if (!text) {
    const blocked = candidate?.finishReason || r.data?.promptFeedback?.blockReason;
    throw new AiError(`Google Gemini gave an empty answer${blocked ? ` (${blocked})` : ''}. Try again or reword the request.`);
  }
  const sources: Source[] = [];
  const chunks: any[] = candidate?.groundingMetadata?.groundingChunks || [];
  for (const c of chunks) {
    const uri = c?.web?.uri;
    const title = c?.web?.title;
    if (typeof uri === 'string' && /^https?:\/\//.test(uri) && !sources.some((s) => s.url === uri)) {
      sources.push({ title: typeof title === 'string' && title ? title : uri, url: uri });
    }
  }
  return { text, provider: 'gemini', model, sources: sources.length ? sources : undefined };
}

// Models that recently failed (busy, no free quota, retired) go to the end of the list for a while.
const geminiBadUntil = new Map<string, number>();
const GEMINI_BAD_TTL = 10 * 60 * 1000;

function orderGeminiModels(models: string[]): string[] {
  const now = Date.now();
  const good = models.filter((m) => (geminiBadUntil.get(m) || 0) <= now);
  const bad = models.filter((m) => (geminiBadUntil.get(m) || 0) > now);
  // Try the best full model first, then the best lite model. Lite models answer fast on the free tier,
  // so a busy full model does not hold up the reply.
  const firstFull = good.find((m) => !/lite/i.test(m));
  const firstLite = good.find((m) => /lite/i.test(m));
  const rest = good.filter((m) => m !== firstFull && m !== firstLite);
  return [firstFull, firstLite, ...rest, ...bad].filter((m): m is string => Boolean(m)).slice(0, 10);
}

export async function geminiCall(key: string, env: AiEnv, req: LlmRequest): Promise<LlmResult> {
  const models = env.geminiModel ? [env.geminiModel] : orderGeminiModels(await geminiModels(key));
  const started = Date.now();
  const budget = req.image ? 90000 : req.search ? 40000 : 45000;
  let lastError: unknown = null;
  for (const model of models) {
    try {
      return await geminiGenerate(key, model, req);
    } catch (e) {
      lastError = e;
      const status = e instanceof AiError ? e.status : undefined;
      const err = e as { message?: string; name?: string } | null;
      const timedOut =
        /timeout|abort/i.test(String(err?.message || '')) || err?.name === 'TimeoutError' || err?.name === 'AbortError';
      // Stop on a bad key (401/403). Try the next model when this model is missing, busy, out of quota, or timed out.
      const modelProblem = timedOut || status === 400 || status === 404 || status === 429 || (status !== undefined && status >= 500);
      if (!modelProblem) throw e;
      // Google Search grounding is shared by all models, so another model will not help.
      if (req.search && status === 429) break;
      // Do not blame the model for a 400 that may come from this one request (for example a rejected image).
      if (status !== 400) geminiBadUntil.set(model, Date.now() + GEMINI_BAD_TTL);
      if (Date.now() - started > budget) break;
    }
  }
  throw lastError instanceof Error ? lastError : new AiError('Google Gemini failed.');
}

/* ------------------------------------------------------------------ */
/* Groq (OpenAI-compatible, fast free tier)                            */
/* ------------------------------------------------------------------ */

const groqModelCache = new Map<string, string[]>();

async function groqModels(key: string): Promise<string[]> {
  const cached = groqModelCache.get(key);
  if (cached) return cached;
  const r = await fetchJson('https://api.groq.com/openai/v1/models', {
    method: 'GET',
    headers: { authorization: `Bearer ${key}` },
  }, 15000);
  if (!r.ok) throw new AiError(providerMessage('Groq', r.status, r.data, r.text), 'provider_error', r.status);
  const ids: string[] = (r.data?.data || []).map((m: any) => String(m.id || '')).filter(Boolean);
  if (ids.length === 0) throw new AiError('Groq has no usable models for this key.');
  groqModelCache.set(key, ids);
  return ids;
}

function scoreGroq(id: string): number {
  if (/whisper|tts|guard|embed|playai|compound|distil/i.test(id)) return -1000;
  let s = 0;
  if (/gpt-oss-120b/.test(id)) s += 100;
  else if (/gpt-oss-20b/.test(id)) s += 70;
  else if (/gpt-oss/.test(id)) s += 60;
  else if (/kimi/.test(id)) s += 45;
  else if (/deepseek/.test(id)) s += 40;
  else if (/qwen/.test(id)) s += 35;
  else if (/glm/.test(id)) s += 32;
  else if (/llama/.test(id)) s += 20;
  else if (/mistral|mixtral|gemma/.test(id)) s += 12;
  return s;
}

/** Message list for OpenAI-compatible APIs. Adds the image to the last user message when present. */
function openAiMessages(req: LlmRequest): any[] {
  const list: any[] = [];
  if (req.system) list.push({ role: 'system', content: req.system });
  for (const m of req.messages) list.push({ role: m.role, content: m.content });
  if (req.image) {
    const last = list[list.length - 1];
    if (last && last.role === 'user') {
      last.content = [
        { type: 'text', text: typeof last.content === 'string' ? last.content : 'Look at this image.' },
        { type: 'image_url', image_url: { url: `data:${req.image.mime};base64,${req.image.data}` } },
      ];
    }
  }
  return list;
}

/** Chat completion on an OpenAI-compatible API (Groq and OpenRouter). */
async function openAiChat(
  provider: 'groq' | 'openrouter',
  url: string,
  key: string,
  model: string,
  req: LlmRequest,
  extraHeaders: Record<string, string> = {},
): Promise<LlmResult> {
  const label = provider === 'groq' ? 'Groq' : 'OpenRouter';
  const body: any = { model, messages: openAiMessages(req), temperature: req.temperature ?? 0.4, max_tokens: 2048 };
  if (req.json) body.response_format = { type: 'json_object' };
  const r = await fetchJson(
    url,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, ...extraHeaders },
      body: JSON.stringify(body),
    },
    60000,
  );
  if (!r.ok) throw new AiError(providerMessage(label, r.status, r.data, r.text), 'provider_error', r.status);
  const text = String(r.data?.choices?.[0]?.message?.content || '').trim();
  if (!text) throw new AiError(`${label} gave an empty answer. Try again.`);
  return { text, provider, model };
}

function groqCall(key: string, model: string, req: LlmRequest): Promise<LlmResult> {
  return openAiChat('groq', 'https://api.groq.com/openai/v1/chat/completions', key, model, req);
}

async function groqPickText(key: string, env: AiEnv): Promise<string> {
  if (env.groqModel) return env.groqModel;
  const ids = await groqModels(key);
  const best = [...ids].sort((a, b) => scoreGroq(b) - scoreGroq(a))[0];
  return best;
}

async function groqPickVision(key: string, env: AiEnv): Promise<string[]> {
  if (env.groqVisionModel) return [env.groqVisionModel];
  const ids = (await groqModels(key)).filter((id) => scoreGroq(id) > -500);
  const score = (id: string): number => {
    let s = 0;
    if (/vision/i.test(id)) s += 60;
    if (/[-/]vl|qwen.*vl|llama-4|maverick|scout|gemma/i.test(id)) s += 50;
    if (/qwen/.test(id)) s += 25;
    if (/gpt-oss/.test(id)) s += 10;
    return s;
  };
  return [...ids].sort((a, b) => score(b) - score(a)).slice(0, 3);
}

/** Vision on Groq: try the best vision-capable models until one accepts the image. */
async function groqVisionCall(key: string, env: AiEnv, req: LlmRequest): Promise<LlmResult> {
  const candidates = await groqPickVision(key, env);
  let last: unknown = null;
  for (const model of candidates) {
    try {
      return await groqCall(key, model, req);
    } catch (e) {
      last = e;
      const status = e instanceof AiError ? e.status : undefined;
      const msg = e instanceof Error ? e.message : String(e);
      // Try another model when this one cannot take images.
      if (!(status === 400 || status === 404) && !/image|vision|modal|support|decommission/i.test(msg)) throw e;
    }
  }
  throw last instanceof Error ? last : new AiError('Groq vision failed.');
}

/* ------------------------------------------------------------------ */
/* OpenRouter (free models, OpenAI-compatible)                         */
/* ------------------------------------------------------------------ */

let openrouterCache: { at: number; models: any[] } | null = null;

async function openrouterModels(): Promise<any[]> {
  if (openrouterCache && Date.now() - openrouterCache.at < 10 * 60 * 1000) return openrouterCache.models;
  const r = await fetchJson('https://openrouter.ai/api/v1/models', { method: 'GET' }, 15000);
  if (!r.ok) throw new AiError(providerMessage('OpenRouter', r.status, r.data, r.text), 'provider_error', r.status);
  const models: any[] = Array.isArray(r.data?.data) ? r.data.data : [];
  if (models.length === 0) throw new AiError('OpenRouter has no models listed right now.');
  openrouterCache = { at: Date.now(), models };
  return models;
}

function scoreOpenRouter(id: string): number {
  let s = 0;
  if (/gpt-oss/.test(id)) s += 80;
  else if (/glm/.test(id)) s += 60;
  else if (/deepseek/.test(id)) s += 55;
  else if (/qwen/.test(id)) s += 50;
  else if (/kimi/.test(id)) s += 45;
  else if (/intellect|flint|north|hermes/.test(id)) s += 40;
  else if (/llama/.test(id)) s += 30;
  else if (/mistral|mixtral|gemma/.test(id)) s += 20;
  return s;
}

async function openrouterPick(env: AiEnv, vision: boolean): Promise<string[]> {
  if (env.openrouterModel) return [env.openrouterModel];
  const models = (await openrouterModels()).filter((m) => typeof m?.id === 'string' && m.id.endsWith(':free'));
  const fits = (m: any): boolean => {
    const mods: string[] = Array.isArray(m?.architecture?.input_modalities) ? m.architecture.input_modalities : ['text'];
    return vision ? mods.includes('image') : mods.includes('text');
  };
  const list = models.filter(fits);
  if (list.length === 0) throw new AiError(vision ? 'OpenRouter has no free vision model right now.' : 'OpenRouter has no free text model right now.');
  return [...list].sort((a, b) => scoreOpenRouter(b.id) - scoreOpenRouter(a.id)).slice(0, 3).map((m) => m.id);
}

function openrouterCall(key: string, model: string, req: LlmRequest): Promise<LlmResult> {
  return openAiChat('openrouter', 'https://openrouter.ai/api/v1/chat/completions', key, model, req, {
    'HTTP-Referer': 'https://vexlab.local',
    'X-Title': 'VEX Lab',
  });
}

/* ------------------------------------------------------------------ */
/* Provider routing                                                    */
/* ------------------------------------------------------------------ */

export type ProviderName = 'gemini' | 'groq' | 'openrouter';

export async function callProvider(name: ProviderName, env: AiEnv, req: LlmRequest): Promise<LlmResult> {
  if (name === 'gemini' && env.gemini) return geminiCall(env.gemini, env, req);
  if (name === 'groq' && env.groq) {
    if (req.image) return groqVisionCall(env.groq, env, req);
    return groqCall(env.groq, await groqPickText(env.groq, env), req);
  }
  if (name === 'openrouter' && env.openrouter) {
    const candidates = await openrouterPick(env, Boolean(req.image));
    let last: unknown = null;
    for (const model of candidates) {
      try {
        return await openrouterCall(env.openrouter, model, req);
      } catch (e) {
        last = e;
        const status = e instanceof AiError ? e.status : undefined;
        const msg = e instanceof Error ? e.message : String(e);
        if (!(status === 400 || status === 404 || status === 429) && !/not found|no endpoints|rate|provider/i.test(msg)) throw e;
      }
    }
    throw last instanceof Error ? last : new AiError('OpenRouter failed.');
  }
  throw new AiError(`${name} is not configured.`, 'no_provider');
}

export async function askLlm(env: AiEnv, order: ProviderName[], req: LlmRequest): Promise<LlmResult> {
  const errors: string[] = [];
  for (const name of order) {
    if (!env[name]) continue;
    try {
      return await callProvider(name, env, req);
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  throw new AiError(errors[errors.length - 1] || 'No AI provider is configured.', errors.length ? 'provider_error' : 'no_provider');
}
