// The document on the canvas: what stands there in each view, where the window goes, and what the mouse and the keyboard
// do. (Where exactly the pieces stand is tested in tests/web/views.)
import { act, createEvent, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { createBox, createWorkspace, emptySnapshot } from '../../../src/shared/factories';
import type { NoteBox, SourceBox } from '../../../src/shared/types';
import { SOURCE_DRAG_MIME } from '../../../src/web/components/panels/PdfPreviewDrawer';
import { usePageShapes } from '../../../src/web/store/pageShapes';
import { useSidebarUi } from '../../../src/web/store/sidebarUi';
import { useSight } from '../../../src/web/store/sight';
import { ROOM } from '../../../src/web/views/stage';
import { onScreen, openLecture, piece, pieceIds, settled, showCanvas, store, viewport } from '../../helpers/canvas';
import { flights, midway } from '../../helpers/flights';
import { allBut, cardId, makeLecture, nodeId } from '../../helpers/lecture';

const lecture = () =>
  makeLecture({
    title: 'Point Features',
    pageCount: 12,
    tree: [
      { title: 'Harris', kids: [{ title: '窗口平移', pages: [1, 2] }, { title: '结构张量', pages: [3, 4] }] },
      { title: 'SIFT', kids: [{ title: '尺度空间', pages: [5, 7] }, { title: '描述子', pages: [8, 10] }] },
    ],
    extras: (ws) => [createBox({ type: 'note', workspaceId: ws, id: 'note', homeId: cardId('结构张量') })],
  });
const canvas = () => screen.getByTestId('maxlec-canvas');
const pane = () => document.querySelector<HTMLElement>('.react-flow__pane')!;
const page = (n: number) => `page:src:${n}`;
const pick = (id: string) => act(() => store().setSelectedBoxIds([id]));
const WINDOW_BOTTOM = 920;

afterEach(() => vi.unstubAllGlobals());

describe('what stands there', () => {
  it('通读: the whole file, page under page, and each card beside the pages it speaks about', async () => {
    await openLecture(lecture());
    expect([...document.querySelectorAll('.mx-page')].map((el) => Number(el.getAttribute('data-page')))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    for (let n = 1; n < 12; n++) expect(onScreen(page(n + 1)).top).toBeGreaterThan(onScreen(page(n)).bottom);
    const card = onScreen(cardId('尺度空间'));
    expect(card.left).toBeGreaterThan(onScreen(page(5)).right);
    expect(card.top).toBeGreaterThanOrEqual(onScreen(page(5)).top - 1);
    expect(card.top).toBeLessThan(onScreen(page(8)).top);
  });

  it('嵌套框: a box for every section that has others in it, around its cards, and no pages', async () => {
    await openLecture(lecture(), 'nested');
    expect(pieceIds().filter((id) => id.startsWith('frame:'))).toEqual([`frame:${nodeId('Harris')}`, `frame:${nodeId('SIFT')}`]);
    const [box, card] = [onScreen(`frame:${nodeId('SIFT')}`), onScreen(cardId('描述子'))];
    expect(card.left > box.left && card.right < box.right && card.top > box.top && card.bottom < box.bottom).toBe(true);
    expect(document.querySelector('.mx-page')).toBeNull();
  });

  it('嵌套框: the name of a box grows as one goes away, as far as it has room; a long one is cut, never made smaller', async () => {
    const long = 'Approximating Periodic Signals with Sine Waves';
    const small = makeLecture({ tree: [{ title: 'Waves', kids: [{ title: long, kids: [{ title: 'a', pages: [1, 1] }] }, { title: 'b', pages: [2, 2] }] }] });
    small.workspace.views.nested.viewport = { x: 24, y: 84, zoom: 0.5 };
    await openLecture(small, 'nested');
    const size = (name: string) => parseFloat(piece(`frame:${nodeId(name)}`)!.querySelector<HTMLElement>('.mx-frame-name > *')!.style.fontSize);
    expect(viewport().zoom).toBe(0.5);
    expect([size('Waves'), size(long)]).toEqual([24, 13]);
  });

  it('树状图: the name of every section, from the lecture itself outwards', async () => {
    await openLecture(lecture(), 'tree');
    expect([...document.querySelectorAll('.mx-label-name')].map((el) => el.textContent)).toEqual(['Point Features', 'Harris', '窗口平移', '结构张量', 'SIFT', '尺度空间', '描述子']);
    expect(onScreen(`label:${nodeId('描述子')}`).left).toBeGreaterThan(onScreen(`label:${nodeId('SIFT')}`).right);
    expect(onScreen(`label:${nodeId('SIFT')}`).left).toBeGreaterThan(onScreen('root').right);
  });

  it('nothing before the shapes of the pages are known, so that no page jumps afterwards', async () => {
    const shown = await openLecture(lecture());
    shown.unmount();
    usePageShapes.setState({ ratios: {}, known: {} });
    await showCanvas();
    expect(pieceIds()).toEqual([]);
    act(() => usePageShapes.setState({ ratios: { src: [0.75] }, known: { src: true } }));
    await settled();
    expect(pieceIds()).toContain(page(1));
  });

  it('an empty document is an empty canvas; what one writes on it stands on its own', async () => {
    await openLecture(emptySnapshot(createWorkspace('空白')));
    expect(pieceIds()).toEqual([]);
    fireEvent.doubleClick(pane());
    await settled();
    const [note] = store().snapshot!.boxes as NoteBox[];
    expect(note).toMatchObject({ type: 'note', homeId: null });
    expect(piece(note.id)).not.toBeNull();
  });
});

describe('where the window is', () => {
  it('a document opens at its beginning: the name of the first chapter right under the buttons', async () => {
    await openLecture(lecture());
    expect(onScreen(`heading:${nodeId('Harris')}`).top).toBeCloseTo(ROOM.top, 0);
    expect(useSight.getState()).toEqual({ page: { sourceId: 'src', page: 1 }, sectionId: nodeId('窗口平移') });
  });

  it('what is asked for and out of sight comes into sight: a page at the top, as one reads', async () => {
    await openLecture(lecture());
    act(() => store().goTo({ kind: 'page', sourceId: 'src', page: 9 }));
    await settled();
    expect(onScreen(page(9)).top).toBeCloseTo(ROOM.top, 0);
    expect(useSight.getState()).toEqual({ page: { sourceId: 'src', page: 9 }, sectionId: nodeId('描述子') });
  });

  it('flies there, unless the system is set to move as little as possible', async () => {
    await openLecture(lecture());
    act(() => store().goTo({ kind: 'page', sourceId: 'src', page: 9 }));
    expect(flights.at(-1)).toBeGreaterThan(0);
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === '(prefers-reduced-motion: reduce)' }));
    act(() => store().goTo({ kind: 'page', sourceId: 'src', page: 2 }));
    expect(flights.at(-1)).toBeUndefined();
  });

  it('two fingers move it as far as any other page on the system', async () => {
    await openLecture(lecture());
    const from = viewport().y;
    fireEvent.wheel(pane(), { deltaY: 100 });
    expect(from - viewport().y).toBeCloseTo(100, 3);
  });

  it('one notch of the wheel is enough to say where one has got to', async () => {
    await openLecture(lecture());
    fireEvent.wheel(pane(), { deltaY: 1300 });
    expect(useSight.getState().page!.page).toBeGreaterThan(2);
  });

  it('what is in sight already stays where it is', async () => {
    await openLecture(lecture(), 'nested');
    const before = viewport();
    act(() => store().goTo({ kind: 'box', id: cardId('窗口平移') }));
    await settled();
    expect(viewport()).toEqual(before);
  });

  it('another view opens on the same section', async () => {
    await openLecture(lecture());
    act(() => store().goTo({ kind: 'section', id: nodeId('描述子') }));
    await settled();
    act(() => store().setView('nested'));
    await settled();
    const card = onScreen(cardId('描述子'));
    expect(card.top).toBeGreaterThanOrEqual(ROOM.top - 1);
    expect(card.bottom).toBeLessThanOrEqual(WINDOW_BOTTOM);
  });

  describe('React Flow tells of the end of a scroll a moment later', () => {
    const aMomentLater = () => act(() => new Promise<void>((r) => setTimeout(r, 200)));
    const saved = (view: 'read' | 'nested') => store().snapshot!.workspace.views[view].viewport;

    it('the view one has turned to meanwhile stays where it is, and the other keeps the place one had scrolled to', async () => {
      await openLecture(lecture());
      fireEvent.wheel(pane(), { deltaY: 1300 });
      const read = viewport();
      act(() => store().setView('nested'));
      await settled();
      const nested = viewport();
      await aMomentLater();
      expect(viewport()).toEqual(nested);
      expect(saved('read')!.y).toBeCloseTo(read.y, 0);
      expect(saved('nested')!.y).toBeCloseTo(nested.y, 0);
    });

    it('the document one has gone to meanwhile does not take it for its own', async () => {
      const shown = await openLecture(lecture());
      fireEvent.wheel(pane(), { deltaY: 1300 });
      shown.unmount();
      store().loadSnapshot(lecture());
      await aMomentLater();
      expect(saved('read')).toBeNull();
    });
  });

  describe('on the way to a place', () => {
    afterEach(() => void (midway.on = false));
    const setOut = async () => {
      await openLecture(lecture());
      midway.on = true;
      act(() => store().goTo({ kind: 'page', sourceId: 'src', page: 9 }));
      await settled();
      expect(onScreen(page(9)).top).toBeGreaterThan(ROOM.top + 100);
      midway.on = false;
    };

    it('a card that is written meanwhile does not end it', async () => {
      await setOut();
      act(() => store().updateBoxPayload(cardId('窗口平移'), {}, { history: false }));
      await settled();
      expect(onScreen(page(9)).top).toBeCloseTo(ROOM.top, 0);
    });

    it('another view opens on that place, and on coming back one is there', async () => {
      await setOut();
      act(() => store().setView('nested'));
      await settled();
      const card = onScreen(cardId('描述子'));
      expect(card.top >= ROOM.top - 1 && card.bottom <= WINDOW_BOTTOM).toBe(true);
      act(() => store().setView('read'));
      await settled();
      expect(onScreen(page(9)).top).toBeCloseTo(ROOM.top, 0);
    });

    it('a key one reads with goes on from that place', async () => {
      await setOut();
      fireEvent.keyDown(document.body, { key: 'PageDown' });
      expect(onScreen(page(9)).top).toBeCloseTo(ROOM.top - (920 - ROOM.top - ROOM.bottom - 40), 0);
    });

    it('one who scrolls oneself goes one\'s own way', async () => {
      await setOut();
      fireEvent.wheel(pane(), { deltaY: -200 });
      const was = viewport();
      act(() => store().updateBoxPayload(cardId('窗口平移'), {}, { history: false }));
      await settled();
      expect(viewport()).toEqual(was);
    });
  });

  describe('a look at another view and back', () => {
    const look = async (view: 'read' | 'nested' | 'tree') => {
      act(() => store().setView(view));
      await settled();
    };
    /** Somewhere in the middle of a page. */
    const readOn = async () => {
      await openLecture(lecture());
      fireEvent.wheel(pane(), { deltaY: 1300 });
      await settled();
      return viewport();
    };

    it('leads to exactly where one was, through the third view as well', async () => {
      const was = await readOn();
      await look('nested');
      await look('read');
      expect(viewport()).toEqual(was);
      await look('nested');
      await look('tree');
      await look('read');
      expect(viewport()).toEqual(was);
    });

    it('also from less text, however short the list is', async () => {
      const level = async (to: 'full' | 'takeaway' | 'topic') => {
        act(() => store().setLevel(to));
        await settled();
      };
      const was = await readOn();
      await level('topic');
      await level('full');
      expect(viewport()).toEqual(was);
      await level('takeaway');
      await level('topic');
      await look('tree');
      await look('read');
      await level('full');
      expect(viewport()).toEqual(was);
    });

    it('and from what a filter or a branch leaves of it', async () => {
      const was = await readOn();
      act(() => store().setHidden(allBut('note')));
      await settled();
      act(() => store().setBranch(nodeId('Harris')));
      await settled();
      act(() => store().setHidden([]));
      await settled();
      act(() => store().setBranch(null));
      await settled();
      expect(viewport()).toEqual(was);
    });

    it('also when something is still picked that one has read past', async () => {
      await openLecture(lecture());
      fireEvent.click(piece(cardId('窗口平移'))!);
      fireEvent.keyDown(document.body, { key: 'End' });
      const was = viewport();
      await look('nested');
      await look('read');
      expect(viewport()).toEqual(was);
    });

    it('but to what one has picked there', async () => {
      const was = await readOn();
      await look('nested');
      fireEvent.click(piece(cardId('描述子'))!);
      await look('read');
      expect(viewport()).not.toEqual(was);
      expect(useSight.getState().sectionId).toBe(nodeId('描述子'));
    });

    it('and to the same section when the file shows less than before', async () => {
      await openLecture(lecture());
      act(() => store().goTo({ kind: 'section', id: nodeId('描述子') }));
      await settled();
      await look('tree');
      act(() => store().setBranch(nodeId('SIFT')));
      await look('read');
      expect(piece(page(1))).toBeNull();
      expect(onScreen(cardId('描述子')).top).toBeLessThan(WINDOW_BOTTOM / 2);
    });
  });

  it('each view remembers where one stopped, and the document opens there again', async () => {
    const shown = await openLecture(lecture());
    expect(store().snapshot!.workspace.views.read.viewport).toBeNull(); // looking into it has not changed it
    fireEvent.wheel(pane(), { deltaY: 1500 });
    await waitFor(() => expect(store().snapshot!.workspace.views.read.viewport).not.toBeNull());
    const left = viewport();
    expect(left.y).toBeLessThan(-500);
    shown.unmount();
    await showCanvas();
    expect(viewport()).toEqual(left);
    expect(store().snapshot!.workspace.views.nested.viewport).toBeNull();
  });

  it('is not moved past the file', async () => {
    await openLecture(lecture());
    fireEvent.wheel(pane(), { deltaY: -900 });
    await settled();
    expect(onScreen(`heading:${nodeId('Harris')}`).top).toBeCloseTo(ROOM.top, 0);
  });

  it('the keys one reads with: a window further, to the end and back to the beginning', async () => {
    await openLecture(lecture());
    const from = viewport().y;
    fireEvent.keyDown(document.body, { key: ' ' });
    expect(from - viewport().y).toBe(920 - ROOM.top - ROOM.bottom - 40);
    fireEvent.keyDown(document.body, { key: ' ', shiftKey: true });
    expect(viewport().y).toBe(from);
    fireEvent.keyDown(document.body, { key: 'End' });
    expect(onScreen(page(12)).bottom).toBeCloseTo(WINDOW_BOTTOM - ROOM.bottom, 0);
    fireEvent.keyDown(document.body, { key: 'Home' });
    expect(viewport().y).toBe(from);
  });

  it('a key that no element has been sent is for the canvas as well', async () => {
    await openLecture(lecture());
    const from = viewport().y;
    fireEvent.keyDown(window, { key: 'PageDown' });
    expect(viewport().y).toBeLessThan(from);
    fireEvent.click(document.querySelector(`[data-box-id="${cardId('窗口平移')}"]`)!);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(store().ui.selectedBoxIds).toEqual([]);
    fireEvent.click(document.querySelector(`[data-box-id="${cardId('窗口平移')}"]`)!);
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(store().ui.selectedBoxIds).toEqual([cardId('窗口平移')]);
  });

  it('two quick presses go two windows further, also while one is still on the way', async () => {
    await openLecture(lecture());
    const from = viewport().y;
    midway.on = true;
    fireEvent.keyDown(document.body, { key: 'PageDown' });
    midway.on = false;
    fireEvent.keyDown(document.body, { key: 'PageDown' });
    expect(from - viewport().y).toBe(2 * (920 - ROOM.top - ROOM.bottom - 40));
    midway.on = true;
    fireEvent.keyDown(document.body, { key: 'PageUp' });
    midway.on = false;
    const there = viewport().y;
    fireEvent.wheel(pane(), { deltaY: 100 }); // who scrolls goes on from where one is
    fireEvent.keyDown(document.body, { key: 'PageDown' });
    expect(there - viewport().y).toBeCloseTo(100 + 920 - ROOM.top - ROOM.bottom - 40, 0);
  });
});

describe('picking', () => {
  it('a click picks a card, a click beside it lets go of it', async () => {
    await openLecture(lecture());
    fireEvent.click(piece(cardId('窗口平移'))!);
    expect(store().ui.selectedBoxIds).toEqual([cardId('窗口平移')]);
    expect(screen.getByRole('article', { name: '窗口平移' })).toHaveAttribute('data-selected', 'true');
    fireEvent.click(pane());
    expect(store().ui.selectedBoxIds).toEqual([]);
  });

  it('a page is there to be read, not to be picked', async () => {
    await openLecture(lecture());
    fireEvent.click(piece(page(1))!);
    expect(store().ui.selectedBoxIds).toEqual([]);
  });

  it('⌫ takes the picked card away, one step back brings it again; what one wrote to it stays', async () => {
    await openLecture(lecture());
    pick(cardId('结构张量'));
    fireEvent.keyDown(document.body, { key: 'Backspace', code: 'Backspace' });
    await settled();
    expect(piece(cardId('结构张量'))).toBeNull();
    expect(piece('note')).not.toBeNull();
    act(() => store().undo());
    await settled();
    expect(piece(cardId('结构张量'))).not.toBeNull();
  });

  it('⌫ leaves the picked card alone while something is open large over the canvas', async () => {
    await openLecture(lecture());
    pick(cardId('结构张量'));
    // an interactive demo, a source or a dialog: React Flow hears its keys wherever they are pressed
    const over = document.body.appendChild(Object.assign(document.createElement('div'), { role: 'dialog' }));
    over.setAttribute('aria-modal', 'true');
    onTestFinished(() => over.remove());
    fireEvent.keyDown(document.body, { key: 'Backspace', code: 'Backspace' });
    fireEvent.keyDown(document.body, { key: 'Delete', code: 'Delete' });
    await settled();
    expect(piece(cardId('结构张量'))).not.toBeNull();
    expect(store().snapshot!.boxes.some((b) => b.id === cardId('结构张量'))).toBe(true);
  });

  it('Esc lets go of everything', async () => {
    await openLecture(lecture());
    pick(cardId('结构张量'));
    piece(cardId('结构张量'))!.focus(); // as a press on it does
    act(() => useSidebarUi.getState().setSelectedTreeNodeId(nodeId('SIFT')));
    fireEvent.keyDown(piece(cardId('结构张量'))!, { key: 'Escape' });
    expect(store().ui.selectedBoxIds).toEqual([]);
    expect(useSidebarUi.getState().selectedTreeNodeId).toBeNull();
    expect(document.body).toHaveFocus(); // or the ring of the keyboard comes up round it instead
  });

  it('a section picked in the sidebar is lit until one has read on past it, or pressed beside it', async () => {
    await openLecture(lecture());
    const choose = () => {
      act(() => useSidebarUi.getState().setSelectedTreeNodeId(nodeId('窗口平移')));
      act(() => store().goTo({ kind: 'section', id: nodeId('窗口平移') }));
    };
    const lit = () => screen.getByRole('article', { name: '窗口平移' }).getAttribute('data-picked');
    choose();
    expect(lit()).toBe('true');
    fireEvent.keyDown(document.body, { key: 'ArrowDown' });
    expect(lit()).toBe('true'); // still before one's eyes
    fireEvent.keyDown(document.body, { key: 'End' });
    expect(useSidebarUi.getState().selectedTreeNodeId).toBeNull();
    choose();
    fireEvent.click(pane());
    expect(lit()).toBe('false');
  });
});

describe('adding to it', () => {
  it('but none where the cards are folded away: it would be written where one does not see it', async () => {
    await openLecture(lecture(), 'read', 'topic');
    fireEvent.doubleClick(pane(), { clientX: 400, clientY: 300 });
    expect(store().snapshot!.boxes).toHaveLength(5);
  });

  it('a page dragged out of the drawer goes to the card it is let go on, or to the page it is let go beside', async () => {
    await openLecture(lecture());
    const raw = JSON.stringify({ sourceId: 'src', page: 9 });
    const dataTransfer = { types: [SOURCE_DRAG_MIME], getData: (type: string) => (type === SOURCE_DRAG_MIME ? raw : ''), dropEffect: 'none' };
    const at = onScreen(cardId('窗口平移'));
    const send = (type: 'dragOver' | 'drop', clientX: number, clientY: number) => {
      const event = createEvent[type](canvas(), { dataTransfer });
      Object.defineProperties(event, { clientX: { value: clientX }, clientY: { value: clientY } });
      fireEvent(canvas(), event);
      return event;
    };
    const last = () => store().snapshot!.boxes.at(-1) as SourceBox;
    expect(send('dragOver', at.left + 5, at.top + 5).defaultPrevented).toBe(true);
    expect(document.querySelector('.mx-into')).not.toBeNull();
    send('drop', at.left + 5, at.top + 5);
    expect(document.querySelector('.mx-into')).toBeNull();
    expect(last()).toMatchObject({ type: 'source', homeId: cardId('窗口平移'), page: null });
    send('drop', at.right + 200, at.top + 5);
    expect(last()).toMatchObject({ type: 'source', homeId: null, page: { page: 1 }, payload: { pageNumber: 9 } });
  });

  it('let go where nothing is, it goes to the card about that page', async () => {
    await openLecture(lecture(), 'nested');
    const raw = JSON.stringify({ sourceId: 'src', page: 9 });
    fireEvent.drop(canvas(), { dataTransfer: { types: [SOURCE_DRAG_MIME], getData: () => raw }, clientX: 5000, clientY: 5000 });
    expect(store().snapshot!.boxes.at(-1)).toMatchObject({ type: 'source', homeId: cardId('描述子') });
  });
});
