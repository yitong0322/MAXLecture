import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { buildQaBranchContext } from '../../src/server/pipeline/qaService';
import { createBox, createWorkspace, emptySnapshot } from '../../src/shared/factories';
import type { BoxPayloadMap, QAMessage, TextStreamEvent, WorkspaceSnapshot } from '../../src/shared/types';
import { FakeModelGateway, InMemoryStorageAdapter } from '../helpers';

const msg = (id: string, role: 'user' | 'assistant', content: string): QAMessage => ({
  id,
  role,
  content,
  createdAt: '2026-12-18T00:00:00.000Z',
});

const QUOTE = '拉格朗日乘子 λ 衡量约束对最优值的影响。';

function branchingSnapshot(): WorkspaceSnapshot {
  const ws = createWorkspace('QA', 'ws_qa');
  const snap = emptySnapshot(ws);
  const fold = createBox({
    type: 'fold', workspaceId: ws.id, id: 'FOLD',
    payload: {
      title: '拉格朗日乘子法',
      status: 'ready',
      paragraphs: [{ sourceParagraphIndex: 0, text: `${QUOTE} 其余段落内容。`, pageNumber: 4 }],
    },
  });
  const qa1 = createBox({
    type: 'qa', workspaceId: ws.id, id: 'QA-1',
    payload: {
      quote: { text: QUOTE, boxId: 'FOLD', ranges: [] },
      messages: [msg('m1', 'user', 'λ 的直观含义是什么？'), msg('m2', 'assistant', 'λ 是影子价格。')],
    },
  });
  const qa1a = createBox({
    type: 'qa', workspaceId: ws.id, id: 'QA-1A',
    payload: {
      parentQABoxId: 'QA-1',
      messages: [msg('a1', 'user', '请给出公式推导'), msg('a2', 'assistant', '由 ∂L/∂x = 0 推得 SECRET_DERIVATION')],
    },
  });
  const qa1b = createBox({
    type: 'qa', workspaceId: ws.id, id: 'QA-1B',
    payload: {
      parentQABoxId: 'QA-1',
      messages: [msg('b1', 'user', '举一个实际案例'), msg('b2', 'assistant', '工厂产能约束的例子。')],
    },
  });
  // an unrelated QA on another card must never leak in either
  const other = createBox({
    type: 'qa', workspaceId: ws.id, id: 'QA-OTHER',
    payload: { quote: { text: '无关引用', boxId: 'FOLD', ranges: [] }, messages: [msg('o1', 'user', 'OTHER_THREAD')] },
  });
  snap.boxes.push(fold, qa1, qa1a, qa1b, other);
  return snap;
}

describe('buildQaBranchContext', () => {
  const none = new InMemoryStorageAdapter();

  it('includes the root quote and the ancestor chain, never the sibling branch', async () => {
    const ctx = await buildQaBranchContext(none, branchingSnapshot(), 'QA-1B');
    const all = ctx.map((m) => m.content).join('\n');
    expect(ctx[0].role).toBe('system');
    expect(ctx[0].content).toContain(QUOTE);
    expect(all).toContain('λ 的直观含义是什么？');
    expect(all).toContain('λ 是影子价格。');
    expect(all).toContain('举一个实际案例');
    expect(all).not.toContain('SECRET_DERIVATION');
    expect(all).not.toContain('请给出公式推导');
    expect(all).not.toContain('OTHER_THREAD');
    // order: root conversation before the branch's own messages
    const turns = ctx.slice(1).map((m) => m.content);
    expect(turns).toEqual(['λ 的直观含义是什么？', 'λ 是影子价格。', '举一个实际案例', '工厂产能约束的例子。']);
    expect(ctx.slice(1).map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
  });

  it('a question about a whole card has what the card says and the words of the original behind it', async () => {
    const ws = createWorkspace('QA', 'ws_qa');
    const ask = async (payload: Partial<BoxPayloadMap['fold']>): Promise<string> => {
      const snap = emptySnapshot(ws);
      snap.boxes.push(
        createBox({ type: 'fold', workspaceId: ws.id, id: 'FOLD', payload: { title: '拉格朗日乘子法', status: 'ready', levels: { takeaway: '乘子是约束的价格', key: ['KKT'] }, ...payload } }),
        createBox({ type: 'qa', workspaceId: ws.id, id: 'QA', homeId: 'FOLD' }),
      );
      return (await buildQaBranchContext(none, snap, 'QA'))[0].content;
    };
    const paragraph = (text: string, pageNumber: number | null = 4) => ({ sourceParagraphIndex: 0, text, pageNumber });
    const context = await ask({ paragraphs: [paragraph('第四页的原文'), paragraph('第五页的原文', 5)] });
    for (const part of ['拉格朗日乘子法', '乘子是约束的价格', 'KKT', '第四页的原文', '第五页的原文']) expect(context).toContain(part);
    // cards of the user's own may have no original; a long one is cut
    expect(await ask({})).toContain('乘子是约束的价格');
    expect((await ask({ paragraphs: [paragraph('长'.repeat(50_000))] })).length).toBeLessThan(8000);
  });

  it('a question about words has them, and the card or the page they stand in', async () => {
    const inCard = (await buildQaBranchContext(none, branchingSnapshot(), 'QA-1'))[0].content;
    expect(inCard).toMatch(new RegExp(`Quoted passage.*拉格朗日乘子法.*\\n<<<\\n${QUOTE}\\n>>>`));
    expect(inCard).toContain('其余段落内容。');

    const storage = new InMemoryStorageAdapter();
    const paragraphs = [['两个特征值都大就是角点', 13], ['k 取 0.04', 13], ['第十四页', 14]].map(([text, pageNumber], index) => ({ index, text: text as string, pageNumber: pageNumber as number }));
    await storage.saveParsedDocument('src', { title: 'x', kind: 'pdf', images: [], pageCount: 20, paragraphs });
    const snap = emptySnapshot(createWorkspace('QA', 'ws_qa'));
    const page = { sourceId: 'src', page: 13, y: 0.4 };
    snap.boxes.push(
      createBox({ type: 'qa', workspaceId: 'ws_qa', id: 'Q', page, payload: { quote: { text: '特征值都大', sourceId: 'src', page: 13, rects: [] } } }),
      createBox({ type: 'qa', workspaceId: 'ws_qa', id: 'ABOUT THE ANSWER', page, payload: { parentQABoxId: 'Q', quote: { text: '行列式', boxId: 'Q', ranges: [] } } }),
    );
    const onPage = (await buildQaBranchContext(storage, snap, 'Q'))[0].content;
    for (const part of ['Quoted passage (from page 13):\n<<<\n特征值都大\n>>>', 'Page 13', 'k 取 0.04']) expect(onPage).toContain(part);
    expect(onPage).not.toContain('第十四页');
    const after = (await buildQaBranchContext(storage, snap, 'ABOUT THE ANSWER'))[0].content;
    for (const part of ['特征值都大', 'k 取 0.04', 'Later the student focused on this excerpt:\n<<<\n行列式\n>>>']) expect(after).toContain(part);
  });

  it('what is asked after a question about no words in particular is about the same', async () => {
    const snap = branchingSnapshot();
    snap.boxes.push(
      createBox({ type: 'qa', workspaceId: 'ws_qa', id: 'CARD', homeId: 'FOLD' }),
      createBox({ type: 'qa', workspaceId: 'ws_qa', id: 'AFTER', homeId: 'FOLD', payload: { parentQABoxId: 'CARD' } }),
    );
    for (const id of ['CARD', 'AFTER']) expect((await buildQaBranchContext(none, snap, id))[0].content).toContain('其余段落内容');
  });

  it('survives a parent cycle and throws NOT_FOUND for unknown boxes', async () => {
    const snap = branchingSnapshot();
    const qa1 = snap.boxes.find((b) => b.id === 'QA-1')!;
    if (qa1.type === 'qa') qa1.payload.parentQABoxId = 'QA-1B';
    await expect(buildQaBranchContext(none, snap, 'QA-1B')).resolves.toBeDefined();
    await expect(buildQaBranchContext(none, snap, 'nope')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('POST /api/workspaces/:id/qa/stream', () => {
  it('streams the strong-tier answer as delta events and ends with done', async () => {
    const storage = new InMemoryStorageAdapter([branchingSnapshot()]);
    const gateway = new FakeModelGateway().enqueue('Slater 条件保证强对偶。');
    const app = buildServer({ storage, gateway });
    const res = await app.inject({
      method: 'POST',
      url: '/api/workspaces/ws_qa/qa/stream',
      payload: { qaBoxId: 'QA-1B', question: '那不等式约束呢？' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    const events = res.body
      .split('\n\n')
      .filter((l) => l.startsWith('data: '))
      .map((l) => JSON.parse(l.slice(6)) as TextStreamEvent);
    const deltas = events.filter((e) => e.type === 'delta').map((e) => (e as { text: string }).text);
    expect(deltas.length).toBeGreaterThan(1);
    expect(deltas.join('')).toBe('Slater 条件保证强对偶。');
    expect(events.at(-1)).toEqual({ type: 'done', text: 'Slater 条件保证强对偶。' });

    const call = gateway.calls[0];
    expect(call.tier).toBe('strong');
    expect(call.messages.at(-1)).toEqual({ role: 'user', content: '那不等式约束呢？' });
    expect(JSON.stringify(call.messages)).not.toContain('SECRET_DERIVATION');
    await app.close();
  });

  it('sends an error event when the model fails, and 404 for an unknown box', async () => {
    const storage = new InMemoryStorageAdapter([branchingSnapshot()]);
    const gateway = new FakeModelGateway().enqueue(Object.assign(new Error('rate limited'), { code: 'MODEL_ERROR' }));
    const app = buildServer({ storage, gateway });
    const res = await app.inject({
      method: 'POST',
      url: '/api/workspaces/ws_qa/qa/stream',
      payload: { qaBoxId: 'QA-1', question: 'q' },
    });
    const last = res.body.trim().split('\n\n').at(-1)!;
    expect(JSON.parse(last.slice(6))).toEqual({ type: 'error', code: 'MODEL_ERROR', message: 'rate limited' });

    const missing = await app.inject({
      method: 'POST',
      url: '/api/workspaces/ws_qa/qa/stream',
      payload: { qaBoxId: 'nope', question: 'q' },
    });
    expect(missing.statusCode).toBe(404);
    const bad = await app.inject({ method: 'POST', url: '/api/workspaces/ws_qa/qa/stream', payload: { qaBoxId: 'QA-1' } });
    expect(bad.statusCode).toBe(400);
    await app.close();
  });
});
