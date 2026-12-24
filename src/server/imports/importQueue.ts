// The imports the local service runs, whatever the window shows (src/shared/imports.ts). The lectures of one import are
// imported one after another, in their order; imports run side by side. Where each lecture stands is stored (see
// importStore) after every change, so that when the app was closed in the middle the queue goes on at the next start:
// a lecture under way carries on where it stopped (ingestPipeline `resume`), with its framework and the cards already
// written kept. Everything is said to whoever follows (the window, through GET /api/imports/events).
import type { DocumentParserAdapter, ModelGatewayAdapter, StorageAdapter } from '../../shared/adapters';
import { newId } from '../../shared/factories';
import { getLanguage, type Language } from '../../shared/i18n';
import { isBatchOver, type ImportBatch, type ImportEvent, type ImportJob, type ImportMade, type ImportStepId, type ImportStepState } from '../../shared/imports';
import type { BoxStatus, SourceKind } from '../../shared/types';
import { ApiError, isApiErrorCode } from '../http';
import { createIngestPipeline } from '../pipeline/ingestPipeline';
import { libraryServiceFor } from '../library/libraryService';
import { findNode } from '../../shared/library';
import { readStoredFile } from './readSource';

export interface StoredJob extends ImportJob {
  /** A file still to be read: a folder import reads its files in turn, as their lectures come. */
  file?: { storagePath: string; fileName: string; kind: SourceKind };
  /** What the AI writes this lecture in: the language of the settings when it started, kept to its end (after a new start too). */
  language?: Language;
  /** Tried again: the cards that failed are written again as well. */
  again?: boolean;
  /** What the user said the file is (改成题目 / 改成课件); else, in a course folder, the model says it. */
  as?: 'exam' | 'lecture';
  /** A paper that is taken apart and waits for the lectures of its import, to be linked to them. */
  last?: boolean;
}

export interface StoredBatch extends Omit<ImportBatch, 'jobs'> {
  jobs: StoredJob[];
}

/** Where the imports are kept between two runs of the app. */
export interface ImportStore {
  load(): StoredBatch[];
  /** May write a little later; `flush` waits for it. */
  save(batches: StoredBatch[]): void;
  flush(): Promise<void>;
}

/** Keeps the imports in memory only (tests; a server without a data folder). */
export function memoryImportStore(initial: StoredBatch[] = []): ImportStore {
  let kept = structuredClone(initial);
  return {
    load: () => structuredClone(kept),
    save: (batches) => void (kept = structuredClone(batches)),
    flush: async () => {},
  };
}

export interface ImportQueueDeps {
  storage: StorageAdapter;
  parser?: DocumentParserAdapter;
  gateway?: ModelGatewayAdapter;
  store: ImportStore;
  /** How long closing waits for the lectures under way to stop. Default 2500 ms. */
  closeWaitMs?: number;
}

export interface ImportQueue {
  /** Takes up what was left the last time: the lectures under way and waiting go on. */
  start(): void;
  /** Stops: what is under way is left as it is, to go on at the next start. Followers are let go. */
  close(): Promise<void>;
  batches(): ImportBatch[];
  add(batch: StoredBatch): Promise<void>;
  /** Imports a lecture that failed, or was partly done, again. */
  retry(batchId: string, jobId: string): void;
  /** Takes an import that is over off the list (its card was closed). */
  dismiss(batchId: string): void;
  /** These documents were deleted, or are imported anew: their lectures go from the imports. */
  forget(workspaceIds: string[]): void;
  /** `send` gets every change; `end` is called when the queue closes. Returns a function that unsubscribes. */
  subscribe(send: (event: ImportEvent) => void, end: () => void): () => void;
  /** True while a lecture is under way or waits its turn: a backup is not restored meanwhile (routes/backups.ts). */
  busy(): boolean;
  /** True while a lecture is imported into this document or waits its turn: a course does not save it meanwhile. */
  busyWith(workspaceId: string): boolean;
  /** Resolves when no lecture is under way or waiting (tests). */
  idle(): Promise<void>;
}

const STEPS_WAITING: Record<ImportStepId, ImportStepState> = { read: 'waiting', scan: 'waiting', tree: 'waiting', fill: 'waiting', hard: 'waiting', links: 'waiting' };

/** A lecture to import. Without `file`, its source was read already (an upload, a page). */
export function freshJob(input: { workspaceId: string; name: string; sourceId: string; file?: StoredJob['file']; as?: StoredJob['as'] }): StoredJob {
  return {
    id: newId('job'),
    workspaceId: input.workspaceId,
    name: input.name,
    sourceId: input.sourceId,
    ...(input.file ? { file: input.file } : {}),
    ...(input.as ? { as: input.as } : {}),
    state: 'waiting',
    steps: { ...STEPS_WAITING, read: input.file ? 'waiting' : 'done' },
    filled: 0,
    total: 0,
    failed: 0,
    error: null,
  };
}

const view = (batch: StoredBatch): ImportBatch => ({ ...batch, jobs: batch.jobs.map(jobView) });
const jobView = ({ file: _file, again: _again, language: _language, as: _as, last: _last, ...job }: StoredJob): ImportJob => structuredClone(job);
const mapSteps = (steps: ImportJob['steps'], f: (s: ImportStepState) => ImportStepState) =>
  Object.fromEntries(Object.entries(steps).map(([k, v]) => [k, f(v)])) as ImportJob['steps'];

export function createImportQueue(deps: ImportQueueDeps): ImportQueue {
  const { storage, store } = deps;
  const batches = new Map<string, StoredBatch>();
  /** batch id → the lecture of it under way. */
  const running = new Map<string, { jobId: string; workspaceId: string; ctrl: AbortController; done: Promise<void> }>();
  const followers = new Set<{ send: (event: ImportEvent) => void; end: () => void }>();
  let idleWaiters: (() => void)[] = [];
  let started = false;
  let closed = false;

  const emit = (event: ImportEvent) => {
    for (const f of followers) {
      try {
        f.send(event);
      } catch {
        /* a follower that went away */
      }
    }
  };
  const save = () => {
    if (!closed) store.save([...batches.values()]);
  };
  const isThere = (batch: StoredBatch, job: StoredJob) => !closed && batches.get(batch.id) === batch && batch.jobs.includes(job);

  /** Something about one lecture changed: keep it and say it. */
  function changed(batch: StoredBatch, job: StoredJob) {
    if (!isThere(batch, job)) return;
    save();
    emit({ type: 'job', batchId: batch.id, job: jobView(job) });
  }

  function removeJobs(batch: StoredBatch, gone: (job: StoredJob) => boolean) {
    const left = batch.jobs.filter((j) => !gone(j));
    if (left.length === batch.jobs.length) return;
    const now = running.get(batch.id);
    if (now && !left.some((j) => j.id === now.jobId)) {
      now.ctrl.abort();
      running.delete(batch.id); // the next lecture need not wait for the one that was stopped to wind down
    }
    if (left.length) {
      batch.jobs = left;
      emit({ type: 'batch', batch: view(batch) });
    } else {
      batches.delete(batch.id);
      emit({ type: 'gone', batchId: batch.id });
    }
    save();
  }

  function pump() {
    if (!started || closed) return;
    // one import at a time into a document: two would each save it with what the other has not written yet
    const busy = new Set([...running.values()].map((r) => r.workspaceId));
    for (const batch of batches.values()) {
      if (running.has(batch.id)) continue;
      const job = batch.jobs.find((j) => j.state === 'waiting' && !j.last) ?? batch.jobs.find((j) => j.state === 'waiting');
      if (!job || busy.has(job.workspaceId)) continue;
      busy.add(job.workspaceId);
      const ctrl = new AbortController();
      const done = run(batch, job, ctrl.signal).finally(() => {
        if (running.get(batch.id)?.jobId === job.id) running.delete(batch.id);
        pump();
      });
      running.set(batch.id, { jobId: job.id, workspaceId: job.workspaceId, ctrl, done });
    }
    if (!running.size) {
      const waiters = idleWaiters;
      idleWaiters = [];
      for (const w of waiters) w();
    }
  }

  /** The file this lecture is still to be read from; none when it was read. A PDF that is imported again (重试, 改成题目)
   * and has no cards is read anew: how it was read may be why, as with a scan that was taken for a page with words. */
  async function fileToRead(job: StoredJob): Promise<StoredJob['file'] | null> {
    const source = await storage.getSourceDocument(job.sourceId);
    if (!source) {
      if (!job.file) throw new ApiError('NOT_FOUND', `Source ${job.sourceId} is gone`);
      return job.file;
    }
    if (!(job.again || job.as) || source.kind !== 'pdf' || !source.storagePath) return null;
    const boxes = (await storage.getWorkspaceSnapshot(job.workspaceId))?.boxes ?? [];
    if (boxes.some((b) => b.type === 'fold' && b.payload.sourceId === source.id)) return null;
    return { storagePath: source.storagePath, fileName: source.fileName ?? `${source.title}.pdf`, kind: source.kind };
  }

  async function run(batch: StoredBatch, job: StoredJob, signal: AbortSignal): Promise<void> {
    const update = (change: Partial<StoredJob>) => {
      if (signal.aborted) return;
      Object.assign(job, change);
      changed(batch, job);
    };
    const step = (steps: Partial<ImportJob['steps']>) => update({ steps: { ...job.steps, ...steps } });
    const gone = async () => !(await storage.getWorkspaceSnapshot(job.workspaceId).catch(() => null));
    const made = (m: ImportMade) => {
      if (!signal.aborted && isThere(batch, job)) emit({ type: 'made', workspaceId: job.workspaceId, jobId: job.id, made: m });
    };

    job.language ??= getLanguage();
    update({ state: 'running', error: null, steps: { ...job.steps, read: job.steps.read === 'done' ? 'done' : 'running' } });
    try {
      if (await gone()) return removeJobs(batch, (j) => j === job);
      const file = await fileToRead(job);
      if (file) {
        if (!deps.parser) throw new ApiError('INTERNAL', 'Document parser is not configured');
        step({ read: 'running' });
        const source = await readStoredFile({ storage, parser: deps.parser }, { workspaceId: job.workspaceId, sourceId: job.sourceId, ...file });
        if (signal.aborted) return;
        made({ type: 'source_ready', source });
      }
      const snapshot = await storage.getWorkspaceSnapshot(job.workspaceId);
      if (!snapshot) return removeJobs(batch, (j) => j === job);
      if (signal.aborted) return;

      // what an earlier run made of this source (the app was closed, or it is tried again)
      const statuses = new Map<string, BoxStatus>();
      for (const b of snapshot.boxes) if (b.type === 'fold' && b.payload.sourceId === job.sourceId) statuses.set(b.id, b.payload.status);
      const counts = () => {
        const all = [...statuses.values()];
        return { total: all.length, filled: all.filter((s) => s === 'ready').length, failed: all.filter((s) => s === 'error').length };
      };
      const fill = (): ImportStepState => ([...statuses.values()].includes('pending') ? 'running' : counts().failed ? 'warning' : 'done');
      const afterFill = (): Partial<ImportJob['steps']> => (fill() !== 'running' && job.steps.hard !== 'done' ? { hard: 'running' } : {});
      const linksFound = job.steps.links === 'done';
      if (statuses.size) update({ ...counts(), steps: { ...job.steps, read: 'done', tree: 'done', fill: 'running' } });
      else step({ read: 'done', tree: 'running' });

      if (!deps.gateway) throw new ApiError('NO_MODEL_CONFIGURED', 'The model gateway is not available');
      const library = () => libraryServiceFor(storage).getLibrary();
      const inFolder = (findNode(await library(), job.workspaceId)?.parentId ?? null) !== null;
      // a paper is linked to the lectures it came with when they are there
      const paperLinksLater = batch.jobs.some((j) => j !== job && j.state === 'waiting' && !j.last);
      const pipeline = createIngestPipeline({ storage, gateway: deps.gateway, parser: deps.parser, library, isBusy: queue.busyWith });
      await pipeline.runDocumentIngest({
        workspaceId: job.workspaceId,
        sourceId: job.sourceId,
        signal,
        resume: { again: !!job.again, links: !linksFound },
        language: job.language,
        kind: job.as ?? (inFolder ? 'ask' : undefined),
        paperLinksLater,
        onEvent: (e) => {
          if (signal.aborted) return;
          switch (e.type) {
            case 'scan_progress':
              // the framework is made of what was read: it waits for the pages
              update({
                scan: { done: e.done, total: e.total, failed: e.failed },
                steps: { ...job.steps, ...(e.done < e.total ? { scan: 'running', tree: 'waiting' } : { scan: e.failed.length ? 'warning' : 'done', tree: 'running' }) },
              });
              break;
            case 'kind_known':
              update({ exam: e.exam ? true : undefined });
              made(e);
              break;
            case 'skeleton_ready':
              for (const b of e.boxes) if (b.type === 'fold') statuses.set(b.id, b.payload.status);
              update({ ...counts(), steps: { ...job.steps, tree: 'done', fill: fill(), ...afterFill() } });
              made(e);
              break;
            case 'card_written':
              if (e.writing.status && statuses.has(e.boxId)) statuses.set(e.boxId, e.writing.status);
              update({ ...counts(), steps: { ...job.steps, fill: fill(), ...afterFill() } });
              made(e);
              break;
            case 'sections_written':
              made(e);
              break;
            case 'suggestions_ready':
              step({ fill: fill(), hard: 'done', links: linksFound ? 'done' : 'running' });
              break;
            case 'links_ready':
              step({ links: e.errorMessage ? 'warning' : 'done' });
              made(e);
              break;
            default:
              break;
          }
        },
      });
      if (signal.aborted) return;
      if (job.exam && paperLinksLater && !linksFound) {
        update({ state: 'waiting', last: true, steps: { ...job.steps, links: 'waiting' } });
        return;
      }
      const partly = job.failed > 0 || job.steps.links === 'warning';
      const over = mapSteps(job.steps, (s) => (s === 'warning' || s === 'error' ? s : 'done'));
      // pages that could not be read are not read again by trying again: a lecture with such pages is done all the same
      update({ state: partly ? 'partial' : 'done', again: undefined, steps: { ...over, scan: job.scan ? over.scan : 'waiting' } });
    } catch (err) {
      if (signal.aborted || !isThere(batch, job)) return;
      if (await gone()) return removeJobs(batch, (j) => j === job);
      const e = err as { code?: unknown; message?: string };
      update({
        state: 'failed',
        again: undefined,
        error: { code: isApiErrorCode(e?.code) ? e.code : 'MODEL_ERROR', message: e?.message || 'Unknown error' },
        steps: mapSteps(job.steps, (s) => (s === 'running' ? 'error' : s)),
      });
    }
  }

  const queue: ImportQueue = {
    start() {
      if (started || closed) return;
      started = true;
      for (const batch of store.load()) {
        // an import that went well is not shown again; one with lectures that failed is, until its card is closed
        if (batch.jobs.every((j) => j.state === 'done')) continue;
        for (const job of batch.jobs) {
          if (job.state !== 'running') continue;
          job.state = 'waiting';
          job.steps = mapSteps(job.steps, (s) => (s === 'running' ? 'waiting' : s));
        }
        batches.set(batch.id, batch);
      }
      save();
      pump();
    },

    async close() {
      if (closed) return;
      const under = [...running.values()];
      for (const r of under) r.ctrl.abort();
      save();
      closed = true;
      const wait = new Promise<void>((r) => setTimeout(r, deps.closeWaitMs ?? 2500).unref?.());
      await Promise.race([Promise.allSettled(under.map((r) => r.done)), wait]);
      await store.flush().catch(() => undefined);
      for (const f of followers) f.end();
      followers.clear();
      for (const w of idleWaiters) w();
      idleWaiters = [];
    },

    batches: () => [...batches.values()].map(view),

    async add(batch) {
      if (closed) throw new ApiError('INTERNAL', 'The server is closing');
      if (batches.has(batch.id)) throw new ApiError('BAD_REQUEST', `Import ${batch.id} exists already`);
      const kept = structuredClone(batch);
      batches.set(kept.id, kept);
      save();
      emit({ type: 'batch', batch: view(kept) });
      pump();
    },

    retry(batchId, jobId) {
      const batch = batches.get(batchId);
      const job = batch?.jobs.find((j) => j.id === jobId);
      if (!batch || !job) throw new ApiError('NOT_FOUND', `Import job ${jobId} not found`);
      if (job.state !== 'failed' && job.state !== 'partial') throw new ApiError('BAD_REQUEST', 'This lecture did not fail');
      Object.assign(job, {
        state: 'waiting',
        again: true,
        error: null,
        steps: mapSteps(job.steps, (s) => (s === 'error' || s === 'warning' ? 'waiting' : s)),
      } satisfies Partial<StoredJob>);
      changed(batch, job);
      pump();
    },

    dismiss(batchId) {
      const batch = batches.get(batchId);
      if (!batch) throw new ApiError('NOT_FOUND', `Import ${batchId} not found`);
      if (!isBatchOver(batch)) throw new ApiError('BAD_REQUEST', 'The import is still running');
      batches.delete(batchId);
      save();
      emit({ type: 'gone', batchId });
    },

    forget(workspaceIds) {
      const ids = new Set(workspaceIds);
      for (const batch of [...batches.values()]) removeJobs(batch, (j) => ids.has(j.workspaceId));
      pump();
    },

    subscribe(send, end) {
      const follower = { send, end };
      followers.add(follower);
      return () => void followers.delete(follower);
    },

    busy: () => running.size > 0 || [...batches.values()].some((b) => b.jobs.some((j) => j.state === 'waiting' || j.state === 'running')),

    busyWith: (workspaceId) => [...batches.values()].some((b) => b.jobs.some((j) => j.workspaceId === workspaceId && (j.state === 'waiting' || j.state === 'running'))),

    idle() {
      if (!queue.busy() || closed || !started) return Promise.resolve();
      return new Promise<void>((resolve) => idleWaiters.push(resolve));
    },
  };
  return queue;
}

