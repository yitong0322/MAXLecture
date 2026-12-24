// The window follows the imports the local service runs: one connection, opened again when it drops (the service was
// restarted, or the computer slept); and what was made while nobody listened goes into the open document then.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/web/api/client', () => ({
  api: {
    getWorkspace: vi.fn(),
    importEvents: vi.fn(),
    saveSnapshot: vi.fn(async () => ({})),
  },
}));

import { api } from '../../src/web/api/client';
import { followImports, useImports } from '../../src/web/store/imports';
import { isIngestRunning, useIngestActivity } from '../../src/web/store/ingestActivity';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { createBox } from '../../src/shared/factories';
import type { ImportBatch, ImportEvent, ImportJob } from '../../src/shared/imports';
import type { FoldBox } from '../../src/shared/types';
import { makeSampleSnapshot } from '../helpers';

const store = () => useWorkspaceStore.getState();
const job = (state: ImportJob['state']): ImportJob => ({
  id: 'job_1',
  workspaceId: 'ws_sample',
  name: 'new.pdf',
  sourceId: 'src_new',
  state,
  steps: { read: 'done', scan: 'waiting', tree: 'done', fill: state === 'done' ? 'done' : 'running', hard: 'waiting', links: 'waiting' },
  filled: 0,
  total: 2,
  failed: 0,
  error: null,
});
const batch = (state: ImportJob['state']): ImportBatch => ({ id: 'imp_1', kind: 'file', name: 'new.pdf', createdAt: '2026-12-20T00:00:00.000Z', jobs: [job(state)], skipped: [] });
const fold = (id: string, status: 'pending' | 'ready', treeNodeId: string | null = null) =>
  createBox({ type: 'fold', workspaceId: 'ws_sample', id, treeNodeId, payload: { title: id, sourceId: 'src_new', status, ...(status === 'ready' ? { levels: { takeaway: `${id} 写好了`, key: [] } } : {}) } }) as FoldBox;

/** Each connection plays these events, then drops; the last one stays open. */
function connections(...plays: ImportEvent[][]) {
  let n = 0;
  vi.mocked(api.importEvents).mockImplementation(async (onEvent, signal) => {
    const play = plays[n++];
    if (!play) return new Promise<void>((resolve) => signal?.addEventListener('abort', () => resolve()));
    for (const e of play) onEvent(e);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  useImports.setState({ batches: [], sending: [] });
  useIngestActivity.setState({ running: {}, queued: {} });
  configureWorkspaceStore({ save: vi.fn(async () => {}), saveDebounceMs: 10_000 });
  store().reset();
  store().loadSnapshot(makeSampleSnapshot());
});
afterEach(() => vi.useRealTimers());

describe('following the imports', () => {
  it('connects again when the connection drops, a little later each time', async () => {
    connections([], [], [{ type: 'hello', batches: [batch('running')] }]);
    const stop = followImports();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.importEvents).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(api.importEvents).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(500);
    expect(api.importEvents).toHaveBeenCalledTimes(2); // waits twice as long the second time
    await vi.advanceTimersByTimeAsync(500);
    expect(api.importEvents).toHaveBeenCalledTimes(3);
    expect(useImports.getState().batches).toEqual([batch('running')]);
    expect(isIngestRunning('ws_sample')).toBe(true);
    stop();
  });

  it('once connected again, the open document gets what its imports made meanwhile, and keeps what was changed here', async () => {
    const tree = { id: 'tn_new', workspaceId: 'ws_sample', parentId: null, title: '新的一节', order: 9 };
    connections(
      [
        { type: 'hello', batches: [batch('running')] },
        { type: 'made', workspaceId: 'ws_sample', jobId: 'job_1', made: { type: 'skeleton_ready', treeNodes: [tree], boxes: [fold('box_p', 'pending', 'tn_new')], edges: [] } },
      ],
      [{ type: 'hello', batches: [batch('done')] }],
    );
    // meanwhile on the service: the card was written, and another one made (the window missed both)
    const server = makeSampleSnapshot();
    server.treeNodes.push(tree);
    server.boxes.push(fold('box_p', 'ready', 'tn_new'), fold('box_q', 'ready', 'tn_new'));
    // (on the first connection the service has nothing more than the window)
    vi.mocked(api.getWorkspace).mockResolvedValueOnce({ snapshot: makeSampleSnapshot() }).mockResolvedValue({ snapshot: server });

    const stop = followImports();
    await vi.advanceTimersByTimeAsync(0);
    expect(store().snapshot!.boxes.find((b) => b.id === 'box_p')).toMatchObject({ payload: { status: 'pending' } });
    store().setWorkspaceTitle('改过的名字'); // a change here, not saved yet
    await vi.advanceTimersByTimeAsync(500);

    expect(api.getWorkspace).toHaveBeenCalledWith('ws_sample');
    const boxes = store().snapshot!.boxes;
    expect(boxes.find((b) => b.id === 'box_p')).toMatchObject({ payload: { status: 'ready', levels: { takeaway: 'box_p 写好了' } } });
    expect(boxes.find((b) => b.id === 'box_q')).toMatchObject({ payload: { status: 'ready' } });
    expect(store().snapshot!.workspace.title).toBe('改过的名字');
    expect(store().canUndo()).toBe(false);
    expect(isIngestRunning('ws_sample')).toBe(false);
    stop();
  });

  it('asks for the open document only when an import runs for it', async () => {
    connections([{ type: 'hello', batches: [{ ...batch('running'), jobs: [{ ...job('running'), workspaceId: 'ws_other' }] }] }]);
    const stop = followImports();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.getWorkspace).not.toHaveBeenCalled();
    stop();
  });
});
