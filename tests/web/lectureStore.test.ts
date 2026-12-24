// The outline everything is drawn from, and where the window is: both are asked for all the time, so they are the same
// object as long as nothing about them has changed.
import { beforeEach, describe, expect, it } from 'vitest';
import { cardsOf } from '../../src/shared/outline';
import type { CanvasBox } from '../../src/shared/types';
import { isNarrowed, marksOnPage, outlineIn, paintedBoxesIn, shownOutlineIn } from '../../src/web/store/lecture';
import { setSight, useSight } from '../../src/web/store/sight';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { createBox } from '../../src/shared/factories';
import { allBut, cardId, highlight, makeLecture, nodeId, onPage } from '../helpers/lecture';

const store = () => useWorkspaceStore.getState();

describe('the outline', () => {
  beforeEach(() => {
    configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
    store().reset();
    store().loadSnapshot(
      makeLecture({ tree: [{ title: 'A', pages: [1, 3] }, { title: 'B', pages: [4, 6] }], extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('B') })] }),
    );
  });
  const shown = () => cardsOf(shownOutlineIn(store())!).map((c) => c.box.payload.title);

  it('is none without a document', () => {
    store().reset();
    expect(outlineIn(store())).toBeNull();
    expect(shownOutlineIn(store())).toBeNull();
  });

  it('is made again when a card changes, not when one looks elsewhere', () => {
    const before = outlineIn(store());
    store().setView('nested');
    store().saveViewport('nested', { x: 1, y: 2, zoom: 1 });
    store().setSelectedBoxIds([cardId('A')]);
    expect(outlineIn(store())).toBe(before);
    store().updateBoxPayload<'fold'>(cardId('A'), { title: 'A 改过' });
    expect(outlineIn(store())).not.toBe(before);
  });

  it('all of it is shown, or one branch, or only cards with the kinds of marks left on', () => {
    expect(isNarrowed(store())).toBe(false);
    expect(shown()).toEqual(['A', 'B']);
    store().setBranch(nodeId('A'));
    expect(isNarrowed(store())).toBe(true);
    expect(shown()).toEqual(['A']);
    store().setHidden(allBut('note'));
    expect(shown()).toEqual([]);
    store().setBranch(null);
    expect(shown()).toEqual(['B']);
    expect(shownOutlineIn(store())).toBe(shownOutlineIn(store()));
  });
});

describe('what is marked on a page', () => {
  const at = { x: 0.1, y: 0.1, w: 0.2, h: 0.05 };
  it('is the very same list until something about it changes: a page that shows it is not drawn again', () => {
    configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
    store().reset();
    store().loadSnapshot(
      makeLecture({ tree: [{ title: 'A', pages: [1, 3] }], extras: (ws) => [highlight(ws, 'one', onPage(2, 'first', at)), highlight(ws, 'two', onPage(3, 'second', at))] }),
    );
    const marks = (page: number) => marksOnPage(store(), 'src', page);
    const [second, third] = [marks(2), marks(3)];
    expect([second, third, marks(1)].map((m) => m.map((one) => one.id))).toEqual([['one'], ['two'], []]);
    store().updateBoxPayload<'fold'>(cardId('A'), { title: 'A 改过' });
    store().updateBoxPayload<'highlight'>('two', { color: 'green' });
    expect(marks(2)).toBe(second);
    expect(marks(3)).not.toBe(third);
    expect(marks(1)).toBe(marks(4));
  });
  const underline = (b: CanvasBox) => ({ ...b, payload: { ...b.payload, style: 'underline' } }) as CanvasBox;
  it('a kind the filter hides is not painted, and comes back with it; a card the filter leaves out keeps its paint', () => {
    configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
    store().reset();
    store().loadSnapshot(
      makeLecture({ tree: [{ title: 'A', pages: [1, 3] }], extras: (ws) => [highlight(ws, 'one', onPage(2, 'first', at)), underline(highlight(ws, 'two', onPage(2, 'second', at)))] }),
    );
    const ids = () => marksOnPage(store(), 'src', 2).map((m) => m.id);
    expect(ids()).toEqual(['one', 'two']);
    store().setHidden(['highlight']);
    expect(ids()).toEqual(['two']);
    expect(paintedBoxesIn(store())!.some((b) => b.id === 'one')).toBe(false);
    store().setHidden(['unmarked']);
    expect(ids()).toEqual(['one', 'two']);
    expect(paintedBoxesIn(store())).toBe(store().snapshot!.boxes);
    store().setHidden([]);
    expect(ids()).toEqual(['one', 'two']);
  });
});

describe('where the window is', () => {
  it('is said again only when it is another page or section', () => {
    setSight({ page: { sourceId: 'src', page: 1 }, sectionId: 'a' });
    const before = useSight.getState();
    setSight({ page: { sourceId: 'src', page: 1 }, sectionId: 'a' });
    expect(useSight.getState()).toBe(before);
    setSight({ page: { sourceId: 'src', page: 1 }, sectionId: 'b' });
    expect(useSight.getState().page).toBe(before.page);
    setSight({ page: { sourceId: 'src', page: 2 }, sectionId: 'b' });
    expect(useSight.getState()).toEqual({ page: { sourceId: 'src', page: 2 }, sectionId: 'b' });
  });
});
