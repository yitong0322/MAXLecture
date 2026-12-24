import { describe, expect, it, vi } from 'vitest';
import { buildServer } from '../../src/server/index';
import {
  extractHtmlDocument,
  generateInteractiveBundle,
  INTERACTIVE_SYSTEM_PROMPT,
} from '../../src/server/pipeline/interactiveService';
import { wrapHtmlWithErrorBridge } from '../../src/shared/sandboxBridge';
import { createBox, createWorkspace, emptySnapshot } from '../../src/shared/factories';
import { FakeModelGateway, InMemoryStorageAdapter } from '../helpers';

const DEMO = '<!DOCTYPE html><html><head><title>t</title></head><body><input type="range"><script>x()</script></body></html>';

/** Run the injected bridge script against a fake window and return what it posted. */
function runBridge(wrapped: string) {
  const m = /<script data-maxlec-bridge>([\s\S]*?)<\/script>/.exec(wrapped);
  if (!m) throw new Error('bridge script not found');
  const listeners: Record<string, (e: any) => void> = {};
  const postMessage = vi.fn();
  const fakeWindow: any = {
    parent: { postMessage },
    onerror: null,
    addEventListener: (type: string, fn: (e: any) => void) => {
      listeners[type] = fn;
    },
  };
  new Function('window', m[1])(fakeWindow);
  return { fakeWindow, listeners, postMessage };
}

describe('wrapHtmlWithErrorBridge', () => {
  it('injects the bridge first in <head> and forwards errors to the parent', () => {
    const wrapped = wrapHtmlWithErrorBridge(DEMO, 'box_1');
    expect(wrapped).toContain('window.onerror');
    expect(wrapped).toContain('unhandledrejection');
    expect(wrapped).toContain('MAXLEC_SANDBOX_ERROR');
    expect(wrapped.indexOf('data-maxlec-bridge')).toBeLessThan(wrapped.indexOf('<title>'));
    expect(wrapped).toContain('<input type="range">');

    const { fakeWindow, listeners, postMessage } = runBridge(wrapped);
    fakeWindow.onerror('Uncaught ReferenceError: x is not defined', 'about:srcdoc', 1, 1, new ReferenceError('x is not defined'));
    expect(postMessage).toHaveBeenCalledWith(
      { type: 'MAXLEC_SANDBOX_ERROR', boxId: 'box_1', message: 'ReferenceError: x is not defined' },
      '*',
    );
    listeners.unhandledrejection({ reason: new TypeError('bad') });
    expect(postMessage).toHaveBeenLastCalledWith(
      { type: 'MAXLEC_SANDBOX_ERROR', boxId: 'box_1', message: 'Unhandled promise rejection: TypeError: bad' },
      '*',
    );
  });

  it('is idempotent and cannot be broken out of by a hostile box id', () => {
    const hostile = 'x"</script><script>alert(1)</script>';
    const once = wrapHtmlWithErrorBridge(DEMO, hostile);
    const twice = wrapHtmlWithErrorBridge(once, hostile);
    expect(twice).toBe(once);
    expect(once.match(/data-maxlec-bridge/g)).toHaveLength(1);
    expect(once).not.toContain('<script>alert(1)');
    const { fakeWindow, postMessage } = runBridge(once);
    fakeWindow.onerror('boom', '', 3, 1, null);
    expect(postMessage.mock.calls[0][0].boxId).toBe(hostile);
    expect(postMessage.mock.calls[0][0].message).toBe('boom (line 3)');
  });

  it('handles fragments without <head> or <html>', () => {
    expect(wrapHtmlWithErrorBridge('<div>hi</div>', 'b').startsWith('<script data-maxlec-bridge>')).toBe(true);
    const noHead = wrapHtmlWithErrorBridge('<html lang="zh"><body></body></html>', 'b');
    expect(noHead.startsWith('<html lang="zh"><script data-maxlec-bridge>')).toBe(true);
  });
});

describe('generateInteractiveBundle', () => {
  it('uses the strong tier and extracts the HTML document from fenced output', async () => {
    const gateway = new FakeModelGateway().enqueue(`这是演示：\n\`\`\`html\n${DEMO}\n\`\`\`\n可以拖动滑块。`);
    const html = await generateInteractiveBundle(gateway, {
      topic: '拉格朗日乘子',
      contextText: 'L = f + λg',
      prompt: '做一个 λ 滑块',
    });
    expect(html).toBe(DEMO);
    const call = gateway.calls[0];
    expect(call.tier).toBe('strong');
    expect(call.system?.startsWith(INTERACTIVE_SYSTEM_PROMPT)).toBe(true);
    expect(call.messages[0].content).toContain('做一个 λ 滑块');
    expect(call.messages[0].content).toContain('L = f + λg');
  });

  it('includes previous HTML and the runtime error when revising', async () => {
    const gateway = new FakeModelGateway().enqueue(DEMO);
    await generateInteractiveBundle(gateway, {
      topic: 't',
      contextText: '',
      prompt: 'p',
      previousHtml: '<html><body>OLD_CODE</body></html>',
      runtimeError: 'ReferenceError: x is not defined',
    });
    const text = gateway.calls[0].messages.map((m) => m.content).join('\n');
    expect(text).toContain('OLD_CODE');
    expect(text).toContain('ReferenceError: x is not defined');
  });

  it('rejects output without HTML', async () => {
    const gateway = new FakeModelGateway().enqueue('抱歉，我无法完成。');
    await expect(generateInteractiveBundle(gateway, { topic: 't', contextText: '', prompt: 'p' })).rejects.toMatchObject({
      code: 'MODEL_ERROR',
    });
  });

  it('wraps a bare fragment into a full document', () => {
    const html = extractHtmlDocument('```\n<div id="a"></div><script>1</script>\n```');
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('<div id="a"></div>');
  });
});

describe('interactive routes', () => {
  function setup() {
    const ws = createWorkspace('I', 'ws_i');
    const snap = emptySnapshot(ws);
    const fold = createBox({
      type: 'fold', workspaceId: ws.id, id: 'FOLD',
      payload: { title: '对偶', status: 'ready', paragraphs: [{ sourceParagraphIndex: 0, text: 'FOLD_ORIGINAL_TEXT', pageNumber: 2 }] },
    });
    const inter = createBox({
      type: 'interactive', workspaceId: ws.id, id: 'INTER',
      payload: { title: '对偶演示', prompt: '画对偶间隙', htmlBundle: '<html><body>PREV_HTML</body></html>', status: 'ready', contextBoxId: 'FOLD' },
    });
    snap.boxes.push(fold, inter);
    return new InMemoryStorageAdapter([snap]);
  }

  it('generate returns the raw bundle; both have the words of the original behind the figure', async () => {
    const storage = setup();
    const gateway = new FakeModelGateway().respondWith(DEMO);
    const app = buildServer({ storage, gateway });

    const gen = await app.inject({
      method: 'POST',
      url: '/api/workspaces/ws_i/interactive/generate',
      payload: { boxId: 'INTER', topic: '对偶', prompt: '画图' },
    });
    expect(gen.statusCode).toBe(200);
    expect(gen.json()).toEqual({ htmlBundle: DEMO });
    expect(gateway.calls[0].messages.map((m) => m.content).join('\n')).toContain('FOLD_ORIGINAL_TEXT');

    const rev = await app.inject({
      method: 'POST',
      url: '/api/workspaces/ws_i/interactive/revise',
      payload: { boxId: 'INTER', runtimeError: 'TypeError: y is undefined' },
    });
    expect(rev.statusCode).toBe(200);
    expect(rev.json().htmlBundle).toBe(DEMO);
    const sent = gateway.calls[1].messages.map((m) => m.content).join('\n');
    expect(sent).toContain('PREV_HTML');
    expect(sent).toContain('TypeError: y is undefined');
    expect(sent).toContain('FOLD_ORIGINAL_TEXT');

    const ins = await app.inject({
      method: 'POST',
      url: '/api/workspaces/ws_i/interactive/revise',
      payload: { boxId: 'INTER', instruction: '把滑块改成两个' },
    });
    expect(ins.statusCode).toBe(200);
    expect(gateway.calls[2].messages.map((m) => m.content).join('\n')).toContain('把滑块改成两个');

    for (const [what, payload] of Object.entries({ revise: { instruction: 'x' }, generate: { topic: 't', prompt: 'p' } })) {
      const missing = await app.inject({ method: 'POST', url: `/api/workspaces/ws_i/interactive/${what}`, payload: { boxId: 'nope', ...payload } });
      expect(missing.statusCode).toBe(404);
    }
    const empty = await app.inject({ method: 'POST', url: '/api/workspaces/ws_i/interactive/revise', payload: { boxId: 'INTER' } });
    expect(empty.statusCode).toBe(400);
    const noWs = await app.inject({
      method: 'POST',
      url: '/api/workspaces/nope/interactive/generate',
      payload: { boxId: 'INTER', topic: 't', prompt: 'p' },
    });
    expect(noWs.statusCode).toBe(404);
    await app.close();
  });
});
