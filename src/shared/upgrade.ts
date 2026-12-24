// Documents as they were stored until December 2026, when every block had a place and a size of its own on one canvas,
// turned into today's form. Done once for each database, when it is opened (src/server/storage/sqliteStorage.ts).
import { createBox, freshViews } from './factories';
import { isUnnamed } from './library';
import { RELATION_TYPES } from './types';
import type { BoxPayloadMap, CanvasBox, CanvasEdge, ColorFamily, ExtraBox, FoldBoxPayload, KnowledgeTreeNode, QABoxPayload, Quote, Size, SourceDocument, TextRange, WorkspaceSnapshot, XY } from './types';

interface OldBase {
  id: string;
  workspaceId: string;
  position: XY;
  size: Size;
  treeNodeId: string | null;
}
interface OldCard extends OldBase {
  type: 'fold';
  payload: Omit<FoldBoxPayload, 'levels'> & {
    levels: { topic: string; takeaway: string; key: string[]; brief: string };
    activeLevelOverride: string | null;
    highlights: Array<{ id: string; range: TextRange; quotedText: string; color: ColorFamily }>;
    /** Written to a highlight, to other words, or to the whole card. */
    annotations: Array<{ id: string; highlightId: string | null; range: TextRange | null; text: string }>;
  };
}
/** The frame around a chapter. */
interface OldGroup extends OldBase {
  type: 'group';
  payload: { title: string; treeNodeId: string | null };
}
interface OldPayloads extends BoxPayloadMap {
  qa: Omit<QABoxPayload, 'quote'> & { sourceAnchor: { boxId: string; quotedText: string } | null };
}
type OldExtra = { [T in ExtraBox['type']]: OldBase & { type: T; payload: OldPayloads[T] } }[ExtraBox['type']];
export type OldBox = OldCard | OldGroup | OldExtra;

export interface OldSnapshot {
  workspace: { id: string; title: string; createdAt: string; updatedAt: string; [gone: string]: unknown };
  treeNodes: Array<KnowledgeTreeNode & { level: string; linkedBoxIds: string[] }>;
  boxes: OldBox[];
  edges: Array<Omit<CanvasEdge, 'relationType'> & { relationType: string }>;
  sources: SourceDocument[];
}

/** How far two boxes are apart: between their edges, and where both touch or overlap, between their middles. */
function apart(a: OldBase, b: OldBase): number {
  const gap = (p: 'x' | 'y', s: 'w' | 'h') => Math.max(0, a.position[p] - b.position[p] - b.size[s], b.position[p] - a.position[p] - a.size[s]);
  const middles = (p: 'x' | 'y', s: 'w' | 'h') => a.position[p] + a.size[s] / 2 - b.position[p] - b.size[s] / 2;
  return Math.hypot(gap('x', 'w'), gap('y', 'h')) + Math.hypot(middles('x', 'w'), middles('y', 'h')) / 1e6;
}

/** The card everything stands with, cards with themselves: what it was made for, else what it had a line to, else the nearest. */
function homesOf(old: OldSnapshot): Map<string, string> {
  const byId = new Map(old.boxes.map((b) => [b.id, b]));
  const cards = old.boxes.filter((b) => b.type === 'fold');
  const home = new Map(cards.map((c) => [c.id, c.id]));
  const madeFor = (id: string | null | undefined, seen: Set<string>): string | undefined => {
    const box = byId.get(id ?? '');
    if (!box || box.type === 'group' || seen.has(box.id)) return undefined;
    if (home.has(box.id)) return home.get(box.id);
    seen.add(box.id);
    const others = [
      ...(box.type === 'qa' ? [box.payload.parentQABoxId, box.payload.sourceAnchor?.boxId] : box.type === 'interactive' ? [box.payload.contextBoxId] : []),
      ...old.edges.flatMap((e) => (e.targetBoxId === box.id ? [e.sourceBoxId] : e.sourceBoxId === box.id ? [e.targetBoxId] : [])),
    ];
    for (const other of others) {
      const found = madeFor(other, seen);
      if (found) return found;
    }
    return undefined;
  };
  for (const box of old.boxes) {
    if (box.type === 'group' || home.has(box.id)) continue;
    const found = madeFor(box.id, new Set()) ?? [...cards].sort((a, b) => apart(box, a) - apart(box, b))[0]?.id;
    if (found) home.set(box.id, found);
  }
  return home;
}

/** What was marked in the words of a card: on its page now, where that is known. */
function marksOf({ id: boxId, payload }: OldCard, workspaceId: string): CanvasBox[] {
  const quoteOf = (range: TextRange): Quote => {
    const { text = '', pageNumber = null } = payload.paragraphs[range.paragraphIndex] ?? {};
    const words = { text: text.slice(range.start, range.end) };
    return pageNumber !== null && payload.sourceId ? { ...words, sourceId: payload.sourceId, page: pageNumber, rects: [] } : { ...words, boxId, ranges: [range] };
  };
  const highlights = new Map(payload.highlights.map((h) => [h.id, h]));
  const notedOn = new Set(payload.annotations.map((a) => a.highlightId));
  return [
    ...payload.highlights.filter((h) => !notedOn.has(h.id)).map((h) => createBox({ type: 'highlight', workspaceId, id: h.id, payload: { quote: quoteOf(h.range), color: h.color } })),
    ...payload.annotations.map(({ id, highlightId, range, text }) => {
      const on = highlights.get(highlightId ?? '');
      const at = on?.range ?? range;
      return createBox({ type: 'note', workspaceId, id, homeId: boxId, payload: { markdownContent: text, ...(on ? { colorTheme: on.color } : {}), ...(at ? { quote: quoteOf(at) } : {}) } });
    }),
  ];
}

/** What a block holds. */
function payloadOf(b: OldExtra): ExtraBox['payload'] {
  if (b.type !== 'qa') return b.payload;
  const { sourceAnchor: from, ...rest } = b.payload;
  return from?.quotedText ? { ...rest, quote: { text: from.quotedText, boxId: from.boxId, ranges: [] } } : rest;
}

/** The one section that was around everything: it is the lecture itself. What is in it are the chapters now, after what
 * stood before them when it has a card of its own. */
function withoutRoot(nodes: KnowledgeTreeNode[], boxes: CanvasBox[]): { root: KnowledgeTreeNode | null; treeNodes: KnowledgeTreeNode[] } {
  const [root, ...others] = nodes.filter((n) => !nodes.some((p) => p.id === n.parentId));
  if (!root || others.length || nodes.length === 1) return { root: null, treeNodes: nodes };
  const before = boxes.some((b) => b.type === 'fold' && b.treeNodeId === root.id) ? 1 : 0;
  const rest = nodes.filter((n) => n !== root).map((n) => (n.parentId === root.id ? { ...n, parentId: null, order: n.order + before } : n));
  return { root, treeNodes: before ? [{ ...root, parentId: null, order: 0 }, ...rest] : rest };
}

export function upgradeSnapshot(old: OldSnapshot): WorkspaceSnapshot {
  const { id, title, createdAt, updatedAt } = old.workspace;
  const home = homesOf(old);
  const listedIn = new Map(old.treeNodes.flatMap((n) => n.linkedBoxIds.map((boxId) => [boxId, n.id])));
  const named = new Map(old.boxes.flatMap((b) => (b.type === 'group' && b.payload.treeNodeId && b.payload.title.trim() ? [[b.payload.treeNodeId, b.payload.title.trim()]] : [])));

  const boxes = old.boxes.flatMap((b): CanvasBox[] => {
    if (b.type === 'group') return [];
    if (b.type !== 'fold') return [{ id: b.id, workspaceId: id, type: b.type, homeId: home.get(b.id) ?? null, page: null, payload: payloadOf(b) } as ExtraBox];
    const { activeLevelOverride: _level, highlights: _words, annotations: _notes, levels, ...payload } = b.payload;
    const card: CanvasBox = {
      id: b.id, workspaceId: id, type: 'fold', treeNodeId: b.treeNodeId ?? listedIn.get(b.id) ?? null,
      payload: { ...payload, levels: { takeaway: levels.takeaway, key: levels.key } },
    };
    // There is no short version of a card any more. What the user wrote into one is kept as a note.
    const words = payload.userEdited ? levels.brief.trim() : '';
    const brief = words ? [createBox({ type: 'note', workspaceId: id, homeId: b.id, payload: { markdownContent: words } })] : [];
    return [card, ...marksOf(b, id), ...brief];
  });

  const seen = new Set<string>();
  const edges = old.edges.flatMap((e): CanvasEdge[] => {
    const relationType = RELATION_TYPES.find((t) => t === e.relationType);
    const [from, to] = [home.get(e.sourceBoxId), home.get(e.targetBoxId)];
    const key = JSON.stringify([from, to, relationType, e.label]);
    if (!relationType || !from || !to || from === to || seen.has(key)) return [];
    seen.add(key);
    return [{ id: e.id, workspaceId: id, sourceBoxId: from, targetBoxId: to, relationType, label: e.label }];
  });

  const { root, treeNodes } = withoutRoot(old.treeNodes.map((n) => ({ id: n.id, workspaceId: id, parentId: n.parentId, title: named.get(n.id) ?? n.title, order: n.order })), boxes);
  return {
    workspace: { id, title: root && isUnnamed(title) ? root.title : title, view: 'read', views: freshViews(), createdAt, updatedAt },
    treeNodes,
    boxes,
    edges,
    sources: old.sources,
  };
}
