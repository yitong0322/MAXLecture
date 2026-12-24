import { describe, expect, it } from 'vitest';
import { answerContent, citedOnly, mostCitedPage, readAnswer, sourcesOf, type AskAnswer, type AskExcerpt, type AskRecord, type AskScope } from '../../src/shared/ask';
import { createBox, createWorkspace, emptySnapshot } from '../../src/shared/factories';
import { setLanguage } from '../../src/shared/i18n';
import { WorkspaceSnapshotSchema } from '../../src/shared/schemas';
import type { WorkspaceSnapshot } from '../../src/shared/types';

const excerpt = (page: number | null, text: string, documentId = 'ws'): AskExcerpt => ({ documentId, sourceId: page === null ? null : 'src', page, text });

describe('an answer as the model writes it', () => {
  it('is a sentence for each line, each with the excerpts it comes from', () => {
    const { said, outside } = readAnswer('梯度下降沿负梯度方向更新参数。[1]\n学习率太大会发散。[2][3]', 3);
    expect(said).toEqual([
      { text: '梯度下降沿负梯度方向更新参数。', from: [0] },
      { text: '学习率太大会发散。', from: [1, 2] },
    ]);
    expect(outside).toEqual([]);
  });

  it('knows the ways a model writes its numbers, and leaves out those there are no excerpts for', () => {
    expect(readAnswer('A is B [1, 2].', 3).said).toEqual([{ text: 'A is B.', from: [0, 1] }]);
    expect(readAnswer('A 是 B。【2】【2】', 3).said).toEqual([{ text: 'A 是 B。', from: [1] }]);
    expect(readAnswer('A is B. [4][0][3]', 3).said).toEqual([{ text: 'A is B.', from: [2] }]);
    expect(readAnswer('A is B. [1，3]', 3).said).toEqual([{ text: 'A is B.', from: [0, 2] }]);
  });

  it('cuts a line into its sentences where each has its own numbers', () => {
    expect(readAnswer('A 是 X。[1] B 是 Y。[2]', 2).said).toEqual([
      { text: 'A 是 X。', from: [0] },
      { text: 'B 是 Y。', from: [1] },
    ]);
    expect(readAnswer('A is X [1]. B is Y [2].', 2).said).toEqual([
      { text: 'A is X.', from: [0] },
      { text: 'B is Y.', from: [1] },
    ]);
  });

  it('keeps apart what the lecture does not say', () => {
    const { said, outside } = readAnswer('课件只讲了 SGD。[1]\n<outside>\n- 动量法可以加快收敛。\n- Adam 结合了动量和自适应学习率。[1]\n</outside>', 1);
    expect(said).toEqual([{ text: '课件只讲了 SGD。', from: [0] }]);
    expect(outside).toEqual(['动量法可以加快收敛。', 'Adam 结合了动量和自适应学习率。']);
  });

  it('also where the model names that part in words, or puts it on the same line', () => {
    expect(readAnswer('A. [1]\n**课件外补充：**\nB.', 1).outside).toEqual(['B.']);
    expect(readAnswer('A. [1]\nBeyond the lecture:\nB.', 1).outside).toEqual(['B.']);
    expect(readAnswer('A. [1]\n<outside> B.', 1).outside).toEqual(['B.']);
  });

  it('without bullets, numbers of a list, fences and empty lines; numbers alone on a line go with the line before', () => {
    expect(readAnswer('```\n- A.\n\n2. B.\n[2]\n```', 2).said).toEqual([
      { text: 'A.', from: [] },
      { text: 'B.', from: [1] },
    ]);
  });

  it('while it comes, numbers and the sign of the other part not yet whole are not shown', () => {
    expect(readAnswer('A 是 X。[1', 2, true).said).toEqual([{ text: 'A 是 X。', from: [] }]);
    expect(readAnswer('A 是 X。[1][', 2, true).said).toEqual([{ text: 'A 是 X。', from: [0] }]);
    expect(readAnswer('A. [1]\n<outs', 2, true)).toEqual({ said: [{ text: 'A.', from: [0] }], outside: [] });
  });
});

describe('what is kept of an answer', () => {
  it('only the excerpts it names, numbered anew', () => {
    const answer: AskAnswer = {
      excerpts: [excerpt(1, 'a'), excerpt(2, 'b'), excerpt(3, 'c'), excerpt(4, 'd')],
      said: [{ text: 'x', from: [3] }, { text: 'y', from: [1, 3] }],
      outside: ['z'],
    };
    expect(citedOnly(answer)).toEqual({
      excerpts: [excerpt(2, 'b'), excerpt(4, 'd')],
      said: [{ text: 'x', from: [1] }, { text: 'y', from: [0, 1] }],
      outside: ['z'],
    });
  });
});

describe('the sources of a sentence', () => {
  const answer: AskAnswer = {
    excerpts: [excerpt(14, 'a'), excerpt(14, 'b'), excerpt(15, 'c'), excerpt(null, 'd'), { ...excerpt(3, 'e', 'other') }],
    said: [],
    outside: [],
  };

  it('are its pages, each once with all its words', () => {
    expect(sourcesOf([2, 0, 1], answer)).toEqual([
      { key: 'ws src 14', label: 'P.14', excerpts: [answer.excerpts[0], answer.excerpts[1]] },
      { key: 'ws src 15', label: 'P.15', excerpts: [answer.excerpts[2]] },
    ]);
  });

  it('or the original where it has no pages; with several lectures, which one', () => {
    expect(sourcesOf([3], answer).map((s) => s.label)).toEqual(['原文']);
    const several = { excerpts: [{ ...excerpt(14, 'a'), lecture: 5 }, { ...excerpt(20, 'b', 'other'), lecture: 2 }] };
    expect(sourcesOf([0, 1], several).map((s) => s.label)).toEqual(['第 2 讲 P.20', '第 5 讲 P.14']);
  });

  it('in the language of the interface', () => {
    setLanguage('en');
    try {
      expect(sourcesOf([3], answer).map((s) => s.label)).toEqual(['Original']);
      expect(sourcesOf([0], { excerpts: [{ ...excerpt(3, 'e'), lecture: 1 }] }).map((s) => s.label)).toEqual(['Lecture 1 P.3']);
    } finally {
      setLanguage('zh');
    }
  });
});

describe('an answer as the text of a question card', () => {
  it('says its pages after each sentence, and what the lecture does not say apart', () => {
    const answer: AskAnswer = {
      excerpts: [excerpt(13, 'a'), excerpt(14, 'b')],
      said: [{ text: 'A 是 X。', from: [0, 1] }, { text: '课件没有讲 Y。', from: [] }],
      outside: ['Y 是 Z。'],
    };
    expect(answerContent(answer)).toBe('A 是 X。（P.13、P.14）\n课件没有讲 Y。\n\n**课件外补充**\n- Y 是 Z。');
  });

  it('in English where that is the language', () => {
    setLanguage('en');
    try {
      const answer: AskAnswer = { excerpts: [excerpt(13, 'a'), excerpt(14, 'b')], said: [{ text: 'A is X.', from: [0, 1] }, { text: '它是 Y。', from: [1] }], outside: ['Y is Z.'] };
      // a sentence keeps the brackets of its own language
      expect(answerContent(answer)).toBe('A is X. (P.13, P.14)\n它是 Y。（P.14）\n\n**Beyond the lecture**\n- Y is Z.');
    } finally {
      setLanguage('zh');
    }
  });
});

describe('the page an answer is most about', () => {
  it('is the one it names most, the first of those where several are named as often', () => {
    const answer: AskAnswer = {
      excerpts: [excerpt(14, 'a'), excerpt(9, 'b'), excerpt(14, 'c'), excerpt(9, 'd'), { ...excerpt(3, 'e', 'other'), sourceId: 'gone' }],
      said: [{ text: 'x', from: [0, 1] }, { text: 'y', from: [2, 3, 4] }, { text: 'z', from: [4] }],
      outside: [],
    };
    expect(mostCitedPage(answer, (id) => id === 'src')).toEqual({ sourceId: 'src', page: 9 });
    expect(mostCitedPage({ ...answer, said: [{ text: 'x', from: [0, 2, 1] }] }, () => true)).toEqual({ sourceId: 'src', page: 14 });
    expect(mostCitedPage(answer, () => false)).toBeNull();
  });
});

describe('what is saved of asking', () => {
  it('is all kept by the checks of a save: the records, and the answer of a question card made from one', () => {
    const answer: AskAnswer = { excerpts: [{ ...excerpt(14, 'a'), lecture: 2, cardId: 'card' }], said: [{ text: 'x', from: [0] }], outside: ['y'] };
    const ws = createWorkspace('课件', 'ws');
    const qa = createBox({
      type: 'qa', workspaceId: 'ws', id: 'qa',
      payload: { messages: [{ id: 'm', role: 'assistant', content: 'x（P.14）', createdAt: ws.createdAt, asked: answer }] },
    });
    const asked: AskRecord[] = [{ id: 'r', question: '?', scope: { documentIds: ['ws'], sectionId: 'node', lectures: ['other', 'ws'] }, answer, createdAt: ws.createdAt, pinnedId: 'qa' }];
    const snapshot: WorkspaceSnapshot = { ...emptySnapshot(ws), boxes: [qa], asked };
    expect(WorkspaceSnapshotSchema.parse(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);
  });
});
