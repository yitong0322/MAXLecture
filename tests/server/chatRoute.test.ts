// POST /api/chat/stream: one line for questions and for changes of the canvas; the model tells them apart.
import { describe, expect, it } from 'vitest';
import { buildServer } from '../../src/server/index';
import { CLASSIFY_SYSTEM_PROMPT, EDIT_SYSTEM_PROMPT } from '../../src/server/pipeline/chatService';
import { MEMORY_CHARS } from '../../src/server/pipeline/memory';
import type { ChatStreamEvent } from '../../src/shared/ask';
import { briefOf } from '../../src/shared/edits';
import type { GenerateTextRequest, ParsedParagraph } from '../../src/shared/types';
import { FakeModelGateway, InMemoryStorageAdapter } from '../helpers';
import { cardId, makeLecture } from '../helpers/lecture';

const paragraphs = (...rows: Array<[number, string]>): ParsedParagraph[] => rows.map(([pageNumber, text], index) => ({ index, text, pageNumber }));

async function lecture() {
  const snapshot = makeLecture({ tree: [{ title: '引言', pages: [1, 1] }, { title: '梯度下降', pages: [2, 2] }] });
  const storage = new InMemoryStorageAdapter([snapshot]);
  await storage.saveParsedDocument('src', { title: 'lecture', kind: 'pdf', pageCount: 2, images: [], paragraphs: paragraphs([1, '这门课讲机器学习。'], [2, '梯度下降沿负梯度方向更新参数。']) });
  return { storage, snapshot };
}
const whole = { documentIds: ['ws_lecture'], sectionId: null };
const eventsOf = (body: string) =>
  body
    .split('\n\n')
    .filter((l) => l.startsWith('data: '))
    .map((l) => JSON.parse(l.slice(6)) as ChatStreamEvent);

/** The fast model says what kind of message it is; the strong one answers or plans. */
const model = (kind: string, strong: string) => (req: GenerateTextRequest) => (req.tier === 'fast' ? `{"kind": "${kind}"}` : strong);

describe('POST /api/chat/stream', () => {
  it('a question is answered as 问 AI answers it, with the excerpts first', async () => {
    const { storage, snapshot } = await lecture();
    const gateway = new FakeModelGateway().respondWith(model('ask', '梯度下降沿负梯度方向更新参数。[2]'));
    const app = buildServer({ storage, gateway });
    const canvas = briefOf(snapshot, { picked: [], words: null });
    const res = await app.inject({ method: 'POST', url: '/api/chat/stream', payload: { question: '梯度下降是什么？', scope: whole, canvas } });
    const events = eventsOf(res.body);
    // the steps the chat shows: told apart as a question, then the pages, then the answer as it is written
    expect(events[0]).toEqual({ type: 'asking' });
    expect(events[1]).toMatchObject({ type: 'excerpts' });
    expect(events.at(-1)).toEqual({ type: 'done', text: '梯度下降沿负梯度方向更新参数。[2]' });
    expect(gateway.calls[0]).toMatchObject({ tier: 'fast', system: CLASSIFY_SYSTEM_PROMPT });
    await app.close();
  });

  it('a message that asks to change the canvas gets what to do, checked against the canvas it was shown', async () => {
    const { storage, snapshot } = await lecture();
    const plan = JSON.stringify({
      reply: '加了一张例子卡片，连到梯度下降。',
      ops: [
        { op: 'add_card', ref: 'n1', title: '例子', in: null },
        { op: 'link', from: 'n1', to: cardId('梯度下降'), kind: 'example' },
        { op: 'delete', id: 'box_somewhere_else' },
      ],
    });
    const gateway = new FakeModelGateway().respondWith(model('edit', plan));
    const app = buildServer({ storage, gateway });
    const canvas = briefOf(snapshot, { picked: [cardId('梯度下降')], words: null });
    const res = await app.inject({ method: 'POST', url: '/api/chat/stream', payload: { question: '给这张卡片加一个例子', scope: whole, canvas } });
    const events = eventsOf(res.body);
    expect(events.map((e) => e.type)).toEqual(['editing', 'edit', 'done']);
    expect(events[1]).toMatchObject({
      reply: '加了一张例子卡片，连到梯度下降。',
      ops: [{ op: 'add_card' }, { op: 'link' }],
      refused: [{ index: 2, op: 'delete', why: 'unknown', id: 'box_somewhere_else' }],
    });
    const strong = gateway.calls.find((c) => c.tier === 'strong')!;
    expect(strong.messages[0]).toMatchObject({ role: 'system' });
    expect(strong.messages[0].content.startsWith(EDIT_SYSTEM_PROMPT)).toBe(true);
    const asked = strong.messages.at(-1)!.content;
    expect(asked).toContain(`C [${cardId('梯度下降')}] "梯度下降"`);
    expect(asked).toContain(`Picked: [${cardId('梯度下降')}]`);
    expect(asked.trim().endsWith('给这张卡片加一个例子')).toBe(true);
    await app.close();
  });

  it('where the kind cannot be told, it is a question', async () => {
    const { storage, snapshot } = await lecture();
    const gateway = new FakeModelGateway().enqueue(new Error('down'), '答。[1]');
    const app = buildServer({ storage, gateway });
    const res = await app.inject({ method: 'POST', url: '/api/chat/stream', payload: { question: '讲什么？', scope: whole, canvas: briefOf(snapshot, { picked: [], words: null }) } });
    expect(eventsOf(res.body).at(-1)).toEqual({ type: 'done', text: '答。[1]' });
    await app.close();
  });

  it('a plan that cannot be read is an error; so is a question where there is nothing to ask about', async () => {
    const { storage, snapshot } = await lecture();
    const canvas = briefOf(snapshot, { picked: [], words: null });
    const app = buildServer({ storage, gateway: new FakeModelGateway().respondWith(model('edit', 'sorry, no JSON here')) });
    const bad = eventsOf((await app.inject({ method: 'POST', url: '/api/chat/stream', payload: { question: '删掉重复的卡片', scope: whole, canvas } })).body);
    expect(bad.map((e) => e.type)).toEqual(['editing', 'error']);
    // in words the student can act on, not the parser's
    expect(bad[1]).toMatchObject({ message: 'AI 这次没有给出能执行的改动，可以重试。' });
    await app.close();

    const app2 = buildServer({ storage, gateway: new FakeModelGateway().respondWith(model('ask', '答。')) });
    const none = eventsOf((await app2.inject({ method: 'POST', url: '/api/chat/stream', payload: { question: '讲什么？', scope: null, canvas } })).body);
    expect(none.at(-1)).toMatchObject({ type: 'error' });
    await app2.close();
  });

  it('remembers the conversation: earlier turns go to the model, the oldest left out past what the model is given', async () => {
    const { storage, snapshot } = await lecture();
    const gateway = new FakeModelGateway().respondWith(model('ask', '答。[1]'));
    const app = buildServer({ storage, gateway });
    const canvas = briefOf(snapshot, { picked: [], words: null });
    const long = 'x'.repeat(7000);
    const before = Array.from({ length: 6 }, (_, i) => ({ question: `第 ${i + 1} 问`, answer: `回答 ${i + 1} ${long}` }));
    await app.inject({ method: 'POST', url: '/api/chat/stream', payload: { question: '接着说', scope: whole, canvas, before } });
    const asked = gateway.calls.find((c) => c.tier === 'strong')!.messages.at(-1)!.content;
    expect(asked).toContain('第 6 问');
    expect(asked).toContain('第 4 问');
    expect(asked).not.toContain('第 3 问');
    expect(asked.length).toBeLessThan(MEMORY_CHARS + 4000);
    await app.close();
  });

  it('400 for a message that is not one, or without the canvas', async () => {
    const { storage, snapshot } = await lecture();
    const app = buildServer({ storage, gateway: new FakeModelGateway() });
    const canvas = briefOf(snapshot, { picked: [], words: null });
    for (const payload of [{ question: ' ', scope: whole, canvas }, { question: 'q', scope: whole }]) {
      expect((await app.inject({ method: 'POST', url: '/api/chat/stream', payload })).statusCode).toBe(400);
    }
    await app.close();
  });
});
