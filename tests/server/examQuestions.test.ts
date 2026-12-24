// A file of questions: told from a lecture, and taken apart into its questions with their own words.
import { describe, expect, it } from 'vitest';
import { examIn, piecesOf, questionsIn } from '../../src/server/pipeline/examQuestions';
import type { ParsedDocument, ParsedParagraph } from '../../src/shared/types';
import { FakeModelGateway } from '../helpers';

const paragraphs = (...texts: Array<[string, number]>): ParsedParagraph[] => texts.map(([text, pageNumber], index) => ({ index, text, pageNumber }));
const paper: ParsedDocument = {
  title: 'final2023',
  kind: 'pdf',
  pageCount: 2,
  images: [{ pageNumber: 2, crop: { x: 0, y: 0, w: 1, h: 1 }, size: { w: 10, h: 10 } }],
  paragraphs: paragraphs(
    ['Final Examination, Fall 2023. Time allowed: 90 minutes.', 1],
    ['1. A Gaussian filter with σ = 1.5 is applied. (a) Why must the weights add up to 1? (b) It is applied twice. What is the result?', 1],
    ['2. Compare Sobel with a finite difference.', 2],
    ['Give a reason.', 2],
  ),
};
const exam = { year: '2023', name: '期末' };
const ids = { workspaceId: 'ws', sourceId: 'src' };
const q = (number: string, range: [number, number], more: object = {}) => ({ number, title: `t${number}`, asks: `asks ${number}`, range, ...more });

describe('whether a file is a paper', () => {
  it('asks with its name and its beginning, and takes the year and the name of the exam', async () => {
    const gateway = new FakeModelGateway().enqueue('{"kind":"exam","year":2023,"name":" 期末 "}');
    expect(await examIn(gateway, paper, 'final2023.pdf')).toEqual(exam);
    expect(gateway.calls[0].messages[0].content).toContain('final2023.pdf');
    expect(gateway.calls[0].messages[0].content).toContain('Time allowed');
    expect(gateway.calls[0].tier).toBe('fast');
  });

  it('a lecture is none; one the user says is a paper is, whatever the model thinks', async () => {
    expect(await examIn(new FakeModelGateway().enqueue('{"kind":"lecture","year":null,"name":null}'), paper, 'x.pdf')).toBeNull();
    expect(await examIn(new FakeModelGateway().enqueue('{"kind":"lecture"}'), paper, 'x.pdf', { known: true })).toEqual({ year: null, name: '' });
  });
});

describe('the paragraphs cut before every number', () => {
  const cut = (text: string) => piecesOf(paragraphs([text, 1])).map((p) => text.slice(p.start, p.end).trim());
  it('finds questions and parts inside one paragraph', () => {
    expect(cut(paper.paragraphs[1].text)).toEqual(['1. A Gaussian filter with σ = 1.5 is applied.', '(a) Why must the weights add up to 1?', '(b) It is applied twice. What is the result?']);
    expect(cut('Question 2 Say why. ii) Show it.')).toEqual(['Question 2 Say why.', 'ii) Show it.']);
    expect(cut('第3题 证明它。 （1）先证 （2）再证')).toEqual(['第3题 证明它。', '（1）先证', '（2）再证']);
    expect(cut('一、 选择题 二、 填空题')).toEqual(['一、 选择题', '二、 填空题']);
  });
  it('finds them where Chinese lines follow each other without a space', () => {
    expect(cut('时间 120 分钟，闭卷。1. (10 分) 说明为什么。2. (20 分) 设 f(x)=½ax²，a>0。(a) 写出更新式。(b) 求范围。')).toEqual(['时间 120 分钟，闭卷。', '1. (10 分) 说明为什么。', '2. (20 分) 设 f(x)=½ax²，a>0。', '(a) 写出更新式。', '(b) 求范围。']);
    expect(cut('一、选择题1. 选哪个？二、填空题2．填空（1）先证（2）再证第3题 证明')).toEqual(['一、选择题', '1. 选哪个？', '二、填空题', '2．填空', '（1）先证', '（2）再证', '第3题 证明']);
    expect(cut('证明解唯一、有界，其中 g（x）=3.5。')).toEqual(['证明解唯一、有界，其中 g（x）=3.5。']);
  });
  it('leaves numbers alone that number nothing', () => {
    expect(cut('The value is 3.5 and f(x) = 2.')).toEqual(['The value is 3.5 and f(x) = 2.']);
  });
});

describe('its questions', () => {
  it('are sections with parts in them, each a card with its own words, its page and where it is from', async () => {
    const gateway = new FakeModelGateway().enqueue(JSON.stringify({ questions: [q('1.', [1, 3], { parts: [q('(a)', [2, 2]), q('b)', [3, 3])] }), q('Question 2', [4, 5])] }));
    const { treeNodes, boxes } = await questionsIn(gateway, paper, exam, ids);
    expect(treeNodes.map((n) => [n.title, treeNodes.find((p) => p.id === n.parentId)?.title ?? null, n.order])).toEqual([['Q1 t1.', null, 0], ['Q1(a) t(a)', 'Q1 t1.', 0], ['Q1(b) tb)', 'Q1 t1.', 1], ['Q2 tQuestion 2', null, 1]]);
    expect(boxes.map((b) => [b.payload.question, b.payload.paragraphs.map((p) => p.text), b.payload.paragraphs[0].pageNumber])).toEqual([
      [{ year: '2023', exam: '期末', number: '1' }, ['1. A Gaussian filter with σ = 1.5 is applied.'], 1],
      [{ year: '2023', exam: '期末', number: '1(a)' }, ['(a) Why must the weights add up to 1?'], 1],
      [{ year: '2023', exam: '期末', number: '1(b)' }, ['(b) It is applied twice. What is the result?'], 1],
      [{ year: '2023', exam: '期末', number: '2' }, ['2. Compare Sobel with a finite difference.', 'Give a reason.'], 2],
    ]);
    expect(boxes.every((b) => b.payload.status === 'ready' && b.payload.sourceId === 'src')).toBe(true);
    expect(boxes[0].payload.levels.takeaway).toBe('asks 1.');
    expect(boxes[3].payload.figures).toHaveLength(1);
  });

  it('a question not taken apart has its paragraph as it was, and what is in no question is in no card', async () => {
    const gateway = new FakeModelGateway().enqueue(JSON.stringify({ questions: [q('1', [1, 3])] }));
    const { boxes } = await questionsIn(gateway, paper, exam, ids);
    expect(boxes.map((b) => b.payload.paragraphs.map((p) => p.text))).toEqual([[paper.paragraphs[1].text]]);
  });

  it('questions that cannot be told apart in their paragraph are all there, with the words they share', async () => {
    const one: ParsedDocument = { ...paper, images: [], paragraphs: paragraphs(['Say why and show how', 1]) };
    const gateway = new FakeModelGateway().enqueue(JSON.stringify({ questions: [q('1', [0, 0]), q('2', [0, 0], { parts: [q('(a)', [0, 0]), q('(b)', [0, 0])] })] }));
    const { boxes } = await questionsIn(gateway, one, exam, ids);
    expect(boxes.map((b) => [b.payload.question!.number, b.payload.paragraphs.map((p) => p.text)])).toEqual([['1', ['Say why and show how']], ['2(a)', ['Say why and show how']], ['2(b)', ['Say why and show how']]]);
  });

  it('of several papers in one file stand under the name of each', async () => {
    const gateway = new FakeModelGateway().enqueue(JSON.stringify({ questions: [q('1', [1, 3], { year: 2022, exam: '期中' }), q('1', [4, 5], { year: '2023', exam: '期末' })] }));
    const { treeNodes, boxes } = await questionsIn(gateway, paper, { year: null, name: '' }, ids);
    expect(treeNodes.filter((n) => n.parentId === null).map((n) => n.title)).toEqual(['2022 期中', '2023 期末']);
    expect(boxes.map((b) => b.payload.question?.year)).toEqual(['2022', '2023']);
  });

  it('none at all is said', async () => {
    await expect(questionsIn(new FakeModelGateway().respondWith('{"questions":[]}'), paper, exam, ids)).rejects.toThrow('没有找到题目');
  });
});
