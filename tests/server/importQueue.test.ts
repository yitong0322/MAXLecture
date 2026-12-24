import { describe, expect, it } from 'vitest';
import { createImportQueue, freshJob, memoryImportStore, type ImportStore, type StoredBatch } from '../../src/server/imports/importQueue';
import { FOLD_SYSTEM_PROMPT, SKELETON_SYSTEM_PROMPT } from '../../src/server/pipeline/ingestPipeline';
import { inLanguage } from '../../src/server/pipeline/language';
import { setLanguage } from '../../src/shared/i18n';
import type { DocumentParserAdapter, StorageAdapter } from '../../src/shared/adapters';
import type { ImportEvent, ImportJob } from '../../src/shared/imports';
import type { GenerateTextRequest, ParsedDocument } from '../../src/shared/types';
import { FakeModelGateway, InMemoryStorageAdapter } from '../helpers';

// A lecture file is read as two paragraphs that carry its name; its framework is one card per paragraph.
const parser: DocumentParserAdapter = {
  async parseFile(path): Promise<ParsedDocument> {
    const name = path.split('/').pop()!.replace(/\.pdf$/, '');
    if (name.startsWith('scanned')) throw Object.assign(new Error('The document has no extractable text layer'), { code: 'EMPTY_OR_SCANNED_DOCUMENT' });
    return { title: name, kind: 'pdf', pageCount: 1, images: [], paragraphs: [0, 1].map((index) => ({ index, text: `${name} 第 ${index + 1} 段`, pageNumber: 1 })) };
  },
  async parseUrl() {
    throw new Error('not here');
  },
};

const text = (req: GenerateTextRequest) => req.messages.map((m) => m.content).join('\n');
/** The lecture a request is about. */
const lectureOf = (req: GenerateTextRequest) => /(L\d+|scanned\w*)/.exec(text(req))?.[1] ?? '?';
const kindOf = (req: GenerateTextRequest) => (req.system?.startsWith(SKELETON_SYSTEM_PROMPT) ? 'tree' : req.system?.startsWith(FOLD_SYSTEM_PROMPT) ? 'card' : 'links');
/** The language a request asks the answer in (src/server/pipeline/language.ts). */
const languageOf = (req: GenerateTextRequest) => (req.system?.endsWith(inLanguage('', 'en')) ? 'en' : req.system?.endsWith(inLanguage('', 'zh')) ? 'zh' : '?');

/** Answers as a model would: the framework, the cards, no links. `hold` makes the answers for one lecture wait. */
function model(options: { failTreeOnce?: string; hold?: (req: GenerateTextRequest) => Promise<void> | undefined } = {}) {
  let failed = false;
  const asked: string[] = [];
  const spoken: string[] = [];
  const gateway = new FakeModelGateway().respondWith(async (req) => {
    const lecture = lectureOf(req);
    asked.push(`${lecture} ${kindOf(req)}`);
    spoken.push(`${lecture} ${kindOf(req)} ${languageOf(req)}`);
    await options.hold?.(req);
    if (kindOf(req) === 'tree') {
      if (lecture === options.failTreeOnce && !failed) {
        failed = true;
        throw new Error('模型暂时没有响应');
      }
      return JSON.stringify({ title: lecture, nodes: [{ title: `${lecture} 甲`, paragraphRange: [0, 0] }, { title: `${lecture} 乙`, paragraphRange: [1, 1] }] });
    }
    if (kindOf(req) === 'card') return JSON.stringify({ takeaway: `${lecture} 的结论`, key: [], interactiveSuggestion: null });
    return JSON.stringify({ links: [] });
  });
  return { gateway, asked, spoken };
}

function setup(gateway = model().gateway, store: ImportStore = memoryImportStore(), storage: StorageAdapter = new InMemoryStorageAdapter()) {
  const queue = createImportQueue({ storage, parser, gateway, store, closeWaitMs: 50 });
  const events: ImportEvent[] = [];
  queue.subscribe((e) => events.push(e), () => {});
  return { storage, queue, events, store };
}

let count = 0;
/** A course folder as the folder import leaves it: a document per lecture, each file still to be read. */
async function course(storage: StorageAdapter, names: string[]): Promise<StoredBatch> {
  const jobs = [];
  for (const name of names) {
    const ws = await storage.createWorkspace({ title: name });
    jobs.push(freshJob({ workspaceId: ws.id, name: `${name}.pdf`, sourceId: `src_${name}_${++count}`, file: { storagePath: `/course/${name}.pdf`, fileName: `${name}.pdf`, kind: 'pdf' } }));
  }
  return { id: `imp_${++count}`, kind: 'folder', name: 'Course', createdAt: new Date().toISOString(), jobs, skipped: [] };
}

const rows = (jobs: ImportJob[]) => jobs.map((j) => [j.name, j.state, `${j.filled}/${j.total}`]);
const cardsOf = async (storage: StorageAdapter, workspaceId: string) =>
  (await storage.getWorkspaceSnapshot(workspaceId))!.boxes.flatMap((b) => (b.type === 'fold' ? [[b.payload.title, b.payload.status]] : []));

describe('the import queue', () => {
  it('imports the lectures of a course one after another, in their order, and says how each is getting on', async () => {
    const { gateway, asked } = model();
    const { storage, queue, events } = setup(gateway);
    const batch = await course(storage, ['L1', 'L2', 'L3']);
    queue.start();
    await queue.add(batch);
    await queue.idle();

    expect(rows(queue.batches()[0].jobs)).toEqual([['L1.pdf', 'done', '2/2'], ['L2.pdf', 'done', '2/2'], ['L3.pdf', 'done', '2/2']]);
    // one lecture at a time: every question about L1 comes before the first about L2
    const lectures = asked.map((a) => a.split(' ')[0]);
    expect(lectures.filter((l, i) => l !== lectures[i - 1])).toEqual(['L1', 'L2', 'L3']);
    // each document has its source, its sections and its cards
    const [first] = batch.jobs;
    expect(await cardsOf(storage, first.workspaceId)).toEqual([['L1 甲', 'ready'], ['L1 乙', 'ready']]);
    expect((await storage.getWorkspaceSnapshot(first.workspaceId))!.sources.map((s) => [s.id, s.fileName])).toEqual([[first.sourceId, 'L1.pdf']]);
    // the window is told what was made for each document, in the order a document fills
    const made = events.flatMap((e) => (e.type === 'made' && e.workspaceId === first.workspaceId ? [e.made.type] : []));
    expect(made).toEqual(['source_ready', 'skeleton_ready', 'card_written', 'card_written', 'links_ready']);
    // and how each lecture is getting on, step by step
    const steps = events.flatMap((e) => (e.type === 'job' && e.job.id === first.id ? [`${e.job.state} ${Object.values(e.job.steps).join(',')}`] : []));
    // read, scan (a file with no pages that are pictures has none), tree, fill, hard, links
    expect(steps[0]).toBe('running running,waiting,waiting,waiting,waiting,waiting');
    expect(steps).toContain('running done,waiting,done,running,waiting,waiting');
    expect(steps.at(-1)).toBe('done done,waiting,done,done,done,done');
  });

  it('one lecture failing does not stop the others; tried again, it is imported by itself', async () => {
    const { gateway, asked } = model({ failTreeOnce: 'L2' });
    const { storage, queue } = setup(gateway);
    const batch = await course(storage, ['L1', 'L2', 'L3']);
    queue.start();
    await queue.add(batch);
    await queue.idle();
    const [, second] = queue.batches()[0].jobs;
    expect(rows(queue.batches()[0].jobs)).toEqual([['L1.pdf', 'done', '2/2'], ['L2.pdf', 'failed', '0/0'], ['L3.pdf', 'done', '2/2']]);
    expect(second.steps).toEqual({ read: 'done', scan: 'waiting', tree: 'error', fill: 'waiting', hard: 'waiting', links: 'waiting' });
    expect(second.error).toEqual({ code: 'MODEL_ERROR', message: '模型暂时没有响应' });

    asked.length = 0;
    queue.retry(batch.id, second.id);
    await queue.idle();
    expect(rows(queue.batches()[0].jobs)).toEqual([['L1.pdf', 'done', '2/2'], ['L2.pdf', 'done', '2/2'], ['L3.pdf', 'done', '2/2']]);
    expect(new Set(asked.map((a) => a.split(' ')[0]))).toEqual(new Set(['L2']));
    expect(queue.batches()[0].jobs[1].error).toBeNull();
  });

  it('a PDF nothing came of is read anew when it is tried again: it may be read better by now', async () => {
    const reads: string[] = [];
    const looked: number[][] = [];
    let better = false;
    const scan: DocumentParserAdapter = {
      ...parser,
      async parseFile(path, mime) {
        reads.push(path);
        const doc = await parser.parseFile(path, mime);
        return { ...doc, scanned: (better ? [1, 2] : [2]).map((page) => ({ page, own: [] })) };
      },
      async readScannedPages(_path, doc) {
        looked.push(doc.scanned!.flatMap((s) => (s.read ? [] : [s.page])));
        return { ...doc, scanned: doc.scanned!.map((s) => ({ ...s, read: { size: { w: 600, h: 800 }, lines: [] } })) };
      },
    };
    const storage = new InMemoryStorageAdapter();
    const { gateway } = model({ failTreeOnce: 'L1' });
    const queue = createImportQueue({ storage, parser: scan, gateway, store: memoryImportStore(), closeWaitMs: 50 });
    queue.start();
    const batch = await course(storage, ['L1']);
    const [{ id, sourceId }] = batch.jobs;
    await queue.add(batch);
    await queue.idle();
    expect(queue.batches()[0].jobs[0].state).toBe('failed');
    expect(looked).toEqual([[2]]);

    better = true;
    queue.retry(batch.id, id);
    await queue.idle();
    expect(rows(queue.batches()[0].jobs)).toEqual([['L1.pdf', 'done', '2/2']]);
    expect(reads).toEqual(['/course/L1.pdf', '/course/L1.pdf']);
    expect((await storage.getParsedDocument(sourceId))!.scanned!.map((s) => !!s.read)).toEqual([true, true]);
    expect(looked).toEqual([[2], [1]]); // the page that was read stays read
    expect((await storage.getWorkspaceSnapshot(batch.jobs[0].workspaceId))!.sources).toHaveLength(1);
  });

  it('a lecture with cards that were not written is partly done; tried again, only those cards are written', async () => {
    let fail = true;
    const gateway = new FakeModelGateway().respondWith(async (req) => {
      if (kindOf(req) === 'tree') return JSON.stringify({ title: 'x', nodes: [{ title: '甲', paragraphRange: [0, 0] }, { title: '乙', paragraphRange: [1, 1] }] });
      if (kindOf(req) === 'card') {
        if (fail && text(req).includes('乙')) throw new Error('模型暂时没有响应');
        return JSON.stringify({ takeaway: '结论', key: [], interactiveSuggestion: null });
      }
      return JSON.stringify({ links: [] });
    });
    const { storage, queue } = setup(gateway);
    const batch = await course(storage, ['L1']);
    queue.start();
    await queue.add(batch);
    await queue.idle();
    const [job] = queue.batches()[0].jobs;
    expect([job.state, job.filled, job.failed, job.steps.fill]).toEqual(['partial', 1, 1, 'warning']);

    fail = false;
    const cards = gateway.calls.length;
    queue.retry(batch.id, job.id);
    await queue.idle();
    const again = queue.batches()[0].jobs[0];
    expect([again.state, again.filled, again.failed, again.steps.fill]).toEqual(['done', 2, 0, 'done']);
    expect(gateway.calls.slice(cards).map(kindOf)).toEqual(['card']); // the links were found before
    expect(await cardsOf(storage, job.workspaceId)).toEqual([['甲', 'ready'], ['乙', 'ready']]);
  });

  it('a file that cannot be read stops at 读取文件 with the reason; the others go on', async () => {
    const { storage, queue } = setup();
    const batch = await course(storage, ['scanned1', 'L2']);
    queue.start();
    await queue.add(batch);
    await queue.idle();
    const [scanned, other] = queue.batches()[0].jobs;
    expect([scanned.state, scanned.steps.read, scanned.error?.code]).toEqual(['failed', 'error', 'EMPTY_OR_SCANNED_DOCUMENT']);
    expect(other.state).toBe('done');
    expect(await storage.getWorkspaceSnapshot(scanned.workspaceId)).not.toBeNull(); // its document stays, to be tried again
  });

  it('a lecture with pages that are pictures of words: they are read first, page by page, and its framework waits; pages that could not be read are listed', async () => {
    // L7 has three such pages; the second cannot be read
    const scanning: DocumentParserAdapter = {
      ...parser,
      async parseFile(path, mime) {
        const doc = await parser.parseFile(path, mime);
        return path.endsWith('/L7.pdf') ? { ...doc, scanned: [1, 2, 3].map((page) => ({ page, own: [] })) } : doc;
      },
      async readScannedPages(_path, doc, onPage) {
        let now = doc;
        for (const { page } of doc.scanned ?? []) {
          now = { ...now, scanned: now.scanned!.map((s) => (s.page !== page ? s : page === 2 ? { ...s, failed: 'Vision failed' } : { ...s, read: { size: { w: 600, h: 800 }, lines: [] } })) };
          onPage(now);
        }
        return now;
      },
    };
    const storage = new InMemoryStorageAdapter();
    const queue = createImportQueue({ storage, parser: scanning, gateway: model().gateway, store: memoryImportStore(), closeWaitMs: 50 });
    const events: ImportEvent[] = [];
    queue.subscribe((e) => events.push(e), () => {});
    queue.start();
    await queue.add(await course(storage, ['L7', 'L8']));
    await queue.idle();
    const seen = (name: string) =>
      events.flatMap((e) => (e.type === 'job' && e.job.name === name ? [[e.job.steps.scan, e.job.steps.tree, e.job.scan ? `${e.job.scan.done}/${e.job.scan.total} [${e.job.scan.failed}]` : '']] : []));
    const l7 = seen('L7.pdf');
    expect(l7).toContainEqual(['running', 'waiting', '0/3 []']);
    expect(l7).toContainEqual(['running', 'waiting', '1/3 []']);
    expect(l7).toContainEqual(['running', 'waiting', '2/3 [2]']);
    expect(l7).toContainEqual(['warning', 'running', '3/3 [2]']);
    const [done7, done8] = queue.batches()[0].jobs;
    // what could not be read is said, and trying again would not read it: the lecture is done
    expect([done7.state, done7.steps.scan, done7.scan]).toEqual(['done', 'warning', { done: 3, total: 3, failed: [2] }]);
    // a lecture without such pages has no such step
    expect(seen('L8.pdf').every(([, , scan]) => scan === '')).toBe(true);
    expect([done8.state, done8.scan]).toEqual(['done', undefined]);
  });

  it('runs two imports side by side', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const { gateway } = model({ hold: (req) => (lectureOf(req) === 'L1' ? held : undefined) });
    const { storage, queue } = setup(gateway);
    const slow = await course(storage, ['L1']);
    const quick = await course(storage, ['L7']);
    queue.start();
    await queue.add(slow);
    await queue.add(quick);
    await expect.poll(() => queue.batches().find((b) => b.id === quick.id)!.jobs[0].state).toBe('done');
    expect(queue.batches().find((b) => b.id === slow.id)!.jobs[0].state).toBe('running');
    release();
    await queue.idle();
    expect(queue.batches().map((b) => b.jobs[0].state)).toEqual(['done', 'done']);
  });

  it('two imports into one document run one after the other: both write into it, and neither undoes the other', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const { gateway, asked } = model({ hold: (req) => (lectureOf(req) === 'L1' ? held : undefined) });
    const { storage, queue } = setup(gateway);
    const first = await course(storage, ['L1']);
    const ws = first.jobs[0].workspaceId;
    const second: StoredBatch = {
      ...(await course(storage, ['L2'])),
      jobs: [freshJob({ workspaceId: ws, name: 'L2.pdf', sourceId: `src_L2_${++count}`, file: { storagePath: '/course/L2.pdf', fileName: 'L2.pdf', kind: 'pdf' } })],
    };
    queue.start();
    await queue.add(first);
    await queue.add(second);
    await expect.poll(() => asked.length).toBeGreaterThan(0);
    await new Promise((r) => setTimeout(r, 30));
    expect(queue.batches().find((b) => b.id === second.id)!.jobs[0].state).toBe('waiting');
    expect(asked.some((a) => a.startsWith('L2'))).toBe(false);
    release();
    await queue.idle();
    expect(queue.batches().map((b) => b.jobs[0].state)).toEqual(['done', 'done']);
    expect(await cardsOf(storage, ws)).toEqual([['L1 甲', 'ready'], ['L1 乙', 'ready'], ['L2 甲', 'ready'], ['L2 乙', 'ready']]);
  });

  it('closed in the middle, it goes on where it stopped when it starts again: nothing is made twice', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const first = model({ hold: (req) => (kindOf(req) === 'card' && text(req).includes('乙') ? held : undefined) });
    const store = memoryImportStore();
    const storage = new InMemoryStorageAdapter();
    const before = setup(first.gateway, store, storage);
    const batch = await course(storage, ['L1', 'L2']);
    before.queue.start();
    await before.queue.add(batch);
    await expect.poll(() => first.asked.filter((a) => a === 'L1 card').length).toBe(2);
    await before.queue.close();
    release();
    expect(store.load()[0].jobs.map((j) => j.state)).toEqual(['running', 'waiting']);

    const second = model();
    const after = setup(second.gateway, store, storage);
    after.queue.start();
    await after.queue.idle();
    expect(rows(after.queue.batches()[0].jobs)).toEqual([['L1.pdf', 'done', '2/2'], ['L2.pdf', 'done', '2/2']]);
    expect(second.asked.filter((a) => a.startsWith('L1'))).not.toContain('L1 tree');
    const [l1] = batch.jobs;
    expect(await cardsOf(storage, l1.workspaceId)).toEqual([['L1 甲', 'ready'], ['L1 乙', 'ready']]);
    expect((await storage.getWorkspaceSnapshot(l1.workspaceId))!.sources).toHaveLength(1);
  });

  it('a lecture keeps the language it started in, after a new start too; one that had not started takes the one chosen then', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const store = memoryImportStore();
    const storage = new InMemoryStorageAdapter();
    const first = model({ hold: (req) => (lectureOf(req) === 'L1' && kindOf(req) === 'card' ? held : undefined) });
    const batch = await course(storage, ['L1', 'L2']);
    setLanguage('en');
    try {
      const before = setup(first.gateway, store, storage);
      before.queue.start();
      await before.queue.add(batch);
      await expect.poll(() => first.asked.includes('L1 card')).toBe(true);
      await before.queue.close(); // the app is closed while L1 is being written, and set to 中文 before it opens again
      release();
      setLanguage('zh');
      const second = model();
      const after = setup(second.gateway, store, storage);
      after.queue.start();
      await after.queue.idle();
      expect(after.queue.batches()[0].jobs.map((j) => j.state)).toEqual(['done', 'done']);
      expect(first.spoken.filter((s) => s.startsWith('L1'))).toEqual(expect.arrayContaining(['L1 tree en', 'L1 card en']));
      expect([...new Set(second.spoken.filter((s) => s.startsWith('L1 card')))]).toEqual(['L1 card en']);
      expect([...new Set(second.spoken.filter((s) => /^L2 (tree|card)/.test(s)).map((s) => s.split(' ')[2]))]).toEqual(['zh']);
    } finally {
      setLanguage('zh');
    }
  });

  it('after a new start, an import that went well is not shown again; one with lectures that failed is, until it is closed', async () => {
    const storage = new InMemoryStorageAdapter();
    const good = await course(storage, ['L1']);
    const bad = await course(storage, ['L2', 'L3']);
    good.jobs[0] = { ...good.jobs[0], state: 'done' };
    bad.jobs = [{ ...bad.jobs[0], state: 'failed', error: { code: 'MODEL_ERROR', message: 'x' } }, { ...bad.jobs[1], state: 'done' }];
    const store = memoryImportStore([good, bad]);
    const { queue, events } = setup(undefined, store, storage);
    queue.start();
    expect(queue.batches().map((b) => b.id)).toEqual([bad.id]);

    queue.dismiss(bad.id);
    expect(queue.batches()).toEqual([]);
    expect(events.at(-1)).toEqual({ type: 'gone', batchId: bad.id });
    await store.flush();
    expect(store.load()).toEqual([]);
  });

  it('a document deleted while its lecture waits or is imported: that lecture goes from the import, the others go on', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const { gateway } = model({ hold: (req) => (lectureOf(req) === 'L1' ? held : undefined) });
    const { storage, queue, events } = setup(gateway);
    const batch = await course(storage, ['L1', 'L2', 'L3']);
    queue.start();
    await queue.add(batch);
    await expect.poll(() => queue.batches()[0].jobs[0].state).toBe('running');
    const [l1, l2] = batch.jobs;
    await storage.deleteWorkspace(l1.workspaceId);
    await storage.deleteWorkspace(l2.workspaceId);
    queue.forget([l1.workspaceId, l2.workspaceId]);
    release();
    await queue.idle();
    expect(rows(queue.batches()[0].jobs)).toEqual([['L3.pdf', 'done', '2/2']]);

    queue.forget([batch.jobs[2].workspaceId]);
    expect(queue.batches()).toEqual([]);
    expect(events.at(-1)).toEqual({ type: 'gone', batchId: batch.id });
  });

  it('does not close an import that is still running, nor try again a lecture that did not fail', async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const { gateway } = model({ hold: () => held });
    const { storage, queue } = setup(gateway);
    const batch = await course(storage, ['L1']);
    queue.start();
    await queue.add(batch);
    expect(() => queue.dismiss(batch.id)).toThrow(/still running/);
    expect(() => queue.retry(batch.id, batch.jobs[0].id)).toThrow(/did not fail/);
    expect(() => queue.retry(batch.id, 'job_nope')).toThrow(/not found/);
    release();
    await queue.idle();
  });

  it('a lecture whose document was deleted before it started is dropped without a word', async () => {
    const { storage, queue } = setup();
    const batch = await course(storage, ['L1', 'L2']);
    await storage.deleteWorkspace(batch.jobs[0].workspaceId);
    queue.start();
    await queue.add(batch);
    await queue.idle();
    expect(rows(queue.batches()[0].jobs)).toEqual([['L2.pdf', 'done', '2/2']]);
  });
});
