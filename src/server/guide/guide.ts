// The guide as a document (src/shared/guide.ts): seven chapters whose cards show what they speak of. Made from fixed
// words, without AI and without the network.
import { createBox, createEdge, createWorkspace, emptySnapshot } from '../../shared/factories';
import { GUIDE_ID } from '../../shared/guide';
import type { Language } from '../../shared/i18n';
import type { ColorFamily, MarkStyle, WorkspaceSnapshot } from '../../shared/types';
import { guideDemo } from './demo';
import { GUIDE_WORDS, type GuideWords } from './words';

type Chapter = keyof GuideWords['chapters'];
type Card = keyof GuideWords['cards'];

const CHAPTERS: readonly [Chapter, readonly Card[]][] = [
  ['import', ['drop']],
  ['read', ['views', 'amount']],
  ['notes', ['marks', 'note']],
  ['links', ['line', 'ai']],
  ['demo', ['slider']],
  ['ask', ['question', 'account']],
  ['start', ['first', 'more']],
];

export function guideSnapshot(language: Language): WorkspaceSnapshot {
  const words = GUIDE_WORDS[language];
  const base = createWorkspace(words.title, GUIDE_ID);
  const workspace = { ...base, view: 'nested' as const, views: { ...base.views, nested: { ...base.views.nested, level: 'full' as const } } };
  const snapshot = emptySnapshot(workspace);
  const workspaceId = GUIDE_ID;
  const cardId = (card: Card) => `guide_${card}`;

  CHAPTERS.forEach(([chapter, cards], order) => {
    const parentId = `guide_ch_${chapter}`;
    snapshot.treeNodes.push({ id: parentId, workspaceId, parentId: null, title: words.chapters[chapter], order });
    cards.forEach((card, i) => {
      // a section of its own for each card: a chapter is drawn as a box when there are sections in it (nestedLayout.ts)
      const { title, key } = words.cards[card];
      const takeaway = process.platform === 'win32' ? words.cards[card].takeaway.replace('⌘', 'Ctrl+') : words.cards[card].takeaway;
      const treeNodeId = `guide_sec_${card}`;
      snapshot.treeNodes.push({ id: treeNodeId, workspaceId, parentId, title, order: i });
      snapshot.boxes.push(createBox({ type: 'fold', id: cardId(card), workspaceId, treeNodeId, payload: { title, levels: { takeaway, key }, status: 'ready' } }));
    });
  });

  const mark = (point: number, color: ColorFamily, style: MarkStyle) => {
    const text = words.cards.marks.key[point];
    const quote = { text, boxId: cardId('marks'), ranges: [{ paragraphIndex: point + 1, start: 0, end: text.length }], written: true as const }; // 0 is the takeaway (writtenOf)
    return createBox({ type: 'highlight', id: `guide_mark_${style}`, workspaceId, payload: { quote, color, style } });
  };
  const { createdAt } = workspace;
  snapshot.boxes.push(
    mark(0, 'yellow', 'highlight'),
    mark(1, 'blue', 'underline'),
    createBox({ type: 'note', id: 'guide_written', workspaceId, homeId: cardId('note'), payload: { markdownContent: words.note } }),
    createBox({
      type: 'interactive',
      id: 'guide_wave',
      workspaceId,
      homeId: cardId('slider'),
      payload: { title: words.demo.title, prompt: words.demo.prompt, htmlBundle: guideDemo(words.demo, language === 'en' ? 'en' : 'zh-CN'), status: 'ready', contextBoxId: cardId('slider') },
    }),
    createBox({
      type: 'qa',
      id: 'guide_asked',
      workspaceId,
      homeId: cardId('question'),
      payload: {
        messages: [
          { id: 'guide_q', role: 'user', content: words.qa.question, createdAt },
          { id: 'guide_a', role: 'assistant', content: words.qa.answer, createdAt },
        ],
        status: 'ready',
      },
    }),
  );
  snapshot.edges.push(createEdge({ id: 'guide_line', workspaceId, sourceBoxId: cardId('line'), targetBoxId: cardId('ai'), relationType: 'next' }));
  return snapshot;
}
