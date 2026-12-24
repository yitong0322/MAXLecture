// Which account answers: the apps on this computer the user is signed in to first, else a saved API key; and what
// happens to choices of accounts that are gone (OpenRouter, Ollama).
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { detectCliProviders, type CommandRunner } from '../../src/server/gateway/cliProviders';
import type { FetchLike } from '../../src/server/gateway/httpProviders';
import { LocalModelGateway } from '../../src/server/gateway/modelGateway';
import { InMemoryStorageAdapter } from '../helpers';

type Cli = 'missing' | 'signed-out' | 'signed-in' | 'slow';
const CLAUDE_OUT = JSON.stringify({ loggedIn: false, authMethod: 'none', apiProvider: 'firstParty' }, null, 2);
const CLAUDE_IN = JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', email: 'someone@example.com' }, null, 2);

/** The two CLIs as they answer when they are missing, signed out or signed in (Claude Code 2.1.357, Codex 0.179.0). */
function clis(state: { claude: Cli; codex: Cli }) {
  const calls: { command: string; args: string[] }[] = [];
  const run: CommandRunner = async (command, args, opts) => {
    calls.push({ command, args });
    const now = command === 'claude' ? state.claude : command === 'codex' ? state.codex : 'missing';
    if (now === 'missing') throw Object.assign(new Error(`spawn ${command} ENOENT`), { code: 'ENOENT' });
    if (args[0] === '--version') {
      if (now === 'slow') throw new Error(`${command} timed out after 8000 ms`);
      return { code: 0, stdout: '1.2.3\n', stderr: '' };
    }
    if (args.join(' ') === 'auth status') {
      return now === 'signed-out' ? { code: 1, stdout: CLAUDE_OUT, stderr: '' } : { code: 0, stdout: CLAUDE_IN, stderr: '' };
    }
    if (args.join(' ') === 'login status') {
      return now === 'signed-out' ? { code: 1, stdout: '', stderr: 'Not logged in\n' } : { code: 0, stdout: '', stderr: 'Logged in using ChatGPT\n' };
    }
    const out = `from ${command}`;
    opts?.onStdout?.(out);
    return { code: 0, stdout: out, stderr: '' };
  };
  return { run, calls, state };
}

/** The four services, as they answer; every call is kept. */
function services() {
  const calls: { url: string; body: any; headers: Record<string, string> }[] = [];
  const fetch: FetchLike = async (url, init) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, body, headers: (init?.headers ?? {}) as Record<string, string> });
    if (url.endsWith('/models') || url.includes('/models?')) return new Response('{}', { status: 500 }); // no list: the built-in models
    if (url.includes('anthropic.com')) return new Response(JSON.stringify({ content: [{ type: 'text', text: 'from anthropic' }] }));
    if (url.includes('generativelanguage')) return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'from gemini' }] } }] }));
    return new Response(JSON.stringify({ choices: [{ message: { content: `from ${new URL(url).host}` } }] }));
  };
  return { fetch, calls };
}

const ask = { tier: 'strong' as const, messages: [{ role: 'user' as const, content: 'q' }] };
let dataDir: string;
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'maxlec-fallback-'));
});
const make = (c: ReturnType<typeof clis>, s = services()) =>
  new LocalModelGateway({ dataDir, runCommand: c.run, fetch: s.fetch, antigravityRuntimesDir: join(dataDir, 'none'), detectCacheMs: 0 });

describe('finding out who is signed in', () => {
  it('tells not installed, not signed in and signed in apart, by the CLIs\' own status commands', async () => {
    const [claude, codex] = await detectCliProviders(clis({ claude: 'signed-out', codex: 'missing' }).run);
    expect(claude).toMatchObject({ available: false, configured: false, signedIn: false });
    expect(codex).toMatchObject({ available: false, configured: false });
    expect(codex.signedIn).toBeUndefined();

    const [claudeIn, codexOut] = await detectCliProviders(clis({ claude: 'signed-in', codex: 'signed-out' }).run);
    expect(claudeIn).toMatchObject({ available: true, signedIn: true });
    expect(codexOut).toMatchObject({ available: false, signedIn: false });
  });

  it('passes nothing on of what the status says about the account', async () => {
    expect(JSON.stringify(await detectCliProviders(clis({ claude: 'signed-in', codex: 'signed-in' }).run))).not.toContain('example.com');
  });

  it('a CLI that does not know the status command, or is slow to answer, is left to a real call', async () => {
    const old: CommandRunner = async (_c, args) => (args[0] === '--version' ? { code: 0, stdout: '1.0', stderr: '' } : { code: 1, stdout: '', stderr: "error: unknown command 'auth'" });
    for (const p of await detectCliProviders(old)) {
      expect(p.available).toBe(true);
      expect(p.signedIn).toBeUndefined();
    }
    // a busy computer must not turn into calls that cost money on an API key
    const [claude] = await detectCliProviders(clis({ claude: 'slow', codex: 'missing' }).run);
    expect(claude.available).toBe(true);
  });

  it('Claude Code set up with another cloud is not taken as signed out', async () => {
    const bedrock: CommandRunner = async (_c, args) =>
      args[0] === '--version' ? { code: 0, stdout: '2', stderr: '' } : { code: 1, stdout: JSON.stringify({ loggedIn: false, apiProvider: 'bedrock' }), stderr: '' };
    expect((await detectCliProviders(bedrock))[0].available).toBe(true);
  });
});

describe('which account answers', () => {
  const key = { providers: { openai: { apiKey: 'sk-test-1234abcd' } } };

  it('Claude Code first, then Codex, also when a key is saved', async () => {
    const c = clis({ claude: 'signed-in', codex: 'signed-in' });
    const gw = make(c);
    await gw.updateSettings(key);
    expect(await gw.generateText(ask)).toMatchObject({ provider: 'claude-cli', text: 'from claude' });
    c.state.claude = 'signed-out';
    expect(await gw.generateText(ask)).toMatchObject({ provider: 'codex-cli' });
  });

  it.each<[Cli, Cli]>([['missing', 'missing'], ['signed-out', 'missing'], ['missing', 'signed-out'], ['signed-out', 'signed-out']])(
    'the saved key with Claude Code %s and Codex %s',
    async (claude, codex) => {
      const s = services();
      const gw = make(clis({ claude, codex }), s);
      await gw.updateSettings(key);
      expect(await gw.generateText(ask)).toMatchObject({ provider: 'openai', text: 'from api.openai.com' });
      expect(s.calls.at(-1)!.headers.authorization).toBe('Bearer sk-test-1234abcd');
      expect(await gw.chatRoute()).toMatchObject({ provider: 'openai' });
    },
  );

  it('a chosen account that cannot be used now is stood in for, and used again when it can', async () => {
    const c = clis({ claude: 'signed-out', codex: 'missing' });
    const gw = make(c);
    await gw.updateSettings({ ...key, tiers: { strong: { provider: 'claude-cli', model: 'opus' } } });
    expect(await gw.generateText(ask)).toMatchObject({ provider: 'openai' });
    expect((await gw.getSettings()).tiers.strong).toEqual({ provider: 'claude-cli', model: 'opus' });
    c.state.claude = 'signed-in';
    expect(await gw.generateText(ask)).toMatchObject({ provider: 'claude-cli', model: 'opus' });
  });

  it('a key chosen on purpose is used although Claude Code is there', async () => {
    const gw = make(clis({ claude: 'signed-in', codex: 'missing' }));
    await gw.updateSettings({ ...key, tiers: { strong: { provider: 'openai', model: 'm' } } });
    expect(await gw.generateText(ask)).toMatchObject({ provider: 'openai', model: 'm' });
    await gw.updateSettings({ providers: { openai: null } }); // its key taken away: the default again
    expect(await gw.generateText(ask)).toMatchObject({ provider: 'claude-cli' });
  });

  it('nothing to use: says so', async () => {
    await expect(make(clis({ claude: 'signed-out', codex: 'missing' })).generateText(ask)).rejects.toMatchObject({ code: 'NO_MODEL_CONFIGURED' });
  });

  it.each([
    ['anthropic', 'https://api.anthropic.com/v1/messages', 'x-api-key', 'k-1234'],
    ['openai', 'https://api.openai.com/v1/chat/completions', 'authorization', 'Bearer k-1234'],
    ['gemini', 'https://generativelanguage.googleapis.com/', 'x-goog-api-key', 'k-1234'],
    ['deepseek', 'https://api.deepseek.com/v1/chat/completions', 'authorization', 'Bearer k-1234'],
  ] as const)('%s is called at its own address with its key', async (id, url, header, value) => {
    const s = services();
    const gw = make(clis({ claude: 'missing', codex: 'missing' }), s);
    await gw.updateSettings({ providers: { [id]: { apiKey: ' k-1234 ' } } });
    expect((await gw.generateText(ask)).provider).toBe(id);
    expect(s.calls.at(-1)!.url.startsWith(url)).toBe(true);
    expect(s.calls.at(-1)!.headers[header]).toBe(value);
  });
});

describe('the settings on disk and on the wire', () => {
  it('a key is kept in a file only the user can read, and only its last 4 characters leave the server', async () => {
    const gateway = make(clis({ claude: 'missing', codex: 'missing' }));
    const app = buildServer({ storage: new InMemoryStorageAdapter(), gateway, dataDir });
    const file = join(dataDir, 'model-config.json');
    const saved = () => JSON.parse(readFileSync(file, 'utf8')).providers.openai;
    const put = (payload: object) => app.inject({ method: 'PUT', url: '/api/models/settings', payload });

    const first = await put({ providers: { openai: { apiKey: 'sk-test-1234abcd' } } });
    expect(first.json().settings.providers).toEqual({ openai: { apiKey: '****abcd' } });
    const status = await app.inject({ method: 'GET', url: '/api/models/status' });
    expect(first.body + status.body).not.toContain('sk-test');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    await put({ providers: { openai: { apiKey: '****abcd' } } }); // the shortened one sent back changes nothing
    expect(saved().apiKey).toBe('sk-test-1234abcd');
    await put({ providers: { openai: null } });
    expect(saved()).toBeUndefined();
    await app.close();
  });

  it('OpenRouter and Ollama are gone: their choices go back to the default, everything else stays', async () => {
    const file = join(dataDir, 'model-config.json');
    const old = {
      tiers: { fast: { provider: 'openrouter', model: 'x/y' }, strong: { provider: 'codex-cli', model: 'gpt-x' } },
      chat: { provider: 'ollama', model: 'llama' },
      providers: { openrouter: { apiKey: 'sk-or-0000zzzz' }, ollama: { baseUrl: 'http://127.0.0.1:11434' }, deepseek: { apiKey: 'ds-0000wxyz' } },
    };
    writeFileSync(file, JSON.stringify(old));
    const gateway = make(clis({ claude: 'signed-in', codex: 'signed-in' }));
    const app = buildServer({ storage: new InMemoryStorageAdapter(), gateway, dataDir });
    const status = (await app.inject({ method: 'GET', url: '/api/models/status' })).json();
    expect(status.settings).toEqual({ tiers: { fast: null, strong: { provider: 'codex-cli', model: 'gpt-x' } }, chat: null, providers: { deepseek: { apiKey: '****wxyz' } } });
    expect(status.providers.map((p: { id: string }) => p.id)).toEqual(['claude-cli', 'codex-cli', 'antigravity-cli', 'anthropic', 'openai', 'gemini', 'deepseek']);
    expect(await gateway.generateText({ ...ask, tier: 'fast' })).toMatchObject({ provider: 'claude-cli' });

    for (const provider of ['openrouter', 'ollama']) {
      expect((await app.inject({ method: 'PUT', url: '/api/models/settings', payload: { tiers: { fast: { provider, model: '' } } } })).statusCode).toBe(400);
      expect((await app.inject({ method: 'PUT', url: '/api/models/settings', payload: { providers: { [provider]: { apiKey: 'k' } } } })).statusCode).toBe(400);
    }
    await app.close();
  });

  it('checking again looks at once, not at what was found a minute ago', async () => {
    const c = clis({ claude: 'signed-out', codex: 'missing' });
    const gateway = new LocalModelGateway({ dataDir, runCommand: c.run, fetch: services().fetch, antigravityRuntimesDir: join(dataDir, 'none') });
    const app = buildServer({ storage: new InMemoryStorageAdapter(), gateway, dataDir });
    const claude = async (url: string) => (await app.inject({ method: 'GET', url })).json().providers[0].available;
    expect(await claude('/api/models/status')).toBe(false);
    c.state.claude = 'signed-in';
    expect(await claude('/api/models/status')).toBe(false);
    expect(await claude('/api/models/status?fresh=1')).toBe(true);
    await app.close();
  });
});
