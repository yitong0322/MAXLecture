// When what is on the canvas changes, the window goes along, so that what one was reading stays before one's eyes: with
// more or less text at the same height on screen, in another view wherever that view has it.
import type { Outline } from '../../shared/outline';
import type { LectureView, TextLevel, Viewport } from '../../shared/types';
import type { Place } from '../store/workspaceStore';
import type { Item, ViewLayout } from './layout';
import { isBeforeEyes, placeIn, readingStart, sectionOf, sightOf, topPiece } from './places';
import { extentOf, openingOf, openingViewport, restored, ROOM, viewportOn, windowOf, within, type Stage } from './stage';

export interface Shown { view: LectureView; level: TextLevel; outline: Outline; layout: ViewLayout }

export interface FollowOptions {
  stage: Stage;
  /** Where the window was when the view to come was left. */
  saved?: Viewport | null;
  /** The place one is on, when that is known better than by looking: what one has picked, or was reading before. */
  picked?: Place | null;
  /** The piece that must not move on screen, such as the row that was pressed. */
  pin?: string | null;
}

export function follow(before: Shown, after: Shown, now: Viewport, options: FollowOptions): Viewport {
  const { stage } = options;
  const fit = (v: Viewport) => within(v, extentOf(after.view, after.layout.bounds, stage, v.zoom), stage);
  const opening = openingViewport(after.view, after.layout.bounds, stage, openingOf(after.layout));
  // what is one page is seen whole in this window, whichever it was left in
  const saved = after.layout.onePage ? null : options.saved;
  const start = saved ? restored(after.view, saved, opening, after.layout.bounds, stage, openingOf(after.layout)) : opening;
  if (!before.layout.items.length) return fit(start);
  if (before.view === after.view && !before.layout.onePage !== !after.layout.onePage) {
    // to all of it at once, or from there to where its words can be read
    const there = after.layout.onePage ? null : showing(after, placeInSight(before, now, options), stage, opening.zoom);
    return fit(there ? viewportOn(after.view, there, opening, stage) : opening);
  }
  if (before.view !== after.view) {
    const there = showing(after, placeInSight(before, now, options), stage, start.zoom);
    return fit(there ? viewportOn(after.view, there, start, stage) : start);
  }

  const { picked } = options;
  const known = picked ? placeIn(before.layout, before.outline, picked) : null;
  const place = known && isBeforeEyes(known, windowOf(now, stage)) ? picked! : null;
  const anchor = before.layout.items.find((i) => i.id === options.pin) ?? (place ? known : topPiece(before.layout, (ROOM.top - now.y) / now.zoom));
  if (!anchor) return fit(now);
  const same = after.layout.items.find((i) => i.id === anchor.id);
  if (same) return fit({ ...now, x: now.x + (anchor.x - same.x) * now.zoom, y: now.y + (anchor.y - same.y) * now.zoom });
  const there = showing(after, place ?? placeOf(anchor), stage, now.zoom) ?? nextLeft(anchor, before.layout, after.layout);
  return fit(there ? { ...now, y: Math.max(ROOM.top, anchor.y * now.zoom + now.y) - there.y * now.zoom } : now);
}

const showing = ({ view, layout, outline }: Shown, place: Place | null, stage: Stage, zoom: number) => {
  const item = place && placeIn(layout, outline, place);
  return item && (view === 'read' ? readingStart(layout, item, (stage.h - 2 * ROOM.top) / zoom) : item);
};

/** The place the window is on. */
export function placeInSight({ view, layout }: Shown, now: Viewport, { stage, picked }: Pick<FollowOptions, 'stage' | 'picked'>): Place | null {
  if (picked) return picked;
  const { page, sectionId } = sightOf(view, layout, windowOf(now, stage));
  return page ? { kind: 'page', ...page } : sectionId ? { kind: 'section', id: sectionId } : null;
}

export function placeOf(item: Item): Place | null {
  if (item.kind === 'page') return { kind: 'page', sourceId: item.sourceId, page: item.page };
  if (item.kind === 'card' || item.kind === 'text') return { kind: 'box', id: item.card.box.id };
  if (item.kind === 'extra') return { kind: 'box', id: item.box.id };
  const id = sectionOf(item);
  return id ? { kind: 'section', id } : null;
}

/** The first piece after `gone`, or else before it, that is still there. */
function nextLeft(gone: Item, before: ViewLayout, after: ViewLayout): Item | null {
  const left = new Map(after.items.map((i) => [i.id, i]));
  const order = before.items.filter((i) => i.kind !== 'frame').sort((a, b) => a.y - b.y || a.x - b.x);
  const from = order.findIndex((i) => i.id === gone.id);
  const found = [...order.slice(from + 1), ...order.slice(0, from).reverse()].find((i) => left.has(i.id));
  return found ? left.get(found.id)! : null;
}
