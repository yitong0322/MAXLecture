// So that one sees what one is led to, or has just made: a branch or a filter that leaves it out is let go, and in the
// folded file the row it is in is opened.
import { isOnPage } from '../../shared/cardText';
import { cardOnPage, cardsOf, sectionsOf, type Outline } from '../../shared/outline';
import type { Quote } from '../../shared/types';
import { openedCards, rowOf } from '../views/readLayout';
import { isNarrowed, shownOutlineIn } from './lecture';
import { useWorkspaceStore } from './workspaceStore';

const isIn = (outline: Outline, id: string): boolean =>
  sectionsOf(outline).some((n) => n.id === id) ||
  [outline.loose, ...cardsOf(outline)].some((c) => ('box' in c && c.box.id === id) || [...c.extras, ...c.highlights].some((b) => b.id === id));

/** A card, a block, marked words or a section. */
export function uncover(id: string): void {
  const state = useWorkspaceStore.getState();
  const shown = shownOutlineIn(state);
  if (!shown || !isNarrowed(state) || isIn(shown, id)) return;
  state.setHidden([]);
  state.setBranch(null);
}

/** In 通读; nothing to do where the card shows already. */
export function unfold(cardId: string): void {
  const state = useWorkspaceStore.getState();
  const outline = shownOutlineIn(state);
  if (!outline || state.snapshot!.workspace.view !== 'read') return;
  const { level } = state.snapshot!.workspace.views.read;
  const opened = new Set(state.ui.opened.read);
  const row = level === 'full' || openedCards(outline, level, opened).has(cardId) ? null : rowOf(outline, level, cardId);
  if (row && !opened.has(row)) state.toggleOpened(row);
}

/** To words of the lecture, where they light up: on their page or in their paragraph, in 通读. Words of what a card or an
 * answer says lead to that, in the view that is open. `cardId` is the card they were found in, `within` as in a Place. */
export function goToWords(quote: Quote, { cardId, within }: { cardId?: string; within?: string } = {}): void {
  const state = useWorkspaceStore.getState();
  // what a card says is in the card, in every view
  if (!isOnPage(quote) && (!quote.ranges.length || quote.written)) return state.focusBox(quote.boxId);
  state.setView('read');
  const outline = shownOutlineIn(useWorkspaceStore.getState());
  const about = cardId ?? (isOnPage(quote) ? outline && cardOnPage(cardsOf(outline), quote.sourceId, quote.page)?.box.id : quote.boxId);
  if (about) unfold(about);
  state.goTo({ kind: 'words', quote, within });
}
