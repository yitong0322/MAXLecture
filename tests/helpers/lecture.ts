// A lecture from a short description: its framework, a card for every section that names its pages, one source.
import { createBox, createEdge, createWorkspace } from '../../src/shared/factories';
import { FILTER_KINDS, outlineOf, type FilterKind, type OutlineNode } from '../../src/shared/outline';

import type { BoxPayloadMap, CanvasBox, ColorFamily, CropRect, KnowledgeTreeNode, PageQuote, Quote, RelationType, SourceDocument, SourceKind, WorkspaceSnapshot } from '../../src/shared/types';

/** What the filter hides to leave only these kinds on. */
export const allBut = (...kinds: FilterKind[]): FilterKind[] => FILTER_KINDS.filter((k) => !kinds.includes(k));

export interface Section {
  title: string;
  /** First and last page of its card; a section without pages has no card of its own. */
  pages?: [number, number];
  /** A card without page numbers (Word, Markdown), with these paragraphs. */
  text?: string[];
  /** A card of the user's own: for these pages, or for none. */
  mine?: [number, number] | [];
  card?: Partial<BoxPayloadMap['fold']>;
  kids?: Section[];
}

export const nodeId = (title: string) => `node ${title}`;
export const cardId = (title: string) => `card ${title}`;

/** Words on a page of the file: on one line a fifth of the way down, or where it says. */
export const onPage = (page: number, text: string, ...rects: CropRect[]): PageQuote => ({ text, sourceId: 'src', page, rects: rects.length ? rects : [{ x: 0.1, y: 0.2, w: 0.3, h: 0.05 }] });
export const highlight = (workspaceId: string, id: string, quote: Quote, color: ColorFamily = 'yellow'): CanvasBox => createBox({ type: 'highlight', workspaceId, id, payload: { quote, color } });

export interface LectureInput {
  title?: string;
  kind?: SourceKind;
  pageCount?: number | null;
  tree: Section[];
  /** from → to, by the titles of the sections. */
  links?: Array<[string, string, RelationType, string?]>;
  extras?: (ws: string) => CanvasBox[];
}

export function makeLecture(input: LectureInput): WorkspaceSnapshot {
  const ws = createWorkspace(input.title ?? '课件', 'ws_lecture');
  const source: SourceDocument = {
    id: 'src', workspaceId: ws.id, kind: input.kind ?? 'pdf', title: 'lecture.pdf', fileName: 'lecture.pdf', mimeType: 'application/pdf',
    url: null, storagePath: null, pageCount: input.pageCount === undefined ? 20 : input.pageCount, createdAt: ws.createdAt,
  };
  const treeNodes: KnowledgeTreeNode[] = [];
  const boxes: CanvasBox[] = [];
  let index = 0;
  const walk = (s: Section, parentId: string | null, order: number) => {
    const has = Boolean(s.pages || s.text || s.mine);
    treeNodes.push({ id: nodeId(s.title), workspaceId: ws.id, parentId, title: s.title, order });
    if (has) {
      const pages: Array<number | null> = s.pages ? Array.from({ length: s.pages[1] - s.pages[0] + 1 }, (_, i) => s.pages![0] + i) : (s.text ?? []).map(() => null);
      boxes.push(
        createBox({
          type: 'fold', workspaceId: ws.id, id: cardId(s.title), treeNodeId: nodeId(s.title),
          payload: {
            title: s.title,
            sourceId: s.mine && !s.mine.length ? null : source.id,
            ...(s.mine?.length ? { pages: s.mine } : {}),
            levels: { takeaway: `${s.title} 的一句话。`, key: [`${s.title} 要点一`, `${s.title} 要点二`] },
            paragraphs: pages.map((pageNumber, i) => ({ sourceParagraphIndex: index++, text: s.text?.[i] ?? `${s.title} 第 ${pageNumber} 页的原文`, pageNumber })),
            status: 'ready',
            ...s.card,
          },
        }),
      );
    }
    s.kids?.forEach((k, i) => walk(k, nodeId(s.title), i));
  };
  input.tree.forEach((s, i) => walk(s, null, i));
  boxes.push(...(input.extras?.(ws.id) ?? []));
  return {
    workspace: ws,
    treeNodes,
    boxes,
    edges: (input.links ?? []).map(([a, b, relationType, label], i) =>
      createEdge({ id: `edge ${i}`, workspaceId: ws.id, sourceBoxId: cardId(a), targetBoxId: cardId(b), relationType, label: label ?? null })),
    sources: [source],
  };
}

/** A(a b) B∅: sections in sections; one without others in it is its card, ∅ has none, [cards] where it is not that simple. */
export const shape = (s: WorkspaceSnapshot): string => {
  const one = ({ title, cards, kids }: OutlineNode): string => {
    const names = cards.map((c) => c.box.payload.title);
    const own = kids.length ? (names.length ? `[${names.join(' ')}]` : '') : !names.length ? '∅' : names.length === 1 && names[0] === title ? '' : `[${names.join(' ')}]`;
    return `${title}${own}${kids.length ? `(${kids.map(one).join(' ')})` : ''}`;
  };
  const { chapters, loose } = outlineOf(s);
  return [...chapters.map(one), ...loose.cards.map((c) => `~${c.box.payload.title}`)].join(' ');
};
