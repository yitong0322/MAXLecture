// Changes of the framework: its sections and cards are added, renamed, moved and taken away. All views, the sidebar and
// the export are drawn from this one framework, so what is changed in one of them is changed in all.
//
// A section without others in it that has one card is nothing but that card: both go by one name, and are moved and
// taken away together. No function changes what it is given; one that has nothing to do gives it back as it is.
import { isOnPage } from './cardText';
import { newId } from './factories';
import { cardOnPage, cardsOf, isExtra, outlineOf, sectionsOf, type OutlineNode } from './outline';
import type { CanvasBox, CanvasEdge, FoldBox, KnowledgeTreeNode, WorkspaceSnapshot } from './types';

/** A place in the framework: in a section (null: among the chapters), before one of its sections or cards (null: last). */
export interface Spot {
  parentId: string | null;
  beforeId: string | null;
}

/** A place as one points at it: in a section (null: among the chapters), after all that is there, or right beside a section
 * or a card. */
export interface Where {
  side: 'in' | 'before' | 'after';
  id: string | null;
}

const isCardOf = (sectionId: string) => (b: CanvasBox): b is FoldBox => b.type === 'fold' && b.treeNodeId === sectionId;
const nodeIn = (s: WorkspaceSnapshot, id: string | null) => s.treeNodes.find((n) => n.id === id);
const cardIn = (s: WorkspaceSnapshot, id: string) => s.boxes.find((b): b is FoldBox => b.type === 'fold' && b.id === id);

/** The sections in one, in their order. As in the outline, one whose parent is gone is a chapter. */
function kidsOf(s: WorkspaceSnapshot, parentId: string | null): KnowledgeTreeNode[] {
  const ids = new Set(s.treeNodes.map((n) => n.id));
  return s.treeNodes.filter((n) => (n.parentId !== null && ids.has(n.parentId) ? n.parentId : null) === parentId).sort((a, b) => a.order - b.order);
}

/** All that stands in a section, in its order: the cards it has itself, then the sections. */
function rowIn(s: WorkspaceSnapshot, id: string | null): string[] {
  const section = sectionsOf(outlineOf(s)).find((n) => n.id === id);
  return section ? [...section.cards.map((c) => c.box.id), ...section.kids.map((k) => k.id)] : [];
}

/** Whether a section is another one, or somewhere in it. */
function isIn(s: WorkspaceSnapshot, id: string | null, other: string): boolean {
  for (let n = nodeIn(s, id); n; n = nodeIn(s, n.parentId)) if (n.id === other) return true;
  return false;
}

/** The section that is nothing but this card. */
function sectionThatIs(s: WorkspaceSnapshot, card: FoldBox): KnowledgeTreeNode | null {
  const section = nodeIn(s, card.treeNodeId);
  return section && !kidsOf(s, section.id).length && s.boxes.filter(isCardOf(section.id)).length === 1 ? section : null;
}

/** The place one points at; null where there is none. */
export function spotAt(s: WorkspaceSnapshot, { side, id }: Where): Spot | null {
  if (id === null) return { parentId: null, beforeId: null };
  const card = cardIn(s, id);
  const section = nodeIn(s, card ? card.treeNodeId : id);
  if (!section) return card && side !== 'in' ? { parentId: null, beforeId: null } : null;
  if (side === 'in') return { parentId: section.id, beforeId: null };
  const beside = (row: string[], of: string) => row.indexOf(of) + (side === 'after' ? 1 : 0);
  if (card) {
    const row = rowIn(s, section.id);
    const at = beside(row, id);
    // before the first and after the last card of a section without others in it one is beside that section
    if (kidsOf(s, section.id).length || (at > 0 && at < row.length)) return { parentId: section.id, beforeId: row[at] ?? null };
  }
  const parentId = nodeIn(s, section.parentId)?.id ?? null;
  const row = kidsOf(s, parentId).map((n) => n.id);
  return { parentId, beforeId: row[beside(row, section.id)] ?? null };
}

// ---------------------------------------------------------------------------
// Adding and moving
// ---------------------------------------------------------------------------

/** A section, a new one or one that is there, put at a place; those beside it are numbered anew. */
function put(s: WorkspaceSnapshot, node: KnowledgeTreeNode, { parentId, beforeId }: Spot): WorkspaceSnapshot {
  const row = kidsOf(s, parentId).filter((n) => n.id !== node.id);
  const at = row.findIndex((n) => n.id === beforeId);
  row.splice(at < 0 ? row.length : at, 0, node);
  const order = new Map(row.map((n, i) => [n.id, i]));
  const all = nodeIn(s, node.id) ? s.treeNodes : [...s.treeNodes, node];
  return { ...s, treeNodes: all.map((n) => (order.has(n.id) ? { ...n, parentId, order: order.get(n.id)! } : n)) };
}

/** A card, a new one or one that is there, in a new section of its name. */
function inSection(s: WorkspaceSnapshot, card: FoldBox, at: Spot): WorkspaceSnapshot {
  const node: KnowledgeTreeNode = { id: newId('tn'), workspaceId: s.workspace.id, parentId: at.parentId, title: card.payload.title, order: 0 };
  const placed = { ...card, treeNodeId: node.id };
  const boxes = cardIn(s, card.id) ? s.boxes.map((b) => (b.id === card.id ? placed : b)) : [...s.boxes, placed];
  return put({ ...s, boxes }, node, at);
}

const isPlace = (s: WorkspaceSnapshot, { parentId }: Spot): boolean => parentId === null || nodeIn(s, parentId) !== undefined;

/** What is in a section comes after the cards it has itself. To stand before one of those, it and the ones after it have
 * to be in the section, too: each gets one of its own. */
function roomAt(s: WorkspaceSnapshot, at: Spot): [WorkspaceSnapshot, Spot] {
  const own = sectionsOf(outlineOf(s)).find((n) => n.id === at.parentId)?.cards.map((c) => c.box) ?? [];
  const from = own.findIndex((c) => c.id === at.beforeId);
  if (from < 0) return [s, at];
  const first = kidsOf(s, at.parentId)[0]?.id ?? null;
  const made = own.slice(from).reduce((t, card) => inSection(t, card, { ...at, beforeId: first }), s);
  return [made, { ...at, beforeId: cardIn(made, own[from].id)!.treeNodeId }];
}

/** For each section, the sections in it in this order. Lists that do not hold just the sections in it change nothing. */
export function reorder(s: WorkspaceSnapshot, orders: ReadonlyMap<string, readonly string[]>): WorkspaceSnapshot {
  let changed = false;
  const treeNodes = s.treeNodes.map((n) => {
    const ids = n.parentId === null ? undefined : orders.get(n.parentId);
    const at = ids?.indexOf(n.id) ?? -1;
    if (at < 0 || n.order === at || ids!.length !== s.treeNodes.filter((m) => m.parentId === n.parentId).length) return n;
    changed = true;
    return { ...n, order: at };
  });
  return changed ? { ...s, treeNodes } : s;
}

/** Nothing happens where the place is gone, or in the section that is moved. */
export function moveSection(s: WorkspaceSnapshot, id: string, to: Spot): WorkspaceSnapshot {
  const node = nodeIn(s, id);
  if (!node || to.beforeId === id || !isPlace(s, to) || isIn(s, to.parentId, id)) return s;
  const [made, at] = roomAt(s, to);
  const next = put(made, node, at);
  const [before, after] = [made, next].map((t) => kidsOf(t, to.parentId).map((n) => n.id).join());
  return before === after ? s : next;
}

/** A card is moved as the section that it is, or else out of its section into a new one. */
export function moveCard(s: WorkspaceSnapshot, id: string, to: Spot): WorkspaceSnapshot {
  if (!cardIn(s, id) || !isPlace(s, to) || standsAt(s, id, to)) return s;
  const [made, at] = roomAt(s, to);
  const card = cardIn(made, id)!;
  const section = sectionThatIs(made, card);
  return section ? moveSection(made, section.id, at) : inSection(made, card, at);
}

/** Whether a place is right before or after a card that its section has itself: then it is there. */
function standsAt(s: WorkspaceSnapshot, cardId: string, { parentId, beforeId }: Spot): boolean {
  const row = rowIn(s, parentId);
  const at = row.indexOf(cardId);
  return at >= 0 && (beforeId === cardId || beforeId === (row[at + 1] ?? null));
}

/** A section or a card. */
export const move = (s: WorkspaceSnapshot, id: string, to: Spot): WorkspaceSnapshot => (nodeIn(s, id) ? moveSection : moveCard)(s, id, to);

export function addCard(s: WorkspaceSnapshot, card: FoldBox, to: Spot): WorkspaceSnapshot {
  if (!isPlace(s, to)) return s;
  const [made, at] = roomAt(s, to);
  return inSection(made, card, at);
}

export function addSection(s: WorkspaceSnapshot, { id, title }: Pick<KnowledgeTreeNode, 'id' | 'title'>, to: Spot): WorkspaceSnapshot {
  if (!isPlace(s, to)) return s;
  const [made, at] = roomAt(s, to);
  return put(made, { id, workspaceId: s.workspace.id, parentId: at.parentId, title, order: 0 }, at);
}

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

/** A card of the same name as its section is renamed with it, and so is one that its section is nothing but. */
export function renameSection(s: WorkspaceSnapshot, id: string, title: string): WorkspaceSnapshot {
  const along = s.boxes.filter(isCardOf(id)).filter((c) => c.payload.title === nodeIn(s, id)?.title || sectionThatIs(s, c));
  return named(s, [id, ...along.map((c) => c.id)], title);
}

export function renameCard(s: WorkspaceSnapshot, id: string, title: string): WorkspaceSnapshot {
  const card = cardIn(s, id);
  const section = card && nodeIn(s, card.treeNodeId);
  return named(s, section && (section.title === card.payload.title || sectionThatIs(s, card)) ? [id, section.id] : [id], title);
}

/** A section or a card. */
export const rename = (s: WorkspaceSnapshot, id: string, title: string): WorkspaceSnapshot => (nodeIn(s, id) ? renameSection : renameCard)(s, id, title);

function named(s: WorkspaceSnapshot, ids: string[], title: string): WorkspaceSnapshot {
  const name = title.trim();
  const isOld = (id: string, now: string) => name !== '' && now !== name && ids.includes(id);
  const treeNodes = s.treeNodes.map((n) => (isOld(n.id, n.title) ? { ...n, title: name } : n));
  const boxes = s.boxes.map((b) => (b.type === 'fold' && isOld(b.id, b.payload.title) ? { ...b, payload: { ...b.payload, title: name } } : b));
  return treeNodes.some((n, i) => n !== s.treeNodes[i]) || boxes.some((b, i) => b !== s.boxes[i]) ? { ...s, treeNodes, boxes } : s;
}

// ---------------------------------------------------------------------------
// Taking away
// ---------------------------------------------------------------------------

/** Boxes of any kind with their lines, and the sections that are nothing but one of these cards. What the user wrote to a
 * card stays: beside the page the card began on, or with the card before it; what is highlighted in its own words goes. */
export function removeBoxes(s: WorkspaceSnapshot, ids: readonly string[]): WorkspaceSnapshot {
  const gone = new Set(s.boxes.flatMap((b) => (ids.includes(b.id) ? [b.id] : [])));
  if (!gone.size) return s;
  const all = cardsOf(outlineOf(s));
  const placeWithout = (cardId: string) => {
    const at = all.findIndex((c) => c.box.id === cardId);
    const { pages, box } = all[at];
    if (pages && box.payload.sourceId) return { homeId: null, page: { sourceId: box.payload.sourceId, page: pages[0], y: 0 } };
    const near = [...all.slice(0, at).reverse(), ...all.slice(at + 1)].find((c) => !gone.has(c.box.id));
    return { homeId: near?.box.id ?? null, page: null };
  };
  const boxes = s.boxes.flatMap((b): CanvasBox[] => {
    if (gone.has(b.id) || (b.type === 'highlight' && !isOnPage(b.payload.quote) && gone.has(b.payload.quote.boxId))) return [];
    return isExtra(b) && b.homeId !== null && gone.has(b.homeId) ? [{ ...b, ...placeWithout(b.homeId) }] : [b];
  });
  const isEmptied = ({ id }: KnowledgeTreeNode) => s.boxes.some(isCardOf(id)) && !boxes.some(isCardOf(id)) && !kidsOf(s, id).length;
  return {
    ...s,
    treeNodes: s.treeNodes.filter((n) => !isEmptied(n)),
    boxes,
    edges: s.edges.filter((e) => !gone.has(e.sourceBoxId) && !gone.has(e.targetBoxId)),
  };
}

/** A section with everything in it. */
export function removeSection(s: WorkspaceSnapshot, id: string): WorkspaceSnapshot {
  if (!nodeIn(s, id)) return s;
  const gone = new Set(s.treeNodes.filter((n) => isIn(s, n.id, id)).map((n) => n.id));
  const rest = removeBoxes(s, s.boxes.flatMap((b) => (b.type === 'fold' && b.treeNodeId !== null && gone.has(b.treeNodeId) ? [b.id] : [])));
  return { ...rest, treeNodes: rest.treeNodes.filter((n) => !gone.has(n.id)) };
}

/** Only the section around others: they come to where it was. If it has a card of its own, it stays as that card. */
export function dissolveSection(s: WorkspaceSnapshot, id: string): WorkspaceSnapshot {
  const kids = kidsOf(s, id);
  const after = spotAt(s, { side: 'after', id });
  if (!nodeIn(s, id) || !kids.length || !after) return s;
  const up = kids.reduce((t, kid) => put(t, kid, after), s);
  return s.boxes.some(isCardOf(id)) ? up : { ...up, treeNodes: up.treeNodes.filter((n) => n.id !== id) };
}

// ---------------------------------------------------------------------------
// Cards of the user's own, for a page
// ---------------------------------------------------------------------------

/** Where a new card for a page goes: after the one that speaks about the page, and among others of the user's own there in
 * the order of their pages; with no card there yet, at the end of the lecture, which in a course is a section of it. */
export function spotForPage(s: WorkspaceSnapshot, sourceId: string, page: number): Spot {
  const lecture = s.sources.find((x) => x.id === sourceId)?.workspaceId;
  return besidePage(s, sourceId, page) ?? { parentId: s.treeNodes.find((n) => n.id === lecture)?.id ?? null, beforeId: null };
}

function besidePage(s: WorkspaceSnapshot, sourceId: string, page: number): Spot | null {
  const { chapters, ...rest } = outlineOf(s);
  const sections = sectionsOf({ chapters, ...rest });
  const cards = sections.flatMap((n) => n.cards);
  const about = cardOnPage(cards.filter((c) => c.box.payload.paragraphs.length), sourceId, page) ?? cardOnPage(cards, sourceId, page);
  const section = sections.find((n) => about && n.cards.includes(about));
  if (!about || !section) return null;

  const inner = section.kids.length > 0;
  const among = section.cards.indexOf(about) + (about.pages![0] > page ? 0 : 1);
  if (among < section.cards.length && (inner || among > 0)) return { parentId: section.id, beforeId: section.cards[among].box.id };

  const parent = inner ? section : sections.find((n) => n.kids.includes(section));
  const row = parent ? parent.kids : chapters;
  let at = inner ? 0 : row.indexOf(section) + (among > 0 ? 1 : 0);
  const pageOf = (n: OutlineNode | undefined): number | null => {
    const own = n && !n.kids.length && n.cards.length === 1 && !n.cards[0].box.payload.paragraphs.length ? n.cards[0] : null;
    return own?.box.payload.sourceId === sourceId ? (own.pages?.[0] ?? null) : null;
  };
  while ((pageOf(row[at - 1]) ?? -Infinity) > page) at--;
  while ((pageOf(row[at]) ?? Infinity) <= page) at++;
  return { parentId: parent?.id ?? null, beforeId: row[at]?.id ?? null };
}

/** A card of the user's own is for another page from now on, and in the framework goes where a new one for it would. */
export function putOnPage(s: WorkspaceSnapshot, id: string, sourceId: string, page: number): WorkspaceSnapshot {
  const card = cardIn(s, id);
  if (!card || card.payload.paragraphs.length || (card.payload.sourceId === sourceId && card.payload.pages?.[0] === page)) return s;
  const moved: WorkspaceSnapshot = { ...s, boxes: s.boxes.map((b) => (b === card ? { ...card, payload: { ...card.payload, sourceId, pages: [page, page] } } : b)) };
  const section = sectionThatIs(s, card);
  const to = section && besidePage({ ...s, treeNodes: s.treeNodes.filter((n) => n !== section), boxes: s.boxes.filter((b) => b !== card) }, sourceId, page);
  return section && to ? moveSection(moved, section.id, to) : moved;
}

// ---------------------------------------------------------------------------
// Links that are found
// ---------------------------------------------------------------------------

/** Links between cards that are there. Two cards have one link at most, whichever way it goes: the one they have stays. */
export function addLinks(s: WorkspaceSnapshot, links: readonly CanvasEdge[]): WorkspaceSnapshot {
  const pair = (e: CanvasEdge) => [e.sourceBoxId, e.targetBoxId].sort().join(' ');
  const linked = new Set(s.edges.map(pair));
  const added = links.filter((e) => {
    const isNew = e.workspaceId === s.workspace.id && e.sourceBoxId !== e.targetBoxId && Boolean(cardIn(s, e.sourceBoxId) && cardIn(s, e.targetBoxId)) && !linked.has(pair(e));
    if (isNew) linked.add(pair(e));
    return isNew;
  });
  return added.length ? { ...s, edges: [...s.edges, ...added] } : s;
}
