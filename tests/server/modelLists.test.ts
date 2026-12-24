// Model choices offered in the settings dialog: what each account can run, so nobody has to type a model name.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import type { CommandRunner } from '../../src/server/gateway/cliProviders';
import { CLAUDE_CLI_MODELS, fetchProviderModels, readCodexModels } from '../../src/server/gateway/modelLists';
import type { FetchLike } from '../../src/server/gateway/httpProviders';
import { LocalModelGateway } from '../../src/server/gateway/modelGateway';
import { InMemoryStorageAdapter } from '../helpers';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** A Codex home whose models_cache.json lists what the signed-in account may use. */
function codexHome(models: unknown[]) {
  const dir = mkdtempSync(join(tmpdir(), 'maxlec-codex-'));
  writeFileSync(join(dir, 'models_cache.json'), JSON.stringify({ fetched_at: 'x', etag: 'y', models }));
  return dir;
}

const CODEX_MODELS = [
  { slug: 'gpt-reserve', display_name: 'GPT-Reserve', visibility: 'hide', priority: 1 },
  { slug: 'gpt-6-sol', display_name: 'GPT-6-Sol', visibility: 'list', priority: 5 },
  { slug: 'gpt-6.1-terra', display_name: 'GPT-6.1 Terra', visibility: 'list', priority: 2 },
  { slug: 'codex-auto-review', display_name: 'Codex Auto Review', visibility: 'hide', priority: 10 },
];

/** Both CLIs installed. */
const bothClis: CommandRunner = async (_command, args) =>
  args.includes('--version') ? { code: 0, stdout: '1.0.0\n', stderr: '' } : { code: 0, stdout: 'ok', stderr: '' };

describe('Claude Code choices', () => {
  it('are the CLI aliases for the newest Fable, Opus, Sonnet and Haiku', () => {
    expect(CLAUDE_CLI_MODELS).toEqual([
      { id: 'fable', label: 'Fable' },
      { id: 'opus', label: 'Opus' },
      { id: 'sonnet', label: 'Sonnet' },
      { id: 'haiku', label: 'Haiku' },
    ]);
  });
});

describe('Codex choices', () => {
  it('are the models Codex lists for this account, in its own order, without hidden ones', () => {
    expect(readCodexModels(codexHome(CODEX_MODELS))).toEqual([
      { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
      { id: 'gpt-6-sol', label: 'GPT-6-Sol' },
    ]);
  });

  it('are empty when Codex has not cached a list', () => {
    expect(readCodexModels(mkdtempSync(join(tmpdir(), 'maxlec-codex-')))).toEqual([]);
    const broken = mkdtempSync(join(tmpdir(), 'maxlec-codex-'));
    writeFileSync(join(broken, 'models_cache.json'), '{not json');
    expect(readCodexModels(broken)).toEqual([]);
  });
});

describe('the settings dialog status', () => {
  it('lists choices and the default for each usable account, and none for one that is not there', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'maxlec-gw-'));
    const run: CommandRunner = async (command, args) => {
      if (/antigravity|agy/.test(command)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return bothClis(command, args);
    };
    const gateway = new LocalModelGateway({ dataDir, runCommand: run, codexHome: codexHome(CODEX_MODELS), antigravityRuntimesDir: join(dataDir, 'none') });
    const app = buildServer({ storage: new InMemoryStorageAdapter(), gateway, dataDir });
    const res = await app.inject({ method: 'GET', url: '/api/models/status' });
    expect(res.statusCode).toBe(200);
    const byId = Object.fromEntries(res.json().providers.map((p: any) => [p.id, p]));

    expect(byId['claude-cli']).toMatchObject({ label: 'Claude Code', models: CLAUDE_CLI_MODELS, defaultModels: { fast: 'haiku', strong: 'sonnet' } });
    expect(byId['codex-cli']).toMatchObject({
      label: 'Codex',
      models: [{ id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' }, { id: 'gpt-6-sol', label: 'GPT-6-Sol' }],
      // with no model named, codex runs the first model of its own list
      defaultModels: { fast: 'gpt-6.1-terra', strong: 'gpt-6.1-terra' },
    });
    expect(byId['antigravity-cli']).toMatchObject({ available: false });
    expect(byId['antigravity-cli'].models).toBeUndefined();
    await app.close();
  });

  it('lists the accounts in the order automatic routing tries them', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'maxlec-gw-'));
    const gateway = new LocalModelGateway({ dataDir, runCommand: bothClis, codexHome: codexHome([]) });
    const ids = (await gateway.describeProviders()).map((p) => p.id);
    expect(ids).toEqual(['claude-cli', 'codex-cli', 'antigravity-cli', 'anthropic', 'openai', 'gemini', 'deepseek']);
  });

  it('offers one "default" choice for Codex when it has no list yet', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'maxlec-gw-'));
    const emptyHome = mkdtempSync(join(tmpdir(), 'maxlec-codex-'));
    mkdirSync(join(emptyHome, 'sessions'));
    const gateway = new LocalModelGateway({ dataDir, runCommand: bothClis, codexHome: emptyHome });
    const codex = (await gateway.describeProviders()).find((p) => p.id === 'codex-cli');
    expect(codex).toMatchObject({ models: [{ id: '', label: '默认型号' }], defaultModels: { fast: '', strong: '' } });
  });
});

describe('choices asked from the provider', () => {
  it('OpenAI: chat models only, newest first, asked with the key', async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const fetchFn: FetchLike = async (url, init) => {
      calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
      return json({
        data: [
          { id: 'gpt-6-sol', created: 300 },
          { id: 'text-embedding-3-large', created: 900 },
          { id: 'gpt-6-sol-audio-preview', created: 800 },
          { id: 'dall-e-3', created: 700 },
          { id: 'gpt-6.2-astra', created: 500 },
          { id: 'gpt-6-sol-2026-08-01', created: 400 },
          { id: 'gpt-6-tts', created: 600 },
        ],
      });
    };
    const models = await fetchProviderModels('openai', { apiKey: 'sk-secret', fetch: fetchFn });
    expect(models).toEqual([
      { id: 'gpt-6.2-astra', label: 'gpt-6.2-astra' },
      { id: 'gpt-6-sol', label: 'gpt-6-sol' },
    ]);
    expect(calls[0].url).toBe('https://api.openai.com/v1/models');
    expect(calls[0].headers.authorization).toBe('Bearer sk-secret');
  });

  it('Anthropic: the names Anthropic gives, asked with x-api-key', async () => {
    let headers: Record<string, string> = {};
    const fetchFn: FetchLike = async (url, init) => {
      expect(url).toBe('https://api.anthropic.com/v1/models');
      headers = (init?.headers ?? {}) as Record<string, string>;
      return json({ data: [{ id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5' }, { id: 'claude-haiku-5-5', display_name: 'Claude Haiku 5.5' }] });
    };
    expect(await fetchProviderModels('anthropic', { apiKey: 'ak', fetch: fetchFn })).toEqual([
      { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
      { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
    ]);
    expect(headers['x-api-key']).toBe('ak');
    expect(headers['anthropic-version']).toBeTruthy();
  });

  it('Gemini: models that can chat, key in a header and never in the address', async () => {
    let seenUrl = '';
    let headers: Record<string, string> = {};
    const fetchFn: FetchLike = async (url, init) => {
      seenUrl = url;
      headers = (init?.headers ?? {}) as Record<string, string>;
      return json({
        models: [
          { name: 'models/gemini-4-carbon', displayName: 'Gemini 4 Carbon', supportedGenerationMethods: ['generateContent', 'countTokens'] },
          { name: 'models/text-embedding-005', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] },
          { name: 'models/gemini-3.8-flash', displayName: 'Gemini 3.8 Flash', supportedGenerationMethods: ['generateContent'] },
          { name: 'models/gemini-3.8-flash-image', displayName: 'Gemini 3.8 Flash Image', supportedGenerationMethods: ['generateContent'] },
        ],
      });
    };
    expect(await fetchProviderModels('gemini', { apiKey: 'g-key', fetch: fetchFn })).toEqual([
      { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon' },
      { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash' },
    ]);
    expect(seenUrl.startsWith('https://generativelanguage.googleapis.com/v1beta/models')).toBe(true);
    expect(seenUrl).not.toContain('g-key');
    expect(headers['x-goog-api-key']).toBe('g-key');
  });

  it('DeepSeek: what its /models answers', async () => {
    const fetchFn: FetchLike = async (url) => {
      expect(url).toBe('https://api.deepseek.com/v1/models');
      return json({ data: [{ id: 'deepseek-chat' }, { id: 'deepseek-reasoner' }] });
    };
    expect(await fetchProviderModels('deepseek', { apiKey: 'd', fetch: fetchFn })).toEqual([
      { id: 'deepseek-chat', label: 'deepseek-chat' },
      { id: 'deepseek-reasoner', label: 'deepseek-reasoner' },
    ]);
  });
});
