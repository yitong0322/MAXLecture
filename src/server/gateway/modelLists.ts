// The model choices the settings dialog offers for each account, so nobody has to type a model name.
// Claude Code takes aliases that always mean the newest model of a family. Codex caches the models the signed-in
// account may use. (Antigravity is asked: listAntigravityModels in ./cliProviders.) A service with an API key is asked
// with that key.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ApiKeyProviderId, ModelOption } from '../../shared/types';
import { DEFAULT_BASE_URLS, type FetchLike } from './httpProviders';

export const CLAUDE_CLI_MODELS: ModelOption[] = [
  { id: 'fable', label: 'Fable' },
  { id: 'opus', label: 'Opus' },
  { id: 'sonnet', label: 'Sonnet' },
  { id: 'haiku', label: 'Haiku' },
];

interface CodexCachedModel {
  slug?: string;
  display_name?: string;
  visibility?: string;
  priority?: number;
}

/** Models listed in `<codexHome>/models_cache.json`, in Codex's own order; [] when there is no readable list. */
export function readCodexModels(codexHome: string): ModelOption[] {
  try {
    const raw = JSON.parse(readFileSync(join(codexHome, 'models_cache.json'), 'utf8')) as { models?: CodexCachedModel[] };
    return (raw.models ?? [])
      .filter((m) => m.slug && m.visibility === 'list')
      .sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0))
      .map((m) => ({ id: m.slug!, label: m.display_name || m.slug! }));
  } catch {
    return [];
  }
}

export interface FetchModelsOptions {
  apiKey?: string;
  baseUrl?: string;
  fetch: FetchLike;
  timeoutMs?: number;
}

const trimSlash = (u: string) => u.replace(/\/+$/, '');
/** Model ids that are not for chatting in text, or are dated copies of another id. */
const NOT_CHAT = /(embed|audio|realtime|tts|transcri|whisper|image|dall-e|vision|search|moderation|guard|instruct|-exp|preview|-\d{4}-\d{2}-\d{2}$|-\d{4}$)/i;
const LIST_MAX = 12;

async function getJson(url: string, headers: Record<string, string>, opts: FetchModelsOptions): Promise<any> {
  const res = await opts.fetch(url, { headers, signal: AbortSignal.timeout(opts.timeoutMs ?? 4000) });
  if (!res.ok) throw new Error(`model list HTTP ${res.status}`);
  return res.json();
}

/** Ask one provider which models it offers. Throws when the provider cannot be reached or refuses. */
export async function fetchProviderModels(provider: ApiKeyProviderId, opts: FetchModelsOptions): Promise<ModelOption[]> {
  const bearer: Record<string, string> = opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {};
  switch (provider) {
    case 'openai':
    case 'deepseek': {
      const body = await getJson(`${trimSlash(opts.baseUrl ?? DEFAULT_BASE_URLS[provider])}/models`, bearer, opts);
      const data = (body.data ?? []) as { id: string; created?: number }[];
      return data
        .filter((m) => typeof m.id === 'string' && (provider === 'deepseek' || /^(gpt-|o\d|chatgpt-)/.test(m.id)) && !NOT_CHAT.test(m.id))
        .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
        .slice(0, LIST_MAX)
        .map((m) => ({ id: m.id, label: m.id }));
    }
    case 'anthropic': {
      const headers = { 'anthropic-version': '2023-06-01', ...(opts.apiKey ? { 'x-api-key': opts.apiKey } : {}) };
      const body = await getJson(`${trimSlash(opts.baseUrl ?? DEFAULT_BASE_URLS.anthropic)}/models`, headers, opts);
      return ((body.data ?? []) as { id: string; display_name?: string }[])
        .filter((m) => typeof m.id === 'string')
        .slice(0, LIST_MAX)
        .map((m) => ({ id: m.id, label: m.display_name || m.id }));
    }
    case 'gemini': {
      const headers: Record<string, string> = opts.apiKey ? { 'x-goog-api-key': opts.apiKey } : {};
      const body = await getJson(`${trimSlash(opts.baseUrl ?? DEFAULT_BASE_URLS.gemini)}/models?pageSize=200`, headers, opts);
      return ((body.models ?? []) as { name: string; displayName?: string; supportedGenerationMethods?: string[] }[])
        .map((m) => ({ ...m, id: String(m.name ?? '').replace(/^models\//, '') }))
        .filter((m) => m.id.startsWith('gemini') && m.supportedGenerationMethods?.includes('generateContent') && !NOT_CHAT.test(m.id))
        .slice(0, LIST_MAX)
        .map((m) => ({ id: m.id, label: m.displayName || m.id }));
    }
  }
}
