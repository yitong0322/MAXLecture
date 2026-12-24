import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { detectCliProviders, type CommandRunner } from '../../src/server/gateway/cliProviders';
import { LocalModelGateway } from '../../src/server/gateway/modelGateway';
import { InMemoryStorageAdapter } from '../helpers';

/** Fake `claude` installed, `codex` missing. Records every call. */
function makeRunner(answer = 'cli answer') {
  const calls: { command: string; args: string[]; input?: string }[] = [];
  const runner: CommandRunner = async (command, args, opts) => {
    calls.push({ command, args, input: opts?.input });
    if (command === 'codex') {
      const err = new Error('spawn codex ENOENT') as Error & { code: string };
      err.code = 'ENOENT';
      throw err;
    }
    if (args.includes('--version')) return { code: 0, stdout: '2.1.0 (Claude Code)\n', stderr: '' };
    if (args.includes('stream-json')) {
      // claude streams its answer in stream-json: a text delta, then the result
      const out = `${JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: answer } } })}\n${JSON.stringify({ type: 'result', is_error: false, result: answer })}\n`;
      opts?.onStdout?.(out);
      return { code: 0, stdout: out, stderr: '' };
    }
    opts?.onStdout?.(answer);
    return { code: 0, stdout: answer, stderr: '' };
  };
  return { runner, calls };
}

let dataDir: string;
beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), 'maxlec-gw-'));
});
afterEach(() => {
  // temp dirs are left for the OS to clean
});

describe('cli provider detection', () => {
  it('marks claude CLI available and codex unavailable', async () => {
    const { runner } = makeRunner();
    const found = await detectCliProviders(runner);
    expect(found.find((p) => p.id === 'claude-cli')).toMatchObject({ available: true, channel: 'local-subscription' });
    expect(found.find((p) => p.id === 'codex-cli')).toMatchObject({ available: false });
  });

  it('detectAvailableProviders reports the local subscription channel', async () => {
    const { runner } = makeRunner();
    const gw = new LocalModelGateway({ dataDir, runCommand: runner });
    const providers = await gw.detectAvailableProviders();
    expect(providers.find((p) => p.id === 'claude-cli')?.available).toBe(true);
    expect(providers.find((p) => p.id === 'codex-cli')?.available).toBe(false);
    expect(providers.map((p) => p.id)).toEqual(['claude-cli', 'codex-cli', 'antigravity-cli', 'anthropic', 'openai', 'gemini', 'deepseek']);
  });

  it('auto-routes to the claude CLI when no tier is configured, with prompt on stdin and no tools', async () => {
    const { runner, calls } = makeRunner('hello from claude');
    const gw = new LocalModelGateway({ dataDir, runCommand: runner });
    const res = await gw.generateText({ tier: 'fast', messages: [{ role: 'user', content: 'hi there' }] });
    expect(res).toMatchObject({ text: 'hello from claude', provider: 'claude-cli' });
    const call = calls.find((c) => c.args.includes('-p'))!;
    expect(call.command).toBe('claude');
    expect(call.input).toContain('hi there');
    expect(call.args).toContain('--tools');
    let streamed = '';
    for await (const d of gw.streamText({ tier: 'strong', messages: [{ role: 'user', content: 'x' }] })) streamed += d;
    expect(streamed).toBe('hello from claude');
  });
});

describe('settings storage', () => {
  it('keeps the choices in model-config.json with mode 0600, and reads them again', async () => {
    const { runner } = makeRunner();
    const gateway = new LocalModelGateway({ dataDir, runCommand: runner });
    const app = buildServer({ storage: new InMemoryStorageAdapter(), gateway, dataDir });
    const put = await app.inject({ method: 'PUT', url: '/api/models/settings', payload: { tiers: { fast: { provider: 'claude-cli', model: 'opus' } } } });
    expect(put.statusCode).toBe(200);
    expect(put.json().settings).toEqual({ tiers: { fast: { provider: 'claude-cli', model: 'opus' }, strong: null }, chat: null, providers: {} });
    expect(statSync(join(dataDir, 'model-config.json')).mode & 0o777).toBe(0o600);
    expect(await new LocalModelGateway({ dataDir, runCommand: runner }).getSettings()).toEqual(put.json().settings);
    await app.close();
  });
});

describe('fast / strong routing', () => {
  it('routes each tier to its configured model', async () => {
    const { runner, calls } = makeRunner('a');
    const gw = new LocalModelGateway({ dataDir, runCommand: runner });
    await gw.updateSettings({ tiers: { fast: { provider: 'claude-cli', model: 'sonnet' }, strong: { provider: 'claude-cli', model: 'opus' } } });
    for (const [tier, model] of [['fast', 'sonnet'], ['strong', 'opus']] as const) {
      expect(await gw.generateText({ tier, messages: [{ role: 'user', content: 'q' }] })).toEqual({ text: 'a', provider: 'claude-cli', model });
      expect(calls.at(-1)!.args).toContain(model);
    }
  });

  it('throws NO_MODEL_CONFIGURED when nothing is available', async () => {
    const runner: CommandRunner = async () => {
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    };
    const gw = new LocalModelGateway({ dataDir, runCommand: runner });
    await expect(gw.generateText({ tier: 'fast', messages: [{ role: 'user', content: 'x' }] })).rejects.toMatchObject({
      code: 'NO_MODEL_CONFIGURED',
    });
  });

  it('POST /api/models/test answers with the routed provider', async () => {
    const { runner } = makeRunner('pong');
    const gateway = new LocalModelGateway({ dataDir, runCommand: runner });
    const app = buildServer({ storage: new InMemoryStorageAdapter(), gateway, dataDir });
    const res = await app.inject({ method: 'POST', url: '/api/models/test', payload: {} });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, text: 'pong', provider: 'claude-cli', tier: 'fast' });
    await app.close();
  });
});
