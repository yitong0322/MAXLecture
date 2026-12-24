import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { SqliteStorageAdapter } from '../../src/server/storage/sqliteStorage';
import { apiPaths } from '../../src/shared/api';
import {
  createIngestPipeline,
  FOLD_SYSTEM_PROMPT,
  SECTIONS_SYSTEM_PROMPT,
  SKELETON_SYSTEM_PROMPT,
} from '../../src/server/pipeline/ingestPipeline';
import { removeBoxes, renameCard } from '../../src/shared/framework';
import type { GenerateTextRequest, IngestSseEvent, ParsedDocument, SourceDocument, WorkspaceSnapshot } from '../../src/shared/types';
import { FakeModelGateway, InMemoryStorageAdapter } from '../helpers';

const PARAGRAPHS = [
  { text: '拉格朗日乘子法把约束优化转为无约束问题。', page: 1 },
  { text: '构造拉格朗日函数 L = f + λg。', page: 1 },
  { text: 'KKT 条件推广到不等式约束。', page: 2 },
  { text: '互补松弛条件 λ_i g_i = 0。', page: 2 },
  { text: '对偶问题给出原问题的下界。', page: 3 },
  { text: '强对偶在 Slater 条件下成立。', page: 3 },
];

const parsed: ParsedDocument = {
  title: 'chapter3.pdf',
  kind: 'pdf',
  pageCount: 3,
  paragraphs: PARAGRAPHS.map((p, index) => ({ index, text: p.text, pageNumber: p.page })),
  images: [],
};

const skeleton = {
  title: '约束优化',
  nodes: [
    {
      title: '约束优化',
      paragraphRange: [0, 5],
      children: [
        { title: '拉格朗日乘子法', paragraphRange: [0, 1] },
        { title: 'KKT 条件', paragraphRange: [2, 3] },
        { title: '对偶理论', paragraphRange: [4, 5] },
      ],
    },
  ],
};

function foldJson(title: string, suggest: boolean) {
  return JSON.stringify({
    takeaway: `${title} 的一句话结论`,
    key: [`${title} 要点 1`, `${title} 要点 2`],
    interactiveSuggestion: suggest ? { reason: `${title} 适合动态演示`, prompt: `做一个 ${title} 的滑块演示` } : null,
  });
}

// each ends with the rules of the language (tests/server/writingLanguage.test.ts)
const isSkeleton = (req: GenerateTextRequest) => !!req.system?.startsWith(SKELETON_SYSTEM_PROMPT);
const isFold = (req: GenerateTextRequest) => !!req.system?.startsWith(FOLD_SYSTEM_PROMPT);
const userText = (req: GenerateTextRequest) => req.messages.map((m) => m.content).join('\n');

async function setup() {
  const storage = new InMemoryStorageAdapter();
  const ws = await storage.createWorkspace({ title: '约束优化' });
  const source: SourceDocument = {
    id: 'src_1',
    workspaceId: ws.id,
    kind: 'pdf',
    title: 'chapter3.pdf',
    fileName: 'chapter3.pdf',
    mimeType: 'application/pdf',
    url: null,
    storagePath: null,
    pageCount: 3,
    createdAt: new Date().toISOString(),
  };
  await storage.saveSourceDocument(source);
  await storage.saveParsedDocument(source.id, parsed);
  return { storage, workspaceId: ws.id, sourceId: source.id };
}

describe('the sentence of a section that holds sections', () => {
  // two chapters: one with parts, one a card of its own
  const chapters = {
    title: '约束优化',
    nodes: [
      { title: '等式与不等式', paragraphRange: [0, 3], takeaway: '框架里先写的一句。', children: [{ title: '拉格朗日乘子法', paragraphRange: [0, 1] }, { title: 'KKT 条件', paragraphRange: [2, 3] }] },
      { title: '对偶理论', paragraphRange: [4, 5] },
    ],
  };
  const isSections = (req: GenerateTextRequest) => !!req.system?.startsWith(SECTIONS_SYSTEM_PROMPT);
  const run = async (sections: (req: GenerateTextRequest) => string) => {
    const { storage, workspaceId, sourceId } = await setup();
    const gateway = new FakeModelGateway().respondWith((req) => {
      if (isSkeleton(req)) return JSON.stringify(chapters);
      if (isFold(req)) return foldJson(['拉格朗日乘子法', 'KKT 条件', '对偶理论'].find((t) => userText(req).includes(t))!, false);
      if (isSections(req)) return sections(req);
      return JSON.stringify({ links: [] });
    });
    const events: IngestSseEvent[] = [];
    await createIngestPipeline({ storage, gateway }).runDocumentIngest({ workspaceId, sourceId, onEvent: (e) => events.push(e) });
    const nodes = (await storage.getWorkspaceSnapshot(workspaceId))!.treeNodes;
    return { gateway, events, node: (title: string) => nodes.find((n) => n.title === title)! };
  };

  it('is written once its cards are, from what they say, and sent', async () => {
    const { gateway, events, node } = await run(() => JSON.stringify({ sections: [{ index: 0, takeaway: '等式约束用乘子，不等式约束加上互补松弛。' }] }));
    const asked = gateway.calls.filter(isSections);
    expect(asked).toHaveLength(1);
    expect(userText(asked[0])).toContain('拉格朗日乘子法 的一句话结论');
    expect(userText(asked[0])).not.toContain('对偶理论');
    expect(node('等式与不等式').takeaway).toBe('等式约束用乘子，不等式约束加上互补松弛。');
    expect(node('对偶理论').takeaway).toBeUndefined();
    const types = events.map((e) => e.type);
    expect(types.indexOf('sections_written')).toBeGreaterThan(types.lastIndexOf('card_written'));
    expect(events.find((e) => e.type === 'sections_written')).toEqual({ type: 'sections_written', sections: [{ nodeId: node('等式与不等式').id, takeaway: '等式约束用乘子，不等式约束加上互补松弛。', was: '框架里先写的一句。' }] });
  });

  it('when that fails, the framework keeps the sentence it came with', async () => {
    const { events, node } = await run(() => 'not json');
    expect(node('等式与不等式').takeaway).toBe('框架里先写的一句。');
    expect(events.at(-1)!.type).toBe('done');
  });
});

describe('runDocumentIngest', () => {
  it('emits skeleton_ready first, writes the text of every card next to the verbatim original, and marks 2 suggestions', async () => {
    const { storage, workspaceId, sourceId } = await setup();
    const gateway = new FakeModelGateway().respondWith((req) => {
      if (isSkeleton(req)) return JSON.stringify(skeleton);
      if (isFold(req)) {
        const t = userText(req);
        if (t.includes('拉格朗日乘子法')) return foldJson('拉格朗日乘子法', true);
        if (t.includes('KKT 条件')) return foldJson('KKT 条件', true);
        return foldJson('对偶理论', false);
      }
      throw new Error('unexpected prompt');
    });
    const events: IngestSseEvent[] = [];
    const pipeline = createIngestPipeline({ storage, gateway });
    await pipeline.runDocumentIngest({ workspaceId, sourceId, onEvent: (e) => events.push(e) });

    const types = events.map((e) => e.type);
    expect(types[0]).toBe('parse_done');
    expect(types[1]).toBe('skeleton_ready');
    expect(types.at(-1)).toBe('done');
    expect(types.indexOf('suggestions_ready')).toBeGreaterThan(types.lastIndexOf('card_written'));
    // what is sent for a card is what was written, not the card: all else in it may have changed meanwhile
    expect(events.find((e) => e.type === 'card_written')).toEqual({ type: 'card_written', boxId: expect.any(String), writing: { levels: expect.any(Object), status: 'ready' } });
    const suggestions = events.flatMap((e) => (e.type === 'card_written' ? [e.writing] : [])).slice(3);
    expect(suggestions).toEqual(Array(2).fill({ interactiveSuggestion: { reason: expect.any(String), prompt: expect.any(String) } }));

    const sk = events[1] as Extract<IngestSseEvent, { type: 'skeleton_ready' }>;
    expect(sk.boxes.map((b) => b.type === 'fold' && [b.payload.title, b.payload.status])).toEqual([['拉格朗日乘子法', 'pending'], ['KKT 条件', 'pending'], ['对偶理论', 'pending']]);
    expect(sk.edges).toEqual([]);
    // skeleton was stored before stage 2 started
    expect(gateway.calls.filter(isSkeleton)).toHaveLength(1);

    const snap = (await storage.getWorkspaceSnapshot(workspaceId))!;
    expect(snap.treeNodes).toEqual(sk.treeNodes);
    const storedFolds = snap.boxes.filter((b) => b.type === 'fold');
    expect(storedFolds).toHaveLength(3);
    for (const b of storedFolds) {
      if (b.type !== 'fold') continue;
      expect(b.payload.status).toBe('ready');
      expect(b.payload.levels.key.length).toBeGreaterThan(0);
      expect(b.payload.sourceId).toBe(sourceId);
    }
    const lagrange = storedFolds.find((b) => b.type === 'fold' && b.payload.title === '拉格朗日乘子法');
    expect(lagrange?.type === 'fold' && lagrange.payload.paragraphs).toEqual([
      { sourceParagraphIndex: 0, text: PARAGRAPHS[0].text, pageNumber: 1 },
      { sourceParagraphIndex: 1, text: PARAGRAPHS[1].text, pageNumber: 1 },
    ]);

    const suggested = storedFolds.filter((b) => b.type === 'fold' && b.payload.interactiveSuggestion);
    expect(suggested).toHaveLength(2);
    const sugEvent = events.find((e) => e.type === 'suggestions_ready') as Extract<IngestSseEvent, { type: 'suggestions_ready' }>;
    expect(sugEvent.boxIds.sort()).toEqual(suggested.map((b) => b.id).sort());

    // every card is in its section
    const kkt = snap.treeNodes.find((n) => n.title === 'KKT 条件')!;
    expect(storedFolds.filter((b) => b.type === 'fold' && b.treeNodeId === kkt.id).map((b) => b.type === 'fold' && b.payload.title)).toEqual(['KKT 条件']);
  });

  describe('the framework', () => {
    const p = (n: number, headings: number[]): ParsedDocument['paragraphs'] =>
      Array.from({ length: n }, (_, index) => ({ index, text: `段落 ${index}`, pageNumber: index + 1, ...(headings.includes(index) ? { headingLevel: 1 } : {}) }));

    /** What an import makes of a framework: sections as [title, sections in it], and the paragraphs of every card. */
    async function imported(nodes: object[], paragraphs: number, headings: number[] = []) {
      const { storage, workspaceId, sourceId } = await setup();
      await storage.saveParsedDocument(sourceId, { ...parsed, paragraphs: p(paragraphs, headings) });
      const gateway = new FakeModelGateway().respondWith((req) => (isSkeleton(req) ? JSON.stringify({ title: '课件', nodes }) : foldJson('x', false)));
      await createIngestPipeline({ storage, gateway }).runDocumentIngest({ workspaceId, sourceId, onEvent: () => {} });
      const { treeNodes, boxes } = (await storage.getWorkspaceSnapshot(workspaceId))!;
      const under = (parent: string | null): unknown[] =>
        treeNodes.filter((n) => n.parentId === parent).sort((a, b) => a.order - b.order).map((n) => (treeNodes.some((k) => k.parentId === n.id) ? [n.title, under(n.id)] : n.title));
      return { treeNodes, tree: under(null), cards: Object.fromEntries(boxes.flatMap((b) => (b.type === 'fold' ? [[b.payload.title, b.payload.paragraphs.map((x) => x.sourceParagraphIndex)]] : []))) };
    }

    it('is as deep as the model makes it, and a section with others in it keeps its sentence', async () => {
      const deep = { title: 'a', paragraphRange: [0, 3], takeaway: '四层的第一层', children: [{ title: 'b', paragraphRange: [0, 3], children: [{ title: 'c', paragraphRange: [0, 3], children: [{ title: 'd', paragraphRange: [0, 1] }, { title: 'e', paragraphRange: [2, 3] }] }] }] };
      const r = await imported([deep, { title: 'f', paragraphRange: [4, 5] }], 6);
      expect(r.tree).toEqual([['a', [['b', [['c', ['d', 'e']]]]]], 'f']);
      expect(r.treeNodes.map((n) => [n.title, n.takeaway])).toContainEqual(['a', '四层的第一层']);
      expect(r.treeNodes.find((n) => n.title === 'b')).not.toHaveProperty('takeaway');
    });

    it('starts with the chapters: one section around all of them is the file itself', async () => {
      const r = await imported([{ title: '课件', paragraphRange: [0, 5], children: [{ title: 'A', paragraphRange: [0, 2] }, { title: 'B', paragraphRange: [3, 5] }] }], 6);
      expect(r.tree).toEqual(['A', 'B']);
    });

    it('has what stands before the first chapter as a chapter of its own', async () => {
      const r = await imported([{ title: '课件', paragraphRange: [0, 5], children: [{ title: 'A', paragraphRange: [2, 3] }, { title: 'B', paragraphRange: [4, 5] }] }], 6);
      expect(r.tree).toEqual(['课件', 'A', 'B']);
      expect(r.cards).toEqual({ 课件: [0, 1], A: [2, 3], B: [4, 5] });
    });

    it('gives what stands after a section in the same chapter, and belongs to none, to that section', async () => {
      const r = await imported([{ title: '章', paragraphRange: [0, 6], children: [{ title: 'A', paragraphRange: [1, 2] }, { title: 'B', paragraphRange: [4, 5] }] }, { title: '末', paragraphRange: [7, 7] }], 8);
      expect(r.cards).toEqual({ 章: [0], A: [1, 2, 3], B: [4, 5, 6], 末: [7] });
    });

    it('a heading alone is no card: it goes with the first part below it', async () => {
      const inner = { title: '节', paragraphRange: [1, 4], children: [{ title: 'A', paragraphRange: [2, 2] }, { title: 'B', paragraphRange: [3, 4] }] };
      const nodes = [{ title: '章', paragraphRange: [0, 5], children: [inner, { title: 'C', paragraphRange: [5, 5] }] }, { title: '末', paragraphRange: [6, 6] }];
      expect((await imported(nodes, 7, [0, 1, 6])).cards).toEqual({ A: [0, 1, 2], B: [3, 4], C: [5], 末: [6] });
      expect((await imported(nodes, 7, [0])).cards).toEqual({ 节: [0, 1], A: [2], B: [3, 4], C: [5], 末: [6] });
    });
  });

  it('a point that only says the sentence above it again is left out; a card with nothing to add has no points', async () => {
    const { storage, workspaceId, sourceId } = await setup();
    const said = (takeaway: string, key?: string[]) => JSON.stringify({ takeaway, key });
    const gateway = new FakeModelGateway().respondWith((req) => {
      if (isSkeleton(req)) return JSON.stringify(skeleton);
      const t = userText(req);
      if (t.includes('拉格朗日乘子法')) return said('约束优化转为无约束问题。', ['约束优化转为无约束问题', '引入新变量 λ']);
      if (t.includes('KKT 条件')) return said('KKT 条件推广到不等式约束。', ['推广到不等式约束。']);
      return said('对偶问题给出下界。');
    });
    await createIngestPipeline({ storage, gateway }).runDocumentIngest({ workspaceId, sourceId, onEvent: () => {} });
    const cards = (await storage.getWorkspaceSnapshot(workspaceId))!.boxes.flatMap((b) => (b.type === 'fold' ? [[b.payload.status, b.payload.levels.key]] : []));
    expect(cards).toEqual([['ready', ['引入新变量 λ']], ['ready', []], ['ready', []]]);
  });

  it('strips markdown fences and isolates a failing card as status error', async () => {
    const { storage, workspaceId, sourceId } = await setup();
    const gateway = new FakeModelGateway().respondWith((req) => {
      if (isSkeleton(req)) return `好的，下面是知识树：\n\`\`\`json\n${JSON.stringify(skeleton)}\n\`\`\`\n希望有帮助。`;
      const t = userText(req);
      if (t.includes('KKT 条件')) throw new Error('model timeout');
      return `\`\`\`json\n${foldJson(t.includes('拉格朗日乘子法') ? '拉格朗日乘子法' : '对偶理论', false)}\n\`\`\``;
    });
    const events: IngestSseEvent[] = [];
    await createIngestPipeline({ storage, gateway }).runDocumentIngest({
      workspaceId,
      sourceId,
      onEvent: (e) => events.push(e),
    });

    const snap = (await storage.getWorkspaceSnapshot(workspaceId))!;
    const byTitle = (t: string) => snap.boxes.find((b) => b.type === 'fold' && b.payload.title === t)!;
    const ok1 = byTitle('拉格朗日乘子法');
    const bad = byTitle('KKT 条件');
    const ok3 = byTitle('对偶理论');
    expect(ok1.type === 'fold' && ok1.payload.status).toBe('ready');
    expect(ok3.type === 'fold' && ok3.payload.status).toBe('ready');
    expect(bad.type === 'fold' && bad.payload.status).toBe('error');
    expect(bad.type === 'fold' && bad.payload.errorMessage).toContain('model timeout');
    // the failed card still keeps its original text
    expect(bad.type === 'fold' && bad.payload.paragraphs.map((p) => p.text)).toEqual([PARAGRAPHS[2].text, PARAGRAPHS[3].text]);
    expect(events).toContainEqual({ type: 'card_written', boxId: bad.id, writing: { status: 'error', errorMessage: expect.stringContaining('model timeout') } });
    expect(events.at(-1)?.type).toBe('done');
  });

  describe('links between the cards', () => {
    const CARDS = ['拉格朗日乘子法', 'KKT 条件', '对偶理论'];
    async function linked(links: () => string | Promise<string>, meanwhile?: (s: WorkspaceSnapshot) => WorkspaceSnapshot) {
      const { storage, workspaceId, sourceId } = await setup();
      const gateway = new FakeModelGateway().respondWith(async (req) => {
        if (isSkeleton(req)) return JSON.stringify(skeleton);
        if (isFold(req)) return foldJson('x', false);
        if (meanwhile) await storage.saveWorkspaceSnapshot(meanwhile((await storage.getWorkspaceSnapshot(workspaceId))!));
        return links();
      });
      const events: IngestSseEvent[] = [];
      await createIngestPipeline({ storage, gateway }).runDocumentIngest({ workspaceId, sourceId, onEvent: (e) => events.push(e) });
      const { boxes, edges } = (await storage.getWorkspaceSnapshot(workspaceId))!;
      const said = events.find((e) => e.type === 'links_ready') as Extract<IngestSseEvent, { type: 'links_ready' }>;
      const title = (id: string) => boxes.flatMap((b) => (b.id === id && b.type === 'fold' ? [b.payload.title] : []))[0];
      return { said, edges, links: edges.map((e) => [title(e.sourceBoxId), e.relationType, title(e.targetBoxId)]), asked: gateway.calls.at(-1)!, events };
    }
    const json = (from: number, to: number) => JSON.stringify({ links: [{ from, to, kind: 'derive' }] });

    it('are found once the cards are written, stored and sent', async () => {
      const { said, edges, links, asked, events } = await linked(() => json(0, 1));
      expect(links).toEqual([[CARDS[0], 'derive', CARDS[1]]]);
      expect(said).toEqual({ type: 'links_ready', edges });
      expect(asked.messages[0].content).toContain('[2] 对偶理论: x 的一句话结论 | x 要点 1 | x 要点 2');
      expect(events.at(-1)!.type).toBe('done');
    });

    it('that fail do not spoil the import; it says why there are none', async () => {
      const { said, edges, events } = await linked(() => Promise.reject(new Error('rate limited')));
      expect(edges).toEqual([]);
      expect(said).toEqual({ type: 'links_ready', edges: [], errorMessage: 'rate limited' });
      expect(events.map((e) => e.type)).not.toContain('error');
      expect(events.at(-1)!.type).toBe('done');
    });

    it('are none to a card that was taken away meanwhile', async () => {
      const { said, edges } = await linked(() => json(0, 1), (s) => removeBoxes(s, [s.boxes[1].id]));
      expect([said.edges, edges]).toEqual([[], []]);
    });
  });

  it('leaves what is changed meanwhile as it is: a card with another name keeps it, one that was taken away stays away', async () => {
    const { storage, workspaceId, sourceId } = await setup();
    const inTheMeantime = async () => {
      const s = (await storage.getWorkspaceSnapshot(workspaceId))!;
      const [first, second] = s.boxes;
      await storage.saveWorkspaceSnapshot(removeBoxes(renameCard(s, first.id, '乘子法'), [second.id]));
    };
    let changed: Promise<void> | undefined;
    const gateway = new FakeModelGateway().respondWith(async (req) => {
      if (isSkeleton(req)) return JSON.stringify(skeleton);
      await (changed ??= inTheMeantime());
      return foldJson('x', true);
    });
    await createIngestPipeline({ storage, gateway }).runDocumentIngest({ workspaceId, sourceId, onEvent: () => {} });
    const s = (await storage.getWorkspaceSnapshot(workspaceId))!;
    expect(s.boxes.map((b) => b.type === 'fold' && [b.payload.title, b.payload.status, b.payload.levels.takeaway])).toEqual([['乘子法', 'ready', 'x 的一句话结论'], ['对偶理论', 'ready', 'x 的一句话结论']]);
    expect(s.treeNodes.map((n) => n.title).sort()).toEqual(['乘子法', '对偶理论'].sort());
  });

  describe('carrying on an import that stopped (the app was closed, or it is tried again)', () => {
    /** An import that wrote the first card, failed the second and stopped before the third; the third was then edited. */
    async function stopped(edited = false) {
      const { storage, workspaceId, sourceId } = await setup();
      let n = 0;
      const first = new FakeModelGateway().respondWith((req) => {
        if (isSkeleton(req)) return JSON.stringify(skeleton);
        n += 1;
        if (n === 2) throw new Error('模型暂时没有响应');
        if (n === 3) throw new Error('never reached');
        return foldJson('first', false);
      });
      const ctrl = new AbortController();
      await createIngestPipeline({ storage, gateway: first, concurrency: 1 })
        .runDocumentIngest({ workspaceId, sourceId, signal: ctrl.signal, onEvent: (e) => e.type === 'card_written' && e.writing.status === 'error' && ctrl.abort() })
        .catch(() => undefined);
      if (edited) {
        const s = (await storage.getWorkspaceSnapshot(workspaceId))!;
        await storage.updateBox(workspaceId, s.boxes[2].id, (b) => (b.type === 'fold' ? { ...b, payload: { ...b.payload, userEdited: true } } : b));
      }
      const statuses = async () => ((await storage.getWorkspaceSnapshot(workspaceId))!.boxes).map((b) => b.type === 'fold' && [b.payload.title, b.payload.status, b.payload.levels.takeaway]);
      return { storage, workspaceId, sourceId, statuses };
    }
    const second = () =>
      new FakeModelGateway().respondWith((req) => {
        if (isSkeleton(req)) throw new Error('the framework is made again');
        if (isFold(req)) return foldJson('again', false);
        return JSON.stringify({ links: [{ from: 0, to: 1, kind: 'derive' }] });
      });

    it('keeps the framework, and writes the cards that were still to be written; the one that failed stays as it was', async () => {
      const { storage, workspaceId, sourceId, statuses } = await stopped();
      expect(await statuses()).toEqual([['拉格朗日乘子法', 'ready', 'first 的一句话结论'], ['KKT 条件', 'error', ''], ['对偶理论', 'pending', '']]);
      const gateway = second();
      const events: IngestSseEvent[] = [];
      await createIngestPipeline({ storage, gateway }).runDocumentIngest({ workspaceId, sourceId, onEvent: (e) => events.push(e), resume: { again: false, links: true } });
      expect(await statuses()).toEqual([['拉格朗日乘子法', 'ready', 'first 的一句话结论'], ['KKT 条件', 'error', ''], ['对偶理论', 'ready', 'again 的一句话结论']]);
      expect(events.map((e) => e.type)).toEqual(['parse_done', 'card_written', 'suggestions_ready', 'links_ready', 'done']);
      expect((await storage.getWorkspaceSnapshot(workspaceId))!.treeNodes).toHaveLength(3);
      expect((await storage.getWorkspaceSnapshot(workspaceId))!.edges).toHaveLength(1);
    });

    it('tried again, it writes the cards that failed as well, saying first that they are being written; a card the user wrote stays theirs', async () => {
      const { storage, workspaceId, sourceId, statuses } = await stopped(true);
      const events: IngestSseEvent[] = [];
      await createIngestPipeline({ storage, gateway: second() }).runDocumentIngest({ workspaceId, sourceId, onEvent: (e) => events.push(e), resume: { again: true, links: false } });
      expect(await statuses()).toEqual([['拉格朗日乘子法', 'ready', 'first 的一句话结论'], ['KKT 条件', 'ready', 'again 的一句话结论'], ['对偶理论', 'pending', '']]);
      const kkt = (await storage.getWorkspaceSnapshot(workspaceId))!.boxes[1].id;
      expect(events.filter((e) => e.type === 'card_written')).toEqual([
        { type: 'card_written', boxId: kkt, writing: { status: 'pending' } },
        { type: 'card_written', boxId: kkt, writing: expect.objectContaining({ status: 'ready' }) },
      ]);
      // the links were found before: not asked for again
      expect(events.map((e) => e.type)).not.toContain('links_ready');
      expect((await storage.getWorkspaceSnapshot(workspaceId))!.edges).toEqual([]);
    });

    it('makes the framework when it was not made yet', async () => {
      const { storage, workspaceId, sourceId } = await setup();
      const gateway = new FakeModelGateway().respondWith((req) => (isSkeleton(req) ? JSON.stringify(skeleton) : isFold(req) ? foldJson('x', false) : JSON.stringify({ links: [] })));
      const events: IngestSseEvent[] = [];
      await createIngestPipeline({ storage, gateway }).runDocumentIngest({ workspaceId, sourceId, onEvent: (e) => events.push(e), resume: { again: false, links: true } });
      expect(events.map((e) => e.type).slice(0, 2)).toEqual(['parse_done', 'skeleton_ready']);
      expect((await storage.getWorkspaceSnapshot(workspaceId))!.boxes).toHaveLength(3);
    });
  });

  it('runs at most 3 fold generations at once', async () => {
    const storage = new InMemoryStorageAdapter();
    const ws = await storage.createWorkspace({ title: 'big' });
    const many: ParsedDocument = {
      ...parsed,
      paragraphs: Array.from({ length: 8 }, (_, i) => ({ index: i, text: `段落 ${i}`, pageNumber: 1 })),
    };
    await storage.saveSourceDocument({
      id: 'src_big', workspaceId: ws.id, kind: 'markdown', title: 'big', fileName: 'big.md', mimeType: 'text/markdown',
      url: null, storagePath: null, pageCount: null, createdAt: new Date().toISOString(),
    });
    await storage.saveParsedDocument('src_big', many);
    let active = 0;
    let peak = 0;
    const gateway = new FakeModelGateway().respondWith(async (req) => {
      if (isSkeleton(req)) {
        return JSON.stringify({
          title: 'big',
          nodes: Array.from({ length: 8 }, (_, i) => ({ title: `节 ${i}`, paragraphRange: [i, i] })),
        });
      }
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return foldJson('x', false);
    });
    await createIngestPipeline({ storage, gateway }).runDocumentIngest({ workspaceId: ws.id, sourceId: 'src_big', onEvent: () => {} });
    expect(peak).toBeLessThanOrEqual(3);
    expect(peak).toBeGreaterThan(1);
  });

  it('reports EMPTY_OR_SCANNED_DOCUMENT for a document without paragraphs', async () => {
    const { storage, workspaceId, sourceId } = await setup();
    await storage.saveParsedDocument(sourceId, { ...parsed, paragraphs: [] });
    await expect(
      createIngestPipeline({ storage, gateway: new FakeModelGateway() }).runDocumentIngest({ workspaceId, sourceId, onEvent: () => {} }),
    ).rejects.toMatchObject({ code: 'EMPTY_OR_SCANNED_DOCUMENT' });
  });
});

describe('regenerateFoldBox', () => {
  async function ingested() {
    const ctx = await setup();
    const gateway = new FakeModelGateway().respondWith((req) =>
      isSkeleton(req) ? JSON.stringify(skeleton) : foldJson('原始', false),
    );
    const pipeline = createIngestPipeline({ storage: ctx.storage, gateway });
    await pipeline.runDocumentIngest({ workspaceId: ctx.workspaceId, sourceId: ctx.sourceId, onEvent: () => {} });
    const snap = (await ctx.storage.getWorkspaceSnapshot(ctx.workspaceId))!;
    const box = snap.boxes.find((b) => b.type === 'fold')!;
    return { ...ctx, gateway, pipeline, box, snap };
  }

  it('refuses to overwrite a user-edited card unless forceOverwrite is set', async () => {
    const { storage, gateway, pipeline, box, workspaceId } = await ingested();
    if (box.type !== 'fold') throw new Error('expected fold');
    box.payload.userEdited = true;
    box.payload.levels.takeaway = '我自己改写的一句话';
    await storage.updateBox(workspaceId, box.id, () => box);
    gateway.respondWith(() => foldJson('新生成', false));

    await expect(pipeline.regenerateFoldBox({ workspaceId, boxId: box.id })).rejects.toMatchObject({
      code: 'USER_EDITED_PROTECTED',
    });
    const after = (await storage.getWorkspaceSnapshot(workspaceId))!.boxes.find((b) => b.id === box.id)!;
    expect(after.type === 'fold' && after.payload.levels.takeaway).toBe('我自己改写的一句话');

    gateway.respondWith(async () => {
      await storage.saveWorkspaceSnapshot(renameCard((await storage.getWorkspaceSnapshot(workspaceId))!, box.id, '改了名'));
      return foldJson('新生成', false);
    });
    const writing = await pipeline.regenerateFoldBox({ workspaceId, boxId: box.id, forceOverwrite: true });
    expect(writing).toEqual({ levels: { takeaway: '新生成 的一句话结论', key: expect.any(Array) }, status: 'ready', userEdited: false });
    const now = (await storage.getWorkspaceSnapshot(workspaceId))!.boxes.find((b) => b.id === box.id)!;
    expect(now).toEqual({ ...box, payload: { ...box.payload, ...writing, title: '改了名' } });
  });

  it('a card that was taken away meanwhile is not written', async () => {
    const { storage, gateway, pipeline, box, workspaceId } = await ingested();
    gateway.respondWith(async () => {
      await storage.saveWorkspaceSnapshot(removeBoxes((await storage.getWorkspaceSnapshot(workspaceId))!, [box.id]));
      return foldJson('新生成', false);
    });
    await expect(pipeline.regenerateFoldBox({ workspaceId, boxId: box.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect((await storage.getWorkspaceSnapshot(workspaceId))!.boxes.map((b) => b.id)).not.toContain(box.id);
  });

  it('exposes regenerate and ingest over HTTP', async () => {
    const { storage, gateway, box, workspaceId, sourceId } = await ingested();
    if (box.type !== 'fold') throw new Error('expected fold');
    box.payload.userEdited = true;
    await storage.updateBox(workspaceId, box.id, () => box);
    const app = buildServer({ storage, gateway });

    const conflict = await app.inject({ method: 'POST', url: `/api/workspaces/${workspaceId}/boxes/${box.id}/regenerate`, payload: {} });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe('USER_EDITED_PROTECTED');

    const ok = await app.inject({
      method: 'POST',
      url: `/api/workspaces/${workspaceId}/boxes/${box.id}/regenerate`,
      payload: { forceOverwrite: true },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().writing).toMatchObject({ status: 'ready', userEdited: false });

    const missing = await app.inject({ method: 'POST', url: `/api/workspaces/${workspaceId}/boxes/nope/regenerate`, payload: {} });
    expect(missing.statusCode).toBe(404);

    gateway.respondWith((req) => (isSkeleton(req) ? JSON.stringify(skeleton) : foldJson('二次', false)));
    const sse = await app.inject({ method: 'POST', url: `/api/workspaces/${workspaceId}/ingest/${sourceId}` });
    expect(sse.statusCode).toBe(200);
    expect(sse.headers['content-type']).toContain('text/event-stream');
    const evs = sse.body
      .split('\n\n')
      .filter((l) => l.startsWith('data: '))
      .map((l) => JSON.parse(l.slice(6)) as IngestSseEvent);
    expect(evs[0].type).toBe('parse_done');
    expect(evs.some((e) => e.type === 'skeleton_ready')).toBe(true);
    expect(evs.at(-1)?.type).toBe('done');

    const unknown = await app.inject({ method: 'POST', url: `/api/workspaces/${workspaceId}/ingest/src_missing` });
    expect(unknown.statusCode).toBe(404);
    await app.close();
  });
});

describe('a document deleted while its import is running (the sidebar can delete the open document)', () => {
  // Covers a delete that lands while the cards are being written. A delete that lands earlier, while the outline is
  // still being made, is not covered: there the pipeline falls back to its old copy of the document.
  it('deleted while the cards are being written: ends the import without taking the server down; emptying the trash leaves nothing of the document', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'maxlec-ingest-delete-'));
    const filename = join(dir, 'maxlec.db');
    const storage = new SqliteStorageAdapter({ filename, sourcesDir: join(dir, 'sources') });
    const gateway = new FakeModelGateway();
    const app = buildServer({ storage, gateway });
    try {
      const doomed = await storage.createWorkspace({ title: '导入到一半就删' });
      const kept = await storage.createWorkspace({ title: '留下的' });
      const source: SourceDocument = {
        id: 'src_doomed',
        workspaceId: doomed.id,
        kind: 'pdf',
        title: 'chapter3.pdf',
        fileName: 'chapter3.pdf',
        mimeType: 'application/pdf',
        url: null,
        storagePath: null,
        pageCount: 3,
        createdAt: new Date().toISOString(),
      };
      await storage.saveSourceDocument(source);
      await storage.saveParsedDocument(source.id, parsed);

      // The outline comes back, the cards are being written: at that moment the document is deleted.
      let deleted = false;
      gateway.respondWith(async (req) => {
        if (isSkeleton(req)) return JSON.stringify(skeleton);
        if (!deleted) {
          deleted = true;
          expect((await app.inject({ method: 'DELETE', url: apiPaths.workspace(doomed.id) })).statusCode).toBe(204);
        }
        return foldJson('晚到的', false);
      });

      const sse = await app.inject({ method: 'POST', url: apiPaths.ingest(doomed.id, source.id) });
      expect(deleted).toBe(true);
      expect(sse.statusCode).toBe(200);
      const events = sse.body
        .split('\n\n')
        .filter((l) => l.startsWith('data: '))
        .map((l) => JSON.parse(l.slice(6)) as IngestSseEvent);
      expect(['done', 'error']).toContain(events.at(-1)?.type); // the stream has an end

      // the server still answers, and the other document is untouched
      const library = await app.inject({ method: 'GET', url: apiPaths.library() });
      expect(library.statusCode).toBe(200);
      expect((library.json() as { library: { id: string }[] }).library.map((n) => n.id)).toEqual([kept.id]);
      // the deleted one waits in the trash, with what was written after; emptied, nothing of it is left
      expect((await app.inject({ method: 'GET', url: apiPaths.trash() })).json()).toMatchObject({ items: [{ name: '导入到一半就删' }] });
      expect((await app.inject({ method: 'DELETE', url: apiPaths.trash() })).statusCode).toBe(200);
      expect(await storage.getWorkspaceSnapshot(doomed.id)).toBeNull();

      const db = new Database(filename, { readonly: true });
      const count = (table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE workspace_id = ?`).get(doomed.id) as { n: number }).n;
      expect(['boxes', 'tree_nodes', 'edges', 'sources'].map((t) => `${t}:${count(t)}`)).toEqual(['boxes:0', 'tree_nodes:0', 'edges:0', 'sources:0']);
      db.close();
    } finally {
      await app.close();
      storage.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
