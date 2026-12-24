import { describe, expect, it } from 'vitest';
import { cardsOf, outlineOf } from '../../src/shared/outline';
import { WorkspaceSnapshotSchema } from '../../src/shared/schemas';
import { upgradeSnapshot, type OldBox, type OldSnapshot } from '../../src/shared/upgrade';

const ws = 'ws_old';
const FOLD = {
  title: '', sourceId: 'src', levels: { topic: '', takeaway: '', key: [], brief: '' }, activeLevelOverride: 'key', paragraphs: [{ sourceParagraphIndex: 0, text: '原文', pageNumber: 1 }],
  highlights: [], annotations: [], userEdited: false, status: 'ready', interactiveSuggestion: null,
};
const PAYLOAD: Record<string, object> = {
  fold: FOLD,
  group: { title: '', color: 'blue', treeNodeId: null, collapsed: false },
  note: { markdownContent: '', colorTheme: 'yellow', tags: [] },
  qa: { sourceAnchor: null, parentQABoxId: null, messages: [], foldSummary: null, status: 'ready' },
  interactive: { title: '', prompt: '', htmlBundle: '', revisionHistory: [], status: 'idle', lastRuntimeError: null, contextBoxId: null },
  source: { sourceFileId: 'src', pageNumber: 1, cropRect: null, imageUrl: null, caption: '' },
  link: { url: '', kind: 'generic', title: '', thumbnailUrl: null, embedUrl: null, description: null, timestamps: [] },
};

/** A box as it was stored before the three views: with a place and a size of its own. */
const box = (type: string, id: string, [x, y]: [number, number], payload: object = {}, more: object = {}) =>
  ({
    id, workspaceId: ws, type, position: { x, y }, size: { w: 380, h: 240 }, parentGroupId: null, treeNodeId: null, collapsed: false, hidden: false, zIndex: 1,
    payload: { ...PAYLOAD[type], ...payload }, ...more,
  }) as unknown as OldBox;
const card = (title: string, at: [number, number], more: object = {}) => box('fold', title, at, { title }, { treeNodeId: `n ${title}`, ...more });
const node = (title: string, parent: string | null = null, linkedBoxIds: string[] = []) => ({ id: `n ${title}`, workspaceId: ws, parentId: parent && `n ${parent}`, level: 'topic', title, order: 0, linkedBoxIds });
const line = (from: string, to: string, relationType: string, label: string | null = null) => ({ id: `${from}→${to}`, workspaceId: ws, sourceBoxId: from, targetBoxId: to, relationType, label });

const old = (parts: Partial<OldSnapshot>): OldSnapshot => ({
  workspace: {
    id: ws, title: '旧文档', treeRootId: null, activeViewPreset: 'review', globalFoldLevel: 'key', viewport: { x: 5, y: 6, zoom: 2 },
    createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z',
  },
  treeNodes: [], boxes: [], edges: [], sources: [], ...parts,
});

const homeOf = (o: OldSnapshot, id: string) => cardsOf(outlineOf(upgradeSnapshot(o))).find((c) => c.extras.some((e) => e.id === id))?.box.id ?? null;

describe('a document from before the three views', () => {
  it('opens in 通读, every view with the text it starts with', () => {
    expect(upgradeSnapshot(old({})).workspace).toEqual({
      id: ws, title: '旧文档', view: 'read',
      views: {
        read: { level: 'full', viewport: null },
        nested: { level: 'takeaway', viewport: null },
        tree: { level: 'topic', viewport: null },
      },
      createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-02T00:00:00.000Z',
    });
  });

  it('has nothing left that is not stored any more', () => {
    const up = upgradeSnapshot(old({ treeNodes: [node('A', null, ['A'])], boxes: [card('A', [0, 0]), box('note', 'note', [0, 300]), box('group', 'g', [0, 0])] }));
    expect(WorkspaceSnapshotSchema.parse(up)).toEqual(up);
    expect(up.boxes.map((b) => Object.keys(b).sort())).toEqual([['id', 'payload', 'treeNodeId', 'type', 'workspaceId'], ['homeId', 'id', 'page', 'payload', 'type', 'workspaceId']]);
    expect(up.boxes[0].payload).not.toHaveProperty('activeLevelOverride');
    expect(Object.keys(up.treeNodes[0]).sort()).toEqual(['id', 'order', 'parentId', 'title', 'workspaceId']);
  });

  it('gives a chapter the name the user had written on its frame', () => {
    const up = upgradeSnapshot(old({
      treeNodes: [node('Chapter 1'), node('Chapter 2')],
      boxes: [box('group', 'g1', [0, 0], { title: '第一章', treeNodeId: 'n Chapter 1' }), box('group', 'g2', [0, 900], { title: ' ', treeNodeId: 'n Chapter 2' })],
    }));
    expect(up.treeNodes.map((n) => n.title)).toEqual(['第一章', 'Chapter 2']);
  });

  it('has no section around everything any more: what was in it are the chapters', () => {
    const treeNodes = [node('课件'), { ...node('A', '课件'), order: 0 }, { ...node('B', '课件'), order: 1 }, node('a', 'A')];
    const chapters = (boxes: OldBox[]) => outlineOf(upgradeSnapshot(old({ treeNodes, boxes }))).chapters.map((c) => [c.title, c.kids.map((k) => k.title), c.cards.map((x) => x.box.id)]);
    expect(chapters([card('a', [0, 0]), card('B', [0, 0])])).toEqual([['A', ['a'], []], ['B', [], ['B']]]);
    // a card of its own is what stands before the first chapter
    expect(chapters([card('课件', [0, 0])])).toEqual([['课件', [], ['课件']], ['A', ['a'], []], ['B', [], []]]);
    // one chapter alone is no lecture
    expect(outlineOf(upgradeSnapshot(old({ treeNodes: [node('A')] }))).chapters.map((c) => c.title)).toEqual(['A']);
  });

  it('takes the name of the lecture as long as the user has given it none', () => {
    const named = (title: string) => {
      const o = old({ treeNodes: [node('Spectral Image Filtering'), node('A', 'Spectral Image Filtering')] });
      return upgradeSnapshot({ ...o, workspace: { ...o.workspace, title } }).workspace.title;
    };
    expect(['我的第一块画布', '未命名文档', '未命名文档 2', '计算机视觉'].map(named)).toEqual(['Spectral Image Filtering', 'Spectral Image Filtering', 'Spectral Image Filtering', '计算机视觉']);
  });

  it('puts a card that only its section lists into that section', () => {
    const up = upgradeSnapshot(old({ treeNodes: [node('A', null, ['g', 'A'])], boxes: [card('A', [0, 0], { treeNodeId: null })] }));
    expect(up.boxes[0]).toMatchObject({ id: 'A', treeNodeId: 'n A' });
  });
});

describe('the short version of a card', () => {
  const brief = { levels: { topic: '', takeaway: '一句话', key: ['要点'], brief: '自己改写的一段' } };

  it('is gone, as nothing shows it any more', () => {
    const up = upgradeSnapshot(old({ boxes: [box('fold', 'A', [0, 0], brief)] }));
    expect(up.boxes).toHaveLength(1);
    expect(up.boxes[0]).toMatchObject({ payload: { levels: { takeaway: '一句话', key: ['要点'] } } });
  });

  it('is kept as a note where the user had edited the card', () => {
    const up = upgradeSnapshot(old({ boxes: [box('fold', 'A', [0, 0], { ...brief, userEdited: true })] }));
    expect(up.boxes[1]).toMatchObject({ type: 'note', homeId: 'A', payload: { markdownContent: '自己改写的一段' } });
  });
});

describe('what the user had marked in the words of a card', () => {
  const words = [{ sourceParagraphIndex: 0, text: '窗口平移时', pageNumber: 2 }, { sourceParagraphIndex: 1, text: '两个特征值都大', pageNumber: null }];
  const range = (paragraphIndex: number, start: number, end: number) => ({ paragraphIndex, start, end });
  const highlight = (id: string, quotedText: string, at: object, color = 'yellow') => ({ id, range: at, quotedText, color, createdAt: '' });
  const annotation = (id: string, text: string, at: { highlightId?: string; range?: object | null }) => ({ id, text, highlightId: null, range: null, createdAt: '', ...at });
  const marked = (highlights: object[], annotations: object[] = [], more: object = {}) => {
    const up = upgradeSnapshot(old({ treeNodes: [node('A')], boxes: [box('fold', 'A', [0, 0], { title: 'A', paragraphs: words, highlights, annotations, ...more }, { treeNodeId: 'n A' })] }));
    expect(WorkspaceSnapshotSchema.parse(up)).toEqual(up); // nothing of it is in the card any more
    return up.boxes.slice(1);
  };
  const onPage = (text: string) => ({ text, sourceId: 'src', page: 2, rects: [] });

  it('is on its page now, to be found there', () => {
    expect(marked([highlight('h', '平移', range(0, 2, 4), 'green')])).toEqual([{ id: 'h', workspaceId: ws, type: 'highlight', payload: { quote: onPage('平移'), color: 'green' } }]);
  });

  it('stays in the words of the card where there are no pages', () => {
    expect(marked([highlight('h', '特征值', range(1, 2, 5))])).toMatchObject([{ payload: { quote: { text: '特征值', boxId: 'A', ranges: [range(1, 2, 5)] } } }]);
    expect(marked([highlight('h', '平移', range(0, 2, 4))], [], { sourceId: null })).toMatchObject([{ payload: { quote: { boxId: 'A', ranges: [range(0, 2, 4)] } } }]);
  });

  it('what was written to a highlight is a note on those words now, in the colour of the highlight', () => {
    const boxes = marked([highlight('h', '平移', range(0, 2, 4), 'pink')], [annotation('a', '期中考过', { highlightId: 'h' }), annotation('b', '再看一遍', { highlightId: 'h' })]);
    expect(boxes).toMatchObject(['期中考过', '再看一遍'].map((markdownContent) => ({ type: 'note', homeId: 'A', page: null, payload: { markdownContent, colorTheme: 'pink', quote: onPage('平移') } })));
    expect(boxes.map((b) => b.id)).toEqual(['a', 'b']);
  });

  it('what was written to other words, or to the card, is a note as well', () => {
    const boxes = marked([], [annotation('a', '记住', { range: range(0, 0, 2) }), annotation('b', '整张卡的话', {}), annotation('c', '原来的高亮没了', { highlightId: 'gone' })]);
    expect(boxes).toMatchObject([{ id: 'a', payload: { markdownContent: '记住', quote: onPage('窗口') } }, { id: 'b', homeId: 'A' }, { id: 'c', homeId: 'A' }]);
    expect(boxes.slice(1).map((b) => 'quote' in b.payload)).toEqual([false, false]);
  });
});

describe('what the user had added to it', () => {
  const tree = { treeNodes: [node('A'), node('B')] };
  const cards = [card('A', [0, 0]), card('B', [0, 2000])];

  it('stands with the card it was made for', () => {
    const o = old({
      ...tree,
      boxes: [
        ...cards,
        box('qa', 'question', [0, 0], { sourceAnchor: { boxId: 'B', quotedText: '' } }),
        box('qa', 'follow-up', [0, 0], { parentQABoxId: 'question' }),
        box('interactive', 'figure', [0, 0], { contextBoxId: 'B' }),
      ],
    });
    expect(['question', 'follow-up', 'figure'].map((id) => homeOf(o, id))).toEqual(['B', 'B', 'B']);
  });

  it('a question knows the words it was asked about', () => {
    const asked = (sourceAnchor: object | null) => {
      const up = upgradeSnapshot(old({ ...tree, boxes: [...cards, box('qa', 'question', [0, 0], { sourceAnchor })] }));
      expect(WorkspaceSnapshotSchema.parse(up)).toEqual(up);
      return up.boxes[2].payload;
    };
    expect(asked({ boxId: 'B', quotedText: '特征值' })).toEqual({ quote: { text: '特征值', boxId: 'B', ranges: [] }, parentQABoxId: null, messages: [], foldSummary: null, status: 'ready' });
    expect(asked({ boxId: 'B', quotedText: '' })).not.toHaveProperty('quote');
    expect(asked(null)).not.toHaveProperty('quote');
  });

  it('stands with the card it had a line to', () => {
    expect(homeOf(old({ ...tree, boxes: [...cards, box('note', 'note', [0, 0])], edges: [line('note', 'B', 'custom')] }), 'note')).toBe('B');
  });

  it('else with the card it lay nearest to', () => {
    const o = old({ ...tree, boxes: [...cards, box('note', 'high', [420, 100]), box('link', 'low', [0, 1500]), box('source', 'far', [5000, 2300])] });
    expect(['high', 'low', 'far'].map((id) => homeOf(o, id))).toEqual(['A', 'B', 'B']);
  });

  it('is kept when there is no card at all', () => {
    const up = upgradeSnapshot(old({ boxes: [box('note', 'note', [0, 0])] }));
    expect(up.boxes).toMatchObject([{ id: 'note', homeId: null }]);
  });
});

describe('its lines', () => {
  const parts = { treeNodes: [node('A'), node('B')], boxes: [card('A', [0, 0]), card('B', [0, 2000]), box('note', 'note', [0, 260]), box('interactive', 'figure', [0, 520], { contextBoxId: 'A' }), box('group', 'g', [0, 0])] };
  const lines = (edges: OldSnapshot['edges']) => upgradeSnapshot(old({ ...parts, edges })).edges.map((e) => [e.sourceBoxId, e.targetBoxId, e.relationType, e.label]);

  it('between two cards stay as the user named them', () => {
    expect(lines([line('A', 'B', 'custom', '推出')])).toEqual([['A', 'B', 'custom', '推出']]);
  });

  it('that only showed where something belongs are gone', () => {
    expect(lines([line('A', 'B', 'hierarchy'), line('A', 'note', 'custom'), line('A', 'figure', 'custom', '互动图解'), line('g', 'B', 'custom'), line('A', 'gone', 'custom')])).toEqual([]);
  });

  it('from a note to another card start at the card the note stands with', () => {
    expect(lines([line('A', 'note', 'custom'), line('note', 'B', 'custom', '见这里')])).toEqual([['A', 'B', 'custom', '见这里']]);
  });
});
