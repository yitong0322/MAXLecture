// One view of the lecture, worked out: which pieces there are and where, the lines between the cards, and the tags for
// links whose other end is too far away for a line.
import type { Outline } from '../../shared/outline';
import type { Arrangement, CanvasEdge, LectureView, Size, SourceDocument, TextLevel } from '../../shared/types';
import type { Part } from './courseLook';
import { boundsOf, type ViewLayout } from './layout';
import { citeLines, drawLinks, LABEL, linksOf, nameWidth, tagsOf, type CardLink, type CiteLine, type Line, type Tag } from './links';
import { nestedLayout } from './nestedLayout';
import { openedCards, readLayout } from './readLayout';
import { treeLayout } from './treeLayout';

export interface SceneInput {
  outline: Outline;
  edges: readonly CanvasEdge[];
  sources: SourceDocument[];
  view: LectureView;
  level: TextLevel;
  opened: ReadonlySet<string>;
  onlyCited: boolean;
  sizeOf(id: string): Size;
  ratioOf(sourceId: string, page: number): number;
  /** How the boxes stood the last time, which they keep to. */
  before?: Arrangement;
  /** In a course: the chapters its lines are drawn within (courseLook.ts). */
  within?: (outline: Outline) => Outline;
  /** In a course: what 通读 has one after the other, and which lecture each document is. */
  parts?: readonly Part[];
  numbers?: ReadonlyMap<string, number>;
  /** In a course: what the model suggests linking between two lectures; drawn, between cards that are there, till taken. */
  suggested?: readonly { edge: CanvasEdge; reason?: string }[];
  /** 嵌套框: the card whose corner is being dragged, drawn as wide as it is dragged to. */
  resizing?: { id: string; w: number };
  /** A lecture alone: the tags of its links to the other lectures of its course, by card (store/away.ts). */
  away?: ReadonlyMap<string, Tag[]>;
}

/** `suggested`: those of the input that are drawn, always, though far. */
export interface Scene { layout: ViewLayout; links: CardLink[]; suggested: CardLink[]; lines: Line[]; cites: CiteLine[]; tags: Map<string, Tag[]> }

export function sceneOf({ outline, edges, view, within, suggested = [], numbers, away, ...input }: SceneInput): Scene {
  const folded = view === 'read' && input.level !== 'full';
  const placed = within ? within(outline) : outline;
  const links = linksOf(placed, edges, view, folded ? openedCards(outline, input.level, input.opened) : undefined);
  const taken = new Set(edges.map((e) => e.id));
  // a suggestion is answered where its line can be seen among the others
  const open = view !== 'tree' ? [] : suggested.filter((s) => !taken.has(s.edge.id));
  const why = new Map(open.map((s) => [s.edge.id, s.reason]));
  const offered = linksOf(placed, open.map((s) => s.edge), view).map((l) => ({ ...l, suggested: { reason: why.get(l.id) } }));
  const names = new Map(links.filter((l) => !l.far).flatMap((l) => [[`${l.from} ${l.to}`, l.label], [`${l.to} ${l.from}`, l.label]]));
  const linked = (a: string, b: string) => {
    const name = names.get(`${a} ${b}`);
    return name === undefined ? 0 : nameWidth(name);
  };
  const layout = view === 'read' ? readLayout(outline, { ...input, linked }) : view === 'nested' ? nestedLayout(outline, { ...input, linked, onePage: input.parts && input.level === 'topic' }) : treeLayout(outline, { ...input, linked, rootFirst: input.parts !== undefined });
  const lines = drawLinks(view, layout, [...links, ...offered], (l) => l.suggested !== undefined);
  // a line may go round the outside of everything, so it counts for how large the view is
  const written = lines.map(({ label, link }) => ((w) => ({ x: label.x - w / 2, y: label.y - LABEL.h / 2, w, h: LABEL.h }))(nameWidth(link.label)));
  return { layout: { ...layout, bounds: boundsOf([...layout.items, ...written]) }, links, suggested: offered, lines, cites: citeLines(layout), tags: withAway(tagsOf(outline, links, numbers), away) };
}

function withAway(tags: Map<string, Tag[]>, away: ReadonlyMap<string, Tag[]> | undefined): Map<string, Tag[]> {
  for (const [card, more] of away ?? []) tags.set(card, [...(tags.get(card) ?? []), ...more]);
  return tags;
}
