// What the user adds to the lecture: notes, questions, interactive figures, pages of the original. Each stands with a
// card (`homeId`), with a page of the file (`page`), or with neither; where that is on the canvas is up to the view.
// Adding and moving are one undo step each; the block is picked then, and to a new one the canvas goes.
import { isOnPage } from '../../../shared/cardText';
import { createBox } from '../../../shared/factories';
import { t } from '../../../shared/i18n';
import { cardOnPage, cardsOf, isExtra, outlineOf } from '../../../shared/outline';
import type { CanvasBox, ColorFamily, ExtraBox, HighlightBox, InteractiveBox, MarkStyle, NoteBox, PageSpot, QABox, Quote, SourceBox } from '../../../shared/types';
import { outlineIn } from '../../store/lecture';
import { pickBoxes } from '../../store/picked';
import { selectNothing } from '../../store/selected';
import { findBox, useWorkspaceStore } from '../../store/workspaceStore';
import { covers } from '../../utils/pageWords';
import type { ViewLayout } from '../../views/layout';
import { spotForWords, type BesidePage, type Target } from '../../views/spots';

/** Blocks just added to be written in: they come up with the cursor in them. */
const fresh = new Set<string>();
/** Whether a block was just added; true once only. */
export const takeFresh = (id: string): boolean => fresh.delete(id);

/** The card a block stands with: itself when it is one, and with marked words the card that speaks about them. */
export function homeOf(box: CanvasBox): string | null {
  if (box.type === 'fold') return box.id;
  if (isExtra(box)) return box.homeId;
  const outline = outlineIn(useWorkspaceStore.getState());
  return (outline && cardsOf(outline).find((c) => c.highlights.some((h) => h.id === box.id))?.box.id) ?? null;
}

/** The card that is selected, or that of the block that is. */
export function selectedHome(): string | null {
  const state = useWorkspaceStore.getState();
  for (const id of state.ui.selectedBoxIds) {
    const box = findBox(state, id);
    const home = box && homeOf(box);
    if (home) return home;
  }
  return null;
}

/** The blocks beside a page at the heights they stand at now: what comes to them then comes where it was put. */
const asTheyStand = (boxes: CanvasBox[], { others }: BesidePage): CanvasBox[] =>
  boxes.map((b) => (isExtra(b) && b.page && others[b.id] !== undefined ? { ...b, page: { ...b.page, y: others[b.id] } } : b));

/** `instead` of a box it was made from. */
function add<T extends ExtraBox>(box: T, beside: BesidePage | null = null, instead?: CanvasBox): T {
  const store = useWorkspaceStore.getState();
  store.change((s) => ({ ...s, boxes: [...(beside ? asTheyStand(s.boxes, beside) : s.boxes).filter((b) => b.id !== instead?.id), box] }));
  pickBoxes([box.id]);
  store.focusBox(box.id);
  return box;
}

/** Gives up a block in which nothing is written, or a link that says nothing: as if it had never been made, when that was
 * the last thing done. */
export function giveUp(id: string): void {
  const { past, undo } = useWorkspaceStore.getState();
  const before = past[past.length - 1];
  if (before && ![...before.boxes, ...before.edges].some((x) => x.id === id)) undo();
}

/** Something new for a page of the file. */
export function addForPage(type: 'note' | 'qa' | 'interactive', beside: BesidePage): ExtraBox | null {
  const s = useWorkspaceStore.getState().snapshot;
  if (!s) return null;
  const box = createBox<'note' | 'qa' | 'interactive'>({ type, workspaceId: s.workspace.id, page: beside.spot });
  if (type !== 'interactive') fresh.add(box.id);
  return add(box, beside);
}

/** Marks words in a colour, in the place of highlights that have no other words. */
/** A highlight, or a line under the words: it takes the place of those of its kind that it covers; the other kind stays. */
export function addHighlight(quote: Quote, color: ColorFamily, style: MarkStyle = 'highlight'): void {
  const store = useWorkspaceStore.getState();
  if (!store.snapshot) return;
  const box = createBox({ type: 'highlight', workspaceId: store.snapshot.workspace.id, payload: { quote, color, ...(style === 'underline' ? { style } : {}) } });
  const isCovered = (b: CanvasBox) => b.type === 'highlight' && (b.payload.style ?? 'highlight') === style && covers(quote, b.payload.quote);
  store.change((s) => ({ ...s, boxes: [...s.boxes.filter((b) => !isCovered(b)), box] }));
  selectNothing();
}

/** A note or a question about words: beside their page and as high as they stand, or with the card whose words they are.
 * A note about a highlight takes its words over, and its colour. */
export function addAbout(type: 'note' | 'qa', quote: Quote, layout: ViewLayout, highlight?: HighlightBox): void {
  const s = useWorkspaceStore.getState().snapshot;
  if (!s) return;
  const beside = spotForWords(layout, quote);
  const box = createBox<'note' | 'qa'>({
    type,
    workspaceId: s.workspace.id,
    homeId: isOnPage(quote) ? null : quote.boxId,
    page: beside?.spot ?? null,
    payload: { quote, ...(type === 'note' && highlight ? { colorTheme: highlight.payload.color } : {}) },
  });
  fresh.add(box.id);
  selectNothing();
  add(box, beside, type === 'note' ? highlight : undefined);
}

const pageOf = (box: CanvasBox): PageSpot | null => (isExtra(box) ? box.page : null);
const standTogether = (a: ExtraBox, b: ExtraBox) => a.homeId === b.homeId && a.page?.sourceId === b.page?.sourceId && a.page?.page === b.page?.page;

/** A block with the questions asked after it that stand with it: where one goes, all go. Anything else goes alone. */
export function withItsQuestions(boxes: readonly CanvasBox[], id: string): Set<string> {
  const box = boxes.find((b) => b.id === id);
  const all = new Set([id]);
  const take = (from: string) => {
    for (const b of boxes) {
      if (b.type !== 'qa' || b.payload.parentQABoxId !== from || all.has(b.id) || !box || !isExtra(box) || !standTogether(b, box)) continue;
      all.add(b.id);
      take(b.id);
    }
  };
  take(id);
  return all;
}

/** What was carried to a page or a card belongs there from now on. */
export function putBlock(id: string, target: Target): void {
  const store = useWorkspaceStore.getState();
  const box = findBox(store, id);
  if (!box || !isExtra(box) || target.to === 'framework') return;
  const goes = withItsQuestions(store.snapshot!.boxes, id);
  const place = target.to === 'card' ? { homeId: target.cardId, page: null } : { homeId: null, page: target.spot };
  store.change((s) => {
    const rest = s.boxes.filter((b) => !goes.has(b.id));
    const moved = s.boxes.filter((b) => goes.has(b.id)).map((b) => ({ ...b, ...place }) as ExtraBox);
    return { ...s, boxes: [...(target.to === 'page' ? asTheyStand(rest, target) : rest), ...moved] };
  });
  pickBoxes([id]);
}

export function addNote(homeId: string | null): NoteBox | null {
  const s = useWorkspaceStore.getState().snapshot;
  if (!s) return null;
  const note = createBox({ type: 'note', workspaceId: s.workspace.id, homeId });
  fresh.add(note.id);
  return add(note);
}

/** "追问 AI": a question about words of a card or of an answer, or about all of it. */
export function spawnQaBranch(from: CanvasBox, words: string): QABox {
  const qa = createBox({
    type: 'qa',
    workspaceId: from.workspaceId,
    homeId: homeOf(from),
    page: pageOf(from),
    payload: { ...(words ? { quote: { text: words, boxId: from.id, ranges: [] } } : {}), parentQABoxId: from.type === 'qa' ? from.id : null },
  });
  fresh.add(qa.id);
  return add(qa);
}

/** Another question from where `parent` stands: it knows what was said there, and goes its own way. */
export function forkQaBox(parent: QABox): string {
  const { quote } = parent.payload;
  const qa = createBox({
    type: 'qa',
    workspaceId: parent.workspaceId,
    homeId: parent.homeId,
    page: parent.page,
    payload: { ...(quote ? { quote } : {}), parentQABoxId: parent.id },
  });
  fresh.add(qa.id);
  return add(qa).id;
}

/** "生成互动图解": a block waiting to be generated from `prompt`, with `from` as its context. */
export const spawnInteractive = (from: CanvasBox, { title, prompt }: { title: string; prompt: string }): InteractiveBox =>
  add(createBox({ type: 'interactive', workspaceId: from.workspaceId, homeId: homeOf(from), page: pageOf(from), payload: { title, prompt, contextBoxId: from.id } }));

/** A page of the original as a block of its own: where it was let go, else with the card that is selected, else with the
 * one that speaks about the page. */
export function addPageOfOriginal(sourceId: string, page: number, target: Target | null = null): SourceBox | null {
  const s = useWorkspaceStore.getState().snapshot;
  if (!s) return null;
  const title = s.sources.find((x) => x.id === sourceId)?.title ?? t('原文');
  const payload = { sourceFileId: sourceId, pageNumber: page, caption: t('{title} · 第 {page} 页', { title, page }) };
  if (target?.to === 'page') return add(createBox({ type: 'source', workspaceId: s.workspace.id, page: target.spot, payload }), target);
  const homeId = (target?.to === 'card' ? target.cardId : null) ?? selectedHome() ?? cardOnPage(cardsOf(outlineOf(s)), sourceId, page)?.box.id ?? null;
  return add(createBox({ type: 'source', workspaceId: s.workspace.id, homeId, payload }));
}
