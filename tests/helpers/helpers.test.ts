import { describe, expect, it } from 'vitest';
import { FakeModelGateway, InMemoryStorageAdapter, makeSampleSnapshot, SAMPLE_IDS } from './index';
import { createBox } from '../../src/shared/factories';

describe('test helpers', () => {
  it('InMemoryStorageAdapter round-trips a snapshot and changes boxes', async () => {
    const storage = new InMemoryStorageAdapter([makeSampleSnapshot()]);
    const snap = (await storage.getWorkspaceSnapshot('ws_sample'))!;
    expect(snap.boxes).toHaveLength(9);
    await storage.saveWorkspaceSnapshot({ ...snap, boxes: [...snap.boxes, createBox({ type: 'note', workspaceId: 'ws_sample', id: 'n2' })] });
    expect(await storage.updateBox('ws_sample', 'n2', (b) => (b.type === 'note' ? { ...b, homeId: 'card' } : b))).toMatchObject({ homeId: 'card' });
    expect(await storage.updateBox('ws_sample', 'n3', (b) => b)).toBeNull();
    expect((await storage.getWorkspaceSnapshot('ws_sample'))!.boxes).toHaveLength(10);
    expect(await storage.getSourceDocument(SAMPLE_IDS.source)).not.toBeNull();
    await storage.deleteWorkspace('ws_sample');
    expect(await storage.getWorkspaceSnapshot('ws_sample')).toBeNull();
  });

  it('FakeModelGateway returns queued responses, throws queued errors and streams', async () => {
    const gw = new FakeModelGateway().enqueue('first', new Error('boom')).respondWith((_r, n) => `call ${n}`);
    expect((await gw.generateText({ tier: 'fast', messages: [] })).text).toBe('first');
    await expect(gw.generateText({ tier: 'strong', messages: [] })).rejects.toThrow('boom');
    let streamed = '';
    for await (const chunk of gw.streamText({ tier: 'strong', messages: [] })) streamed += chunk;
    expect(streamed).toBe('call 2');
    expect(gw.calls.map((c) => c.tier)).toEqual(['fast', 'strong', 'strong']);
  });
});
