// A sample document with every box type and a framework of three levels.
// Every factory call returns fresh objects, so tests may mutate them.
import { createBox, createEdge, createWorkspace } from '../../src/shared/factories';
import type { KnowledgeTreeNode, SourceDocument, WorkspaceSnapshot } from '../../src/shared/types';

export const SAMPLE_WS_ID = 'ws_sample';

export const SAMPLE_IDS = {
  chapter: 'tn_chapter',
  topicA: 'tn_topic_a',
  topicB: 'tn_topic_b',
  subtopicA1: 'tn_sub_a1',
  source: 'src_pdf',
  foldA: 'box_fold_a',
  foldB: 'box_fold_b',
  sourceBox: 'box_source',
  qa: 'box_qa',
  note: 'box_note',
  interactive: 'box_interactive',
  link: 'box_link',
  highlight: 'box_highlight',
  annotation: 'box_annotation',
} as const;

export function makeSampleSnapshot(): WorkspaceSnapshot {
  const ws = createWorkspace('第 3 章 约束优化', SAMPLE_WS_ID);
  ws.createdAt = '2026-12-18T00:00:00.000Z';
  ws.updatedAt = '2026-12-18T00:00:00.000Z';
  const I = SAMPLE_IDS;

  const treeNodes: KnowledgeTreeNode[] = [
    { id: I.chapter, workspaceId: ws.id, parentId: null, title: '约束优化', order: 0 },
    { id: I.topicA, workspaceId: ws.id, parentId: I.chapter, title: '拉格朗日乘子法', order: 0 },
    { id: I.topicB, workspaceId: ws.id, parentId: I.chapter, title: 'KKT 条件', order: 1 },
    { id: I.subtopicA1, workspaceId: ws.id, parentId: I.topicA, title: '几何直觉', order: 0 },
  ];

  const source: SourceDocument = {
    id: I.source,
    workspaceId: ws.id,
    kind: 'pdf',
    title: 'chapter3.pdf',
    fileName: 'chapter3.pdf',
    mimeType: 'application/pdf',
    url: null,
    storagePath: null,
    pageCount: 12,
    createdAt: '2026-12-18T00:00:00.000Z',
  };

  const foldA = createBox({
    type: 'fold', workspaceId: ws.id, id: I.foldA, treeNodeId: I.topicA,
    payload: {
      title: '拉格朗日乘子法',
      sourceId: I.source,
      levels: {
        takeaway: '在约束面上，最优点处目标函数梯度与约束梯度平行。',
        key: ['构造拉格朗日函数 $L(x,\\lambda)=f(x)-\\lambda g(x)$', '令 $\\nabla L(\\theta)=0$ 求驻点'],
      },
      paragraphs: [
        { sourceParagraphIndex: 0, text: '考虑在约束 g(x)=0 下最小化 f(x) 的问题。', pageNumber: 3 },
        { sourceParagraphIndex: 1, text: '拉格朗日乘子法引入新变量 λ，构造 L(x,λ)=f(x)-λg(x)。', pageNumber: 4 },
      ],
      status: 'ready',
      interactiveSuggestion: { reason: '几何关系适合用可拖动的等高线演示', prompt: '画出 f 的等高线与约束曲线，拖动点观察梯度方向' },
    },
  });
  const foldB = createBox({
    type: 'fold', workspaceId: ws.id, id: I.foldB, treeNodeId: I.topicB,
    payload: {
      title: 'KKT 条件',
      sourceId: I.source,
      levels: { takeaway: '不等式约束下的最优性条件。', key: ['互补松弛'] },
      paragraphs: [{ sourceParagraphIndex: 2, text: '对不等式约束 h(x)≤0，KKT 条件要求互补松弛 μh(x)=0。', pageNumber: 6 }],
      status: 'ready',
    },
  });
  const sourceBox = createBox({
    type: 'source', workspaceId: ws.id, id: I.sourceBox, homeId: I.foldA,
    payload: { sourceFileId: I.source, pageNumber: 4, caption: '图 3.2 约束面与等高线' },
  });
  const qa = createBox({
    type: 'qa', workspaceId: ws.id, id: I.qa, homeId: I.foldA,
    payload: {
      quote: { text: '引入新变量 λ', sourceId: I.source, page: 4, rects: [{ x: 0.4, y: 0.3, w: 0.2, h: 0.04 }] },
      messages: [
        { id: 'm1', role: 'user', content: '为什么梯度要平行？', createdAt: '2026-12-18T00:00:00.000Z' },
        { id: 'm2', role: 'assistant', content: '因为在最优点沿约束面任何方向的方向导数为 0。', createdAt: '2026-12-18T00:00:01.000Z' },
      ],
    },
  });
  const note = createBox({
    type: 'note', workspaceId: ws.id, id: I.note, homeId: I.foldB,
    payload: { markdownContent: '**自己的理解**：$\\nabla L(\\theta)=0$\n- [ ] 复习例题 3.4', colorTheme: 'yellow', tags: ['复习'] },
  });
  const interactive = createBox({
    type: 'interactive', workspaceId: ws.id, id: I.interactive, homeId: I.foldA,
    payload: {
      title: '等高线与约束',
      prompt: '拖动点观察梯度',
      htmlBundle: '<!doctype html><html><body><input type="range" id="s"><script>document.getElementById("s").oninput=()=>{}</script></body></html>',
      status: 'ready',
      contextBoxId: I.foldA,
    },
  });
  const link = createBox({
    type: 'link', workspaceId: ws.id, id: I.link, homeId: I.foldB,
    payload: {
      url: 'https://www.bilibili.com/video/BV1xx411c7mD',
      kind: 'video',
      title: '拉格朗日乘子法讲解',
      embedUrl: 'https://player.bilibili.com/player.html?bvid=BV1xx411c7mD',
      timestamps: [{ id: 'ts1', seconds: 135, note: '核心定理推导' }],
    },
  });
  const highlight = createBox({
    type: 'highlight', workspaceId: ws.id, id: I.highlight,
    payload: { quote: { text: '最小化 f(x)', sourceId: I.source, page: 3, rects: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.04 }] }, color: 'green' },
  });
  const annotation = createBox({
    type: 'note', workspaceId: ws.id, id: I.annotation, page: { sourceId: I.source, page: 4, y: 0.3 },
    payload: { markdownContent: '考试重点', quote: { text: '拉格朗日乘子法', sourceId: I.source, page: 4, rects: [{ x: 0.1, y: 0.3, w: 0.3, h: 0.04 }] } },
  });

  return {
    workspace: ws,
    treeNodes,
    boxes: [foldA, foldB, sourceBox, qa, note, interactive, link, highlight, annotation],
    edges: [
      createEdge({ id: 'edge_next', workspaceId: ws.id, sourceBoxId: I.foldA, targetBoxId: I.foldB, relationType: 'derive', label: null }),
    ],
    sources: [source],
  };
}
