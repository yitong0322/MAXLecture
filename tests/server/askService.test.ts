import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BackupService } from '../../src/server/backup/backupService';
import { buildServer } from '../../src/server/index';
import { ASK_SYSTEM_PROMPT, askMaterial, PICK_LECTURES_SYSTEM_PROMPT, PICK_SYSTEM_PROMPT, excerptsFor, streamAskAnswer, type AskLimits } from '../../src/server/pipeline/askService';
import { apiPaths } from '../../src/shared/api';
import { citedOnly, readAnswer, sourcesOf, type AskExcerpt, type AskStreamEvent } from '../../src/shared/ask';
import { createWorkspace, emptySnapshot } from '../../src/shared/factories';
import type { GenerateTextRequest, ParsedParagraph } from '../../src/shared/types';
import { writingRules } from '../../src/server/pipeline/language';
import { setLanguage } from '../../src/shared/i18n';
import { termsOf } from '../../src/shared/terms';
import { FakeModelGateway, InMemoryStorageAdapter } from '../helpers';
import { lectureOf } from '../helpers/course';
import { cardId, makeLecture, nodeId } from '../helpers/lecture';

/** Paragraphs of the file: `[page, text]`, numbered as they come. */
const paragraphs = (...rows: Array<[number | null, string]>): ParsedParagraph[] => rows.map(([pageNumber, text], index) => ({ index, text, pageNumber }));

/** The lecture of tests/helpers/lecture with its file read: cards 引言 (P.1–2), 梯度下降 (P.3–4) under 优化, 正则化 (P.5). */
async function lecture(rows: ParsedParagraph[] = paragraphs([1, '这门课讲机器学习。'], [2, '课程安排。'], [3, '梯度下降沿负梯度方向更新参数。'], [4, '学习率太大会发散。'], [5, '正则化防止过拟合。'])) {
  const snapshot = makeLecture({
    tree: [{ title: '引言', pages: [1, 2] }, { title: '优化', kids: [{ title: '梯度下降', pages: [3, 4] }] }, { title: '正则化', pages: [5, 5] }],
  });
  const storage = new InMemoryStorageAdapter([snapshot]);
  await storage.saveParsedDocument('src', { title: 'lecture', kind: 'pdf', pageCount: 5, images: [], paragraphs: rows });
  return { snapshot, storage };
}

const whole = { documentIds: ['ws_lecture'], sectionId: null };
const texts = (excerpts: AskExcerpt[]) => excerpts.map((e) => e.text);

describe('what a question about a lecture is answered from', () => {
  it('the words read off its scanned pages too, cited by their page like any other', async () => {
    const read: ParsedParagraph[] = [
      { index: 0, text: '这门课讲机器学习。', pageNumber: 1 },
      { index: 1, text: '学习率太大会发散。', pageNumber: 4, recognized: true },
      { index: 2, text: '学习率太小收敛很慢。', pageNumber: 4, recognized: true },
    ];
    const { storage } = await lecture(read);
    const { excerpts } = await askMaterial(storage, whole);
    expect(excerpts.filter((e) => e.page === 4).map((e) => e.text)).toEqual(['学习率太大会发散。', '学习率太小收敛很慢。']);
    const said = `学习率太大会发散。[${excerpts.findIndex((e) => e.text === '学习率太大会发散。') + 1}]`;
    const answer = citedOnly({ excerpts, ...readAnswer(said, excerpts.length) });
    expect(sourcesOf(answer.said[0].from, answer)).toEqual([expect.objectContaining({ label: 'P.4' })]);
  });

  it('its words page by page, with the card each is in', async () => {
    const { storage } = await lecture();
    const { excerpts } = await askMaterial(storage, whole);
    expect(excerpts.map(({ page, cardId: card }) => [page, card])).toEqual([[1, cardId('引言')], [2, cardId('引言')], [3, cardId('梯度下降')], [4, cardId('梯度下降')], [5, cardId('正则化')]]);
    expect(excerpts[2]).toEqual({ documentId: 'ws_lecture', sourceId: 'src', page: 3, cardId: cardId('梯度下降'), text: '梯度下降沿负梯度方向更新参数。' });
  });

  it('a long paragraph in pieces that end where its sentences do; nothing for empty ones', async () => {
    const long = Array.from({ length: 30 }, (_, i) => `第 ${i} 句讲的是同一件事的一个方面。`).join('');
    const { storage } = await lecture(paragraphs([1, long], [2, '   '], [3, '短的。']));
    const { excerpts } = await askMaterial(storage, whole);
    const pieces = excerpts.filter((e) => e.page === 1);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.map((e) => e.text).join('')).toBe(long);
    for (const e of pieces) expect(e.text.endsWith('。')).toBe(true);
    expect(texts(excerpts)).not.toContain('');
    expect(excerpts.at(-1)!.text).toBe('短的。');
  });

  it('a sentence at a time, or a point of a list, so that an answer names the line that says it', async () => {
    const { storage } = await lecture(
      paragraphs(
        [1, '把过去的梯度累加成速度：v ← βv + ∇L。在一致的方向上越走越快。β 通常取 0.9。'],
        [2, 'Momentum adds past gradients, e.g. by a decay of 0.9. It is faster, see Fig. 3 of Sutskever et al. for the proof. Nice!'],
        [3, '• SGD uses a mini-batch • Adam scales each step'],
        [4, '1. p(y|x; θ) is the model'],
      ),
    );
    expect(texts((await askMaterial(storage, whole)).excerpts)).toEqual([
      '把过去的梯度累加成速度：v ← βv + ∇L。',
      '在一致的方向上越走越快。',
      'β 通常取 0.9。',
      'Momentum adds past gradients, e.g. by a decay of 0.9.',
      'It is faster, see Fig. 3 of Sutskever et al. for the proof.',
      'Nice!',
      '• SGD uses a mini-batch',
      '• Adam scales each step',
      '1. p(y|x; θ) is the model',
    ]);
  });

  it('only the part under a section of the framework, where it was narrowed to one', async () => {
    const { storage } = await lecture();
    expect(texts((await askMaterial(storage, { ...whole, sectionId: nodeId('优化') })).excerpts)).toEqual(['梯度下降沿负梯度方向更新参数。', '学习率太大会发散。']);
    expect(texts((await askMaterial(storage, { ...whole, sectionId: nodeId('正则化') })).excerpts)).toEqual(['正则化防止过拟合。']);
    // a section that is not there any more: all of it
    expect((await askMaterial(storage, { ...whole, sectionId: 'gone' })).excerpts).toHaveLength(5);
  });

  it('what the cards say where the file was not read, without pages where it has none', async () => {
    const snapshot = makeLecture({ kind: 'docx', pageCount: null, tree: [{ title: '笔记', text: ['第一段。', '第二段。'] }] });
    const { excerpts } = await askMaterial(new InMemoryStorageAdapter([snapshot]), whole);
    expect(excerpts).toEqual([
      { documentId: 'ws_lecture', sourceId: 'src', page: null, cardId: cardId('笔记'), text: '第一段。' },
      { documentId: 'ws_lecture', sourceId: 'src', page: null, cardId: cardId('笔记'), text: '第二段。' },
    ]);
  });

  it('of several lectures, each in its turn; none that are not there', async () => {
    const { storage } = await lecture();
    const other = emptySnapshot(createWorkspace('第二讲', 'ws_two'));
    await storage.saveWorkspaceSnapshot(other);
    await storage.saveSourceDocument({ ...makeLecture({ tree: [] }).sources[0], id: 'src2', workspaceId: 'ws_two' });
    await storage.saveParsedDocument('src2', { title: 'two', kind: 'pdf', pageCount: 1, images: [], paragraphs: paragraphs([1, '第二讲的内容。']) });
    const { excerpts, lectures } = await askMaterial(storage, { documentIds: ['ws_two', 'gone', 'ws_lecture'], sectionId: null });
    expect(lectures.map((l) => l.title)).toEqual(['第二讲', '课件']);
    expect(excerpts[0]).toMatchObject({ documentId: 'ws_two', sourceId: 'src2', page: 1, text: '第二讲的内容。' });
    expect(excerpts).toHaveLength(6);
    expect([excerpts[0].lecture, excerpts[1].lecture]).toEqual([1, 3]);
    await expect(askMaterial(storage, { documentIds: ['gone'], sectionId: null })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('a lecture too long to give the model all of it', () => {
  /** 40 pages of 30 sentences; page 23 is the one about momentum. */
  async function longLecture() {
    const rows = paragraphs(
      ...Array.from({ length: 40 }, (_, i): [number, string] => [
        i + 1,
        i + 1 === 23 ? 'Momentum 动量法把过去的梯度累加起来，越过平坦区域。' : Array.from({ length: 30 }, (_, j) => `第 ${i + 1} 页第 ${j} 句讲的是别的内容。`).join(''),
      ]),
    );
    return lecture(rows);
  }
  const small: AskLimits = { whole: 2000, picked: 600 };
  const fast = (calls: GenerateTextRequest[]) => calls.filter((c) => c.tier === 'fast');

  it('all of it where it fits, without looking for pages first', async () => {
    const { storage } = await lecture();
    const gateway = new FakeModelGateway();
    const material = await askMaterial(storage, whole);
    let picking = false;
    expect(await excerptsFor({ gateway }, material, { question: '梯度下降是什么？' }, () => (picking = true))).toEqual(material.excerpts);
    expect(picking).toBe(false);
    expect(gateway.calls).toHaveLength(0);
  });

  it('the pages the fast model picks from a list of all pages, and those with the words of the question', async () => {
    const { storage } = await longLecture();
    const material = await askMaterial(storage, whole);
    const gateway = new FakeModelGateway().enqueue('{"pages": [23]}');
    let picking = false;
    const picked = await excerptsFor({ gateway }, material, { question: '什么是 momentum？' }, () => (picking = true), small);
    expect(picking).toBe(true);
    expect(fast(gateway.calls)).toHaveLength(1);
    const index = gateway.calls[0].messages.at(-1)!.content;
    expect(index).toContain('什么是 momentum？');
    expect(index).toContain('#23 P.23');
    expect(index).toContain('#40 P.40');
    expect(picked.map((e) => e.page)).toContain(23);
    expect(picked.map((e) => e.page)).toEqual([...picked.map((e) => e.page)].sort((a, b) => a! - b!));
    // what fits: the page picked and one beside it
    expect([...new Set(picked.map((e) => e.page))]).toEqual([22, 23]);
  });

  it('only those with the words of the question where the model cannot pick; never fails for being long', async () => {
    const { storage } = await longLecture();
    const material = await askMaterial(storage, whole);
    for (const reply of [new Error('rate limited'), 'no json here']) {
      const gateway = new FakeModelGateway().enqueue(reply);
      const picked = await excerptsFor({ gateway }, material, { question: 'Momentum 是什么？' }, () => {}, small);
      expect(picked[0].page).toBe(23);
    }
    const gateway = new FakeModelGateway().enqueue('{"pages": []}');
    const nothing = await excerptsFor({ gateway }, material, { question: '完全无关' }, () => {}, small);
    expect(nothing.length).toBeGreaterThan(0);
  });

  it('the words of a file that writes some characters with their radical signs (⼤ for 大, as PDFs made on a Mac do) are the same words', () => {
    expect(termsOf('学习率太⼤会⽅向不对')).toEqual(termsOf('学习率太大会方向不对'));
    expect(termsOf('ＳＧＤ　与 Ｍｏｍｅｎｔｕｍ')).toEqual(termsOf('SGD 与 Momentum'));
  });

  it('a question after another is looked for with the one before', async () => {
    const { storage } = await longLecture();
    const material = await askMaterial(storage, whole);
    const gateway = new FakeModelGateway().enqueue(new Error('down'));
    const picked = await excerptsFor({ gateway }, material, { question: '它有什么缺点？', before: [{ question: 'momentum 是什么？', answer: '...' }] }, () => {}, small);
    expect(picked.map((e) => e.page)).toContain(23);
  });
});

describe('a whole course', () => {
  /** Eleven lectures of 60 pages; lecture 5 has page 14 about momentum, lecture 9 page 2 about kernels. */
  async function course() {
    const storage = new InMemoryStorageAdapter([]);
    const ids = Array.from({ length: 11 }, (_, i) => `ws_${i + 1}`);
    for (const [i, id] of ids.entries()) {
      await storage.saveWorkspaceSnapshot(lectureOf(id, { title: i === 4 ? 'Optimisation' : `Topic ${i + 1}`, tree: [{ title: `Chapter ${i + 1}`, kids: [{ title: `card ${i + 1}`, pages: [1, 30] }] }, { title: `Rest ${i + 1}`, pages: [31, 60] }] }));
      const page = (p: number) => (i === 4 && p === 14 ? 'Momentum adds up past gradients.' : i === 8 && p === 2 ? 'Kernels measure similarity.' : `Filler ${p} of some other matter. `.repeat(8));
      await storage.saveParsedDocument(`src ${id}`, { title: id, kind: 'pdf', pageCount: 60, images: [], paragraphs: paragraphs(...Array.from({ length: 60 }, (_, p): [number, string] => [p + 1, page(p + 1)])) });
    }
    return { storage, ids, scope: { documentIds: ids, sectionId: null, lectures: ids } };
  }
  const pick = (gateway: FakeModelGateway, material: Awaited<ReturnType<typeof askMaterial>>, question: string) => excerptsFor({ gateway }, material, { question }, () => {});
  const where = (excerpts: AskExcerpt[]) => new Set(excerpts.map((e) => `${e.lecture} P.${e.page}`));

  it('its lectures are looked for first, then the pages of those', async () => {
    const { storage, scope } = await course();
    const material = await askMaterial(storage, scope);
    const gateway = new FakeModelGateway().enqueue('{"lectures": [5]}').enqueue('{"pages": [14]}');
    const picked = await pick(gateway, material, 'What is momentum?');
    const [lectures, pages] = gateway.calls.map((c) => c.messages.at(-1)!.content);
    expect(gateway.calls.map((c) => c.system)).toEqual([PICK_LECTURES_SYSTEM_PROMPT, PICK_SYSTEM_PROMPT]);
    expect(lectures).toContain('#5 Optimisation: Chapter 5; Rest 5');
    expect(lectures).toContain('#11 Topic 11');
    expect(pages).toContain('Lecture 5 P.14');
    expect(pages).not.toContain('Lecture 1 P.');
    expect(where(picked)).toContain('5 P.14');
  });

  it('never fails for being long: by the words of the question where the model cannot pick, or picks the wrong lecture', async () => {
    const { storage, scope } = await course();
    const material = await askMaterial(storage, scope);
    expect(where(await pick(new FakeModelGateway().enqueue(new Error('down')).enqueue(new Error('down')), material, 'What is momentum?'))).toContain('5 P.14');
    expect(where(await pick(new FakeModelGateway().enqueue('{"lectures": [2]}').enqueue('{"pages": []}'), material, 'What are kernels?'))).toContain('9 P.2');
    expect((await pick(new FakeModelGateway().enqueue('no').enqueue('no'), material, '完全无关')).length).toBeGreaterThan(0);
  });

  it('a question about all of it has something of every lecture', async () => {
    const { storage, scope } = await course();
    const gateway = new FakeModelGateway().enqueue(JSON.stringify({ lectures: scope.documentIds.map((_, i) => i + 1) }));
    const picked = await pick(gateway, await askMaterial(storage, scope), '这门课讲了什么？');
    expect(gateway.calls).toHaveLength(1);
    expect(new Set(picked.map((e) => e.lecture)).size).toBe(11);
  });

  it('a part of it: one lecture, or a section of one, with the number the lecture has in the course', async () => {
    const { storage, scope } = await course();
    const one = await askMaterial(storage, { ...scope, documentIds: ['ws_5'], sectionId: 'ws_5' });
    expect(one.excerpts.at(-1)).toMatchObject({ documentId: 'ws_5', lecture: 5, page: 60 });
    const part = await askMaterial(storage, { ...scope, documentIds: ['ws_5'], sectionId: nodeId('Chapter 5') });
    expect(part.excerpts.at(-1)).toMatchObject({ lecture: 5, page: 30 });
    const gateway = new FakeModelGateway().enqueue('ok');
    for await (const _ of await streamAskAnswer({ gateway }, part.excerpts.slice(0, 1), part.lectures, { question: '?' })) void _;
    expect(gateway.calls[0].messages.at(-1)!.content).toContain('=== Lecture 5: "Optimisation" ===');
  });
});

describe('the answer', () => {
  afterEach(() => setLanguage('zh'));

  it('is written by the strong model from the numbered excerpts, page by page, in the language of the settings', async () => {
    const { storage } = await lecture();
    const material = await askMaterial(storage, whole);
    const gateway = new FakeModelGateway().enqueue('梯度下降沿负梯度方向更新参数。[3]');
    const stream = await streamAskAnswer({ gateway }, material.excerpts, material.lectures, { question: '梯度下降是什么？', before: [{ question: '这门课讲什么？', answer: '机器学习。' }] });
    let text = '';
    for await (const delta of stream) text += delta;
    expect(text).toBe('梯度下降沿负梯度方向更新参数。[3]');
    const [call] = gateway.calls;
    expect(call.tier).toBe('strong');
    const system = call.messages[0].content;
    expect(call.messages[0].role).toBe('system');
    expect(system).toContain('<outside>');
    expect(system).toBe(`${ASK_SYSTEM_PROMPT}\n\n${writingRules('zh')}`);
    const asked = call.messages.at(-1)!.content;
    expect(asked).toContain('--- P.3 · 梯度下降 ---\n[3] 梯度下降沿负梯度方向更新参数。\n--- P.4 · 梯度下降 ---\n[4] 学习率太大会发散。');
    expect(asked).toContain('这门课讲什么？');
    expect(asked).toContain('机器学习。');
    expect(asked.trim().endsWith('梯度下降是什么？')).toBe(true);
  });

  it('in English where that is the language chosen', async () => {
    const { storage } = await lecture();
    const material = await askMaterial(storage, whole);
    const gateway = new FakeModelGateway();
    setLanguage('en');
    for await (const _ of await streamAskAnswer({ gateway }, material.excerpts, material.lectures, { question: 'What is it?' })) void _;
    expect(gateway.calls[0].messages[0].content).toBe(`${ASK_SYSTEM_PROMPT}\n\n${writingRules('en')}`);
  });

  it('never asks for the lecture in another language than it is in', () => {
    expect(ASK_SYSTEM_PROMPT).not.toMatch(/same language|language of the (question|lecture)/i);
  });
});

const eventsOf = (body: string) =>
  body
    .split('\n\n')
    .filter((l) => l.startsWith('data: '))
    .map((l) => JSON.parse(l.slice(6)) as AskStreamEvent);

describe('POST /api/ask/stream', () => {
  it('sends what the answer is made from, then the answer as it comes', async () => {
    const { storage } = await lecture();
    const gateway = new FakeModelGateway().enqueue('学习率太大会发散。[4]');
    const app = buildServer({ storage, gateway });
    const res = await app.inject({ method: 'POST', url: '/api/ask/stream', payload: { question: '学习率太大会怎样？', scope: whole } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    const events = eventsOf(res.body);
    expect(events[0]).toMatchObject({ type: 'excerpts' });
    expect((events[0] as { excerpts: AskExcerpt[] }).excerpts).toHaveLength(5);
    expect(events.filter((e) => e.type === 'delta').length).toBeGreaterThan(1);
    expect(events.at(-1)).toEqual({ type: 'done', text: '学习率太大会发散。[4]' });
    await app.close();
  });

  it('answers in the language of the settings, whatever the request says', async () => {
    const { storage } = await lecture();
    const gateway = new FakeModelGateway().enqueue('It diverges.[4]');
    const app = buildServer({ storage, gateway });
    setLanguage('en');
    try {
      await app.inject({ method: 'POST', url: '/api/ask/stream', payload: { question: 'What if it is too large?', scope: whole, language: 'zh' } });
      expect(gateway.calls[0].messages[0].content.endsWith(writingRules('en'))).toBe(true);
    } finally {
      setLanguage('zh');
      await app.close();
    }
  });

  it('is under way while it answers: a backup is not restored meanwhile, and is once it is done', async () => {
    const { storage } = await lecture();
    let finish: (() => void) | undefined;
    const gateway = new FakeModelGateway().respondWith(() => new Promise<string>((resolve) => (finish = () => resolve('学习率太大会发散。[4]'))));
    const restored: string[] = [];
    const backups = { restoring: false, writing: 0, restore: async (id: string) => (restored.push(id), { restored: id }) } as unknown as BackupService;
    const app = buildServer({ storage, gateway, backups });
    try {
      const answering = app.inject({ method: 'POST', url: '/api/ask/stream', payload: { question: '学习率太大会怎样？', scope: whole } });
      await vi.waitFor(() => expect(finish).toBeDefined());
      const refused = await app.inject({ method: 'POST', url: apiPaths.backupRestore('2026-12-20 08.00.00') });
      expect(refused.statusCode).toBe(409);
      expect(refused.json()).toMatchObject({ error: { code: 'BUSY' } });
      finish!();
      expect(eventsOf((await answering).body).at(-1)).toEqual({ type: 'done', text: '学习率太大会发散。[4]' });
      expect((await app.inject({ method: 'POST', url: apiPaths.backupRestore('2026-12-20 08.00.00') })).statusCode).toBe(200);
      expect(restored).toEqual(['2026-12-20 08.00.00']);
    } finally {
      await app.close();
    }
  });

  it('says that it looks for the pages first where the lecture is long', async () => {
    const long = paragraphs(...Array.from({ length: 80 }, (_, i): [number, string] => [i + 1, '很长的一页。'.repeat(80)]));
    const { storage } = await lecture(long);
    const gateway = new FakeModelGateway().respondWith((req) => (req.tier === 'fast' ? '{"pages": [7]}' : '答。[1]'));
    const app = buildServer({ storage, gateway });
    const res = await app.inject({ method: 'POST', url: '/api/ask/stream', payload: { question: '第七页讲什么？', scope: whole } });
    const events = eventsOf(res.body);
    expect(events.map((e) => e.type).slice(0, 2)).toEqual(['picking', 'excerpts']);
    expect((events[1] as { excerpts: AskExcerpt[] }).excerpts.map((e) => e.page)).toContain(7);
    expect(events.at(-1)).toEqual({ type: 'done', text: '答。[1]' });
    await app.close();
  });

  it('an error event when the model fails; 404 for a lecture that is not there; 400 for a question that is not one', async () => {
    const { storage } = await lecture();
    const gateway = new FakeModelGateway().enqueue(Object.assign(new Error('rate limited'), { code: 'MODEL_ERROR' }));
    const app = buildServer({ storage, gateway });
    const res = await app.inject({ method: 'POST', url: '/api/ask/stream', payload: { question: 'q', scope: whole } });
    expect(eventsOf(res.body).at(-1)).toEqual({ type: 'error', code: 'MODEL_ERROR', message: 'rate limited' });
    const missing = await app.inject({ method: 'POST', url: '/api/ask/stream', payload: { question: 'q', scope: { documentIds: ['gone'], sectionId: null } } });
    expect(missing.statusCode).toBe(404);
    for (const payload of [{ scope: whole }, { question: ' ', scope: whole }, { question: 'q', scope: { documentIds: [], sectionId: null } }]) {
      expect((await app.inject({ method: 'POST', url: '/api/ask/stream', payload })).statusCode).toBe(400);
    }
    await app.close();
  });
});
