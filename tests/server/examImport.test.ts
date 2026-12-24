// A paper of questions dropped into a course with its lectures: it is taken apart into its questions, and once all the
// lectures of the import are there its questions are linked to what they test (考过). Lectures that come later are linked
// to the papers there are.
import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { createBox } from '../../src/shared/factories';
import { createImportQueue, freshJob, memoryImportStore, type StoredBatch } from '../../src/server/imports/importQueue';
import { COURSE_LINKS_SYSTEM_PROMPT } from '../../src/server/pipeline/courseLinks';
import { TESTED_SYSTEM_PROMPT } from '../../src/server/pipeline/examLinks';
import { KIND_SYSTEM_PROMPT, QUESTIONS_SYSTEM_PROMPT } from '../../src/server/pipeline/examQuestions';
import { LINKS_SYSTEM_PROMPT } from '../../src/server/pipeline/findLinks';
import { FOLD_SYSTEM_PROMPT, SKELETON_SYSTEM_PROMPT } from '../../src/server/pipeline/ingestPipeline';
import type { DocumentParserAdapter } from '../../src/shared/adapters';
import type { ImportEvent } from '../../src/shared/imports';
import type { GenerateTextRequest, LibraryLayoutNode, ParsedDocument } from '../../src/shared/types';
import { FakeModelGateway, InMemoryStorageAdapter } from '../helpers';

const PROMPTS: Array<[string, string]> = [['kind', KIND_SYSTEM_PROMPT], ['split', QUESTIONS_SYSTEM_PROMPT], ['tested', TESTED_SYSTEM_PROMPT], ['tree', SKELETON_SYSTEM_PROMPT], ['card', FOLD_SYSTEM_PROMPT], ['links', LINKS_SYSTEM_PROMPT], ['course', COURSE_LINKS_SYSTEM_PROMPT]];
const kindOf = (req: GenerateTextRequest) => PROMPTS.find(([, p]) => req.system?.startsWith(p))?.[0] ?? '?';
const textOf = (req: GenerateTextRequest) => req.messages.map((m) => m.content).join('\n');

const parser: DocumentParserAdapter = {
  async parseFile(path): Promise<ParsedDocument> {
    const name = path.split('/').pop()!.replace(/\.pdf$/, '');
    const texts = name.startsWith('final') ? [`${name}. Answer all.`, '1. Filters. (a) Explain Gaussian. (b) Explain Canny.', '2. Explain Sobel.'] : [`${name} Gaussian`, `${name} Canny`];
    return { title: name, kind: 'pdf', pageCount: 1, images: [], paragraphs: texts.map((text, index) => ({ index, text, pageNumber: 1 })) };
  },
  async parseUrl() {
    throw new Error('not here');
  },
};

function model({ failTested = 0 } = {}) {
  let fails = failTested;
  const asked: string[] = [];
  const gateway = new FakeModelGateway().respondWith((req) => {
    const text = textOf(req);
    const kind = kindOf(req);
    asked.push(kind);
    switch (kind) {
      case 'kind': return text.includes('File name: final') ? '{"kind":"exam","year":"2023","name":"期末"}' : '{"kind":"lecture"}';
      case 'split': return JSON.stringify({ questions: [{ number: '1', title: 'Filters', asks: '讲 filters', range: [1, 3], parts: [{ number: '(a)', title: 'Gaussian', asks: 'a', range: [2, 2] }, { number: '(b)', title: 'Canny', asks: 'b', range: [3, 3] }] }, { number: '2', title: 'Sobel', asks: 'c', range: [4, 4] }] });
      case 'tree': return JSON.stringify({ title: 'x', nodes: [{ title: 'Gaussian', paragraphRange: [0, 0] }, { title: 'Canny', paragraphRange: [1, 1] }] });
      case 'card': return JSON.stringify({ takeaway: '结论', key: [], interactiveSuggestion: null });
      case 'tested': {
        if (fails-- > 0) throw new Error('模型暂时没有响应');
        // every question to every card, and one that is not there
        const cards = [...text.matchAll(/^\[(\d+)\]/gm)].length;
        const questions = [...text.matchAll(/^\{(\d+)\}/gm)].length;
        return JSON.stringify({ links: [...Array.from({ length: questions * cards }, (_, i) => ({ question: Math.floor(i / cards), card: i % cards })), { question: 0, card: 99 }] });
      }
      default: return '{"links":[]}';
    }
  });
  return { gateway, asked };
}

let n = 0;
async function setup(files: string[], options: Parameters<typeof model>[0] = {}) {
  const storage = new InMemoryStorageAdapter();
  const { gateway, asked } = model(options);
  const queue = createImportQueue({ storage, parser, gateway, store: memoryImportStore(), closeWaitMs: 50 });
  const events: ImportEvent[] = [];
  queue.subscribe((e) => events.push(e), () => {});
  queue.start();
  const ids = new Map<string, string>();
  const inFolder: LibraryLayoutNode[] = [];
  const add = async (names: string[]) => {
    const jobs = [];
    for (const name of names) {
      const ws = await storage.createWorkspace({ title: name });
      ids.set(name, ws.id);
      inFolder.push({ kind: 'document', id: ws.id });
      jobs.push(freshJob({ workspaceId: ws.id, name: `${name}.pdf`, sourceId: `src_${++n}`, file: { storagePath: `/c/${name}.pdf`, fileName: `${name}.pdf`, kind: 'pdf' } }));
    }
    await storage.saveLibraryLayout([{ kind: 'folder', id: 'fld', name: 'CV', children: inFolder }]);
    const batch: StoredBatch = { id: `imp_${++n}`, kind: 'folder', name: 'CV', createdAt: '', jobs, skipped: [] };
    await queue.add(batch);
    await queue.idle();
    return batch;
  };
  const batch = await add(files);
  const names = async () => {
    const all = await Promise.all([...ids.values()].map((id) => storage.getWorkspaceSnapshot(id)));
    const boxes = new Map(all.flatMap((s) => s!.boxes.flatMap((b) => (b.type === 'fold' ? [[b.id, `${s!.workspace.title} ${b.payload.title}`]] : []))));
    return (await storage.getFarLinks([...ids.values()], 'among')).map((l) => [l.state, l.edge.relationType, boxes.get(l.edge.sourceBoxId), boxes.get(l.edge.targetBoxId)].join(' | '));
  };
  return { storage, queue, asked, events, ids, add, names, batch, gateway };
}

describe('a paper in a course', () => {
  it('is taken apart into its questions, and linked when every lecture of the import is there', async () => {
    const { storage, queue, ids, names, asked, events, gateway } = await setup(['final', 'L1', 'L2']);
    expect(queue.batches()[0].jobs.map((j) => [j.name, j.state, j.exam ?? false, `${j.filled}/${j.total}`, j.steps.links])).toEqual([['final.pdf', 'done', true, '4/4', 'done'], ['L1.pdf', 'done', false, '2/2', 'done'], ['L2.pdf', 'done', false, '2/2', 'done']]);
    const paper = (await storage.getWorkspaceSnapshot(ids.get('final')!))!;
    expect(paper.workspace.exam).toEqual({ year: '2023', name: '期末' });
    expect(paper.boxes.map((b) => b.type === 'fold' && b.payload.title)).toEqual(['Q1 Filters', 'Q1(a) Gaussian', 'Q1(b) Canny', 'Q2 Sobel']);
    // once, after both lectures; at most three cards for a question, and the question with parts through its parts only
    expect(asked.filter((k) => k === 'tested')).toHaveLength(1);
    expect(asked.lastIndexOf('card')).toBeLessThan(asked.indexOf('tested'));
    const links = await names();
    expect(links).toHaveLength(9);
    expect(links[0]).toBe('link | tested | final Q1(a) Gaussian | L1 Gaussian');
    expect(links.some((l) => l.includes('Q1 Filters'))).toBe(false);
    // a part is asked about with the question it is a part of
    expect(textOf(gateway.calls.find((c) => kindOf(c) === 'tested')!)).toContain('{0} 2023 期末 Q1(a): 1. Filters. (a) Explain Gaussian.');
    expect(events.filter((e) => e.type === 'made' && e.made.type === 'kind_known')).toHaveLength(3);
  });

  it('a lecture that comes later is linked to the papers there are, and only its own cards are', async () => {
    const { add, names, asked } = await setup(['final', 'L1']);
    const before = await names();
    await add(['L3']);
    const after = await names();
    expect(after.slice(0, before.length)).toEqual(before);
    expect(after.slice(before.length).every((l) => l.includes('| L3 '))).toBe(true);
    expect(after.length).toBe(before.length + 6);
    expect(asked.filter((k) => k === 'tested')).toHaveLength(2);
  });

  it('not linked: the paper is partly done, and trying again links it without taking it apart anew', async () => {
    const { queue, names, asked, batch } = await setup(['L1', 'final'], { failTested: 1 });
    const job = () => queue.batches()[0].jobs[1];
    expect([job().state, job().steps.links]).toEqual(['partial', 'warning']);
    expect(await names()).toEqual([]);
    queue.retry(batch.id, job().id);
    await queue.idle();
    expect(job().state).toBe('done');
    expect(await names()).toHaveLength(6);
    expect(asked.filter((k) => k === 'split')).toHaveLength(1);
  });

  it('outside a folder nobody asks what it is', async () => {
    const storage = new InMemoryStorageAdapter();
    const { gateway, asked } = model();
    const queue = createImportQueue({ storage, parser, gateway, store: memoryImportStore() });
    const ws = await storage.createWorkspace({ title: 'final' });
    queue.start();
    await queue.add({ id: 'imp_x', kind: 'file', name: 'final.pdf', createdAt: '', skipped: [], jobs: [freshJob({ workspaceId: ws.id, name: 'final.pdf', sourceId: 'src_x', file: { storagePath: '/c/final.pdf', fileName: 'final.pdf', kind: 'pdf' } })] });
    await queue.idle();
    expect(asked).not.toContain('kind');
    expect((await storage.getWorkspaceSnapshot(ws.id))!.workspace.exam).toBeUndefined();
  });
});

describe('changing what a file is (POST /api/imports/kind)', () => {
  const change = async (as: 'exam' | 'lecture', name: string) => {
    const made = await setup(['final', 'L1']);
    const { storage, queue, gateway, ids } = made;
    const id = ids.get(name)!;
    const app = buildServer({ storage, gateway, imports: queue });
    const before = (await storage.getWorkspaceSnapshot(id))!;
    const mine = createBox({ type: 'fold', workspaceId: id, treeNodeId: before.treeNodes[0].id, payload: { title: '我的卡片', status: 'ready', userEdited: true } });
    const note = createBox({ type: 'note', workspaceId: id, homeId: before.boxes[0].id, payload: { markdownContent: '我的笔记' } });
    await storage.saveWorkspaceSnapshot({ ...before, boxes: [...before.boxes, mine, note] });
    const res = await app.inject({ method: 'POST', url: '/api/imports/kind', payload: { id: 'imp_kind', workspaceId: id, as } });
    await queue.idle();
    const after = (await storage.getWorkspaceSnapshot(id))!;
    const titles = after.boxes.map((b) => (b.type === 'fold' ? b.payload.title : b.type));
    await app.close();
    return { ...made, res, after, titles };
  };

  it('a lecture becomes a paper: taken apart into questions and linked, with what the user wrote kept', async () => {
    const { res, after, titles, names, queue } = await change('exam', 'L1');
    expect(res.statusCode).toBe(201);
    expect(queue.batches().map((b) => [b.name, b.jobs.map((j) => j.name)])).toEqual([['CV', ['final.pdf']], ['L1', ['L1.pdf']]]); // the earlier import of it is not there to be retried
    expect(after.workspace.exam).toEqual({ year: null, name: 'L1' });
    expect(titles).toEqual(expect.arrayContaining(['我的卡片', 'note', 'Q1 Filters']));
    expect(titles).not.toContain('Gaussian');
    expect(await names()).toEqual([]); // there is no lecture left
  });

  it('a paper becomes a lecture, and is no paper for its questions any more', async () => {
    const { after, titles } = await change('lecture', 'final');
    expect(after.workspace.exam).toBeUndefined();
    expect(titles).toEqual(expect.arrayContaining(['我的卡片', 'note', 'Gaussian', 'Canny']));
    expect(titles.some((x) => /^Q\d/.test(x))).toBe(false);
  });
});
