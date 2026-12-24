import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { createBox, createEdge } from '../../src/shared/factories';
import type { NoteBox, WorkspaceSnapshot } from '../../src/shared/types';
import { makeSampleSnapshot, SAMPLE_IDS } from '../helpers';

const store = () => useWorkspaceStore.getState();
const ids = () => store().snapshot!.boxes.map((b) => b.id);
const box = (id: string) => store().snapshot!.boxes.find((b) => b.id === id)!;
const textOf = (id: string) => (box(id) as NoteBox).payload.markdownContent;
const views = () => store().snapshot!.workspace.views;

describe('workspaceStore', () => {
  let save: ReturnType<typeof vi.fn<(s: WorkspaceSnapshot) => Promise<void>>>;

  beforeEach(() => {
    vi.useFakeTimers();
    save = vi.fn(async () => {});
    configureWorkspaceStore({ save, saveDebounceMs: 500 });
    store().reset();
    store().loadSnapshot(makeSampleSnapshot());
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('undo and redo go through adding a note and writing in it, one step each; all of it is one save', async () => {
    store().addBox(createBox({ type: 'note', workspaceId: 'ws_sample', id: 'n_new', homeId: SAMPLE_IDS.foldA }));
    store().updateBoxPayload<'note'>('n_new', { markdownContent: '拉格朗日 $\\lambda$' });

    store().undo(); // the words
    expect(textOf('n_new')).toBe('');
    store().undo(); // the note
    expect(ids()).not.toContain('n_new');
    store().redo();
    expect(textOf('n_new')).toBe('');
    expect(store().canRedo()).toBe(true);
    store().redo();
    expect(textOf('n_new')).toBe('拉格朗日 $\\lambda$');
    expect(store().canRedo()).toBe(false);

    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(600);
    expect(save).toHaveBeenCalledTimes(1);
    expect((save.mock.calls[0][0].boxes.find((b) => b.id === 'n_new') as NoteBox).payload.markdownContent).toBe('拉格朗日 $\\lambda$');
    expect(store().saveStatus).toBe('saved');
  });

  it('something new done after an undo leaves nothing to redo', () => {
    store().addBox(createBox({ type: 'note', workspaceId: 'ws_sample', id: 'n2' }));
    store().undo();
    expect(ids()).not.toContain('n2');
    store().updateBoxPayload<'note'>(SAMPLE_IDS.note, { markdownContent: '改过' });
    expect(store().canRedo()).toBe(false);
  });

  it('every view keeps its own amount of text and its own place; that is saved, and is nothing to undo', async () => {
    store().setLevel('takeaway');
    store().saveViewport('read', { x: -10, y: -400, zoom: 0.9 });
    store().setView('tree');
    expect(store().snapshot!.workspace.view).toBe('tree');
    expect(views().tree.level).toBe('topic');
    store().setLevel('full');

    expect(views().read).toMatchObject({ level: 'takeaway', viewport: { x: -10, y: -400, zoom: 0.9 } });
    expect(views().tree.level).toBe('full');
    expect(views().nested.level).toBe('takeaway');
    expect(store().canUndo()).toBe(false);
    await vi.advanceTimersByTimeAsync(600);
    expect(save.mock.calls[0][0].workspace.view).toBe('tree');
  });

  it('a folded section can be opened alone and folded again; choosing how much text there is folds all of them', () => {
    const opened = () => store().ui.opened[store().snapshot!.workspace.view];
    store().setLevel('takeaway');
    store().toggleOpened('a');
    store().toggleOpened('b');
    expect(opened()).toEqual(['a', 'b']);
    store().toggleOpened('a');
    expect(opened()).toEqual(['b']);
    store().setLevel('takeaway');
    expect(opened()).toEqual([]);
    expect(store().canUndo()).toBe(false);
  });

  it('what is opened in one view is neither opened in another nor folded by looking at it', () => {
    const opened = () => store().ui.opened[store().snapshot!.workspace.view];
    store().setLevel('takeaway');
    store().toggleOpened('a');
    store().setView('nested');
    expect(opened()).toEqual([]);
    store().setLevel('topic');
    store().setView('read');
    expect(opened()).toEqual(['a']);
  });

  it('where the window stands survives an undo', () => {
    store().updateBoxPayload<'note'>(SAMPLE_IDS.note, { markdownContent: '改过' });
    store().saveViewport('read', { x: 0, y: -900, zoom: 1 });
    store().setView('nested');
    store().undo();
    expect(views().read.viewport).toEqual({ x: 0, y: -900, zoom: 1 });
    expect(store().snapshot!.workspace.view).toBe('nested');
  });

  it('a card that is deleted takes its lines along and leaves what the user wrote to it; undo brings it all back', () => {
    const before = store().snapshot!;
    store().removeBoxes([SAMPLE_IDS.foldB]);
    expect(store().snapshot!.treeNodes.map((n) => n.id)).not.toContain(SAMPLE_IDS.topicB); // the section it was
    store().undo();
    expect(store().snapshot!.treeNodes).toEqual(before.treeNodes);

    store().setSelectedBoxIds([SAMPLE_IDS.foldA]);
    store().removeBoxes([SAMPLE_IDS.foldA]);
    expect(box(SAMPLE_IDS.qa)).toMatchObject({ homeId: null, page: { sourceId: SAMPLE_IDS.source, page: 3 } }); // the first page of the card
    expect(ids()).not.toContain(SAMPLE_IDS.foldA);
    expect(ids()).toContain(SAMPLE_IDS.qa);
    expect(store().snapshot!.edges).toEqual([]);
    expect(store().ui.selectedBoxIds).toEqual([]);

    store().undo();
    expect(ids()).toEqual(before.boxes.map((b) => b.id));
    expect(store().snapshot!.edges).toEqual(before.edges);
  });

  it('what is not there any more is neither picked nor open nor looked at alone, also when one has gone back a step', () => {
    store().setBranch(SAMPLE_IDS.topicB);
    store().setSelectedBoxIds([SAMPLE_IDS.foldB, SAMPLE_IDS.note]);
    store().openBox(SAMPLE_IDS.interactive);
    store().removeBoxes([SAMPLE_IDS.foldB, SAMPLE_IDS.interactive]);
    expect(store().ui).toMatchObject({ selectedBoxIds: [SAMPLE_IDS.note], branchId: null, openBoxId: null });
    const note = createBox({ type: 'note', workspaceId: 'ws_sample' });
    store().addBox(note);
    store().setSelectedBoxIds([note.id]);
    store().undo();
    expect(store().ui.selectedBoxIds).toEqual([]);
  });

  it('a line is drawn once between two cards, can be renamed, and goes; each is one step', () => {
    const line = createEdge({ id: 'e_new', workspaceId: 'ws_sample', sourceBoxId: SAMPLE_IDS.foldB, targetBoxId: SAMPLE_IDS.foldA, relationType: 'example' });
    const edge = () => store().snapshot!.edges.find((e) => e.id === 'e_new');
    store().addEdge(line);
    store().addEdge(line);
    expect(store().snapshot!.edges).toHaveLength(2);
    store().updateEdge('e_new', { relationType: 'custom', label: '反例' });
    expect(edge()).toMatchObject({ relationType: 'custom', label: '反例' });
    store().removeEdges(['e_new']);
    expect(edge()).toBeUndefined();
    store().undo();
    store().undo();
    expect(edge()).toMatchObject({ relationType: 'example', label: null });
  });

  it('where the view stands and the name the library keeps are saved, without saying 「未保存」', async () => {
    store().saveViewport('read', { x: 0, y: 120, zoom: 1 });
    store().setWorkspaceTitle('第三讲');
    expect(store().saveStatus).toBe('idle');
    await vi.advanceTimersByTimeAsync(600);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].workspace).toMatchObject({ title: '第三讲', views: { read: { viewport: { y: 120 } } } });
    expect(store().saveStatus).toBe('idle');
    // with a change of one's own among them, it is said as always
    store().saveViewport('read', { x: 0, y: 240, zoom: 1 });
    store().setLevel('topic');
    expect(store().saveStatus).toBe('pending');
    await vi.advanceTimersByTimeAsync(600);
    expect(store().saveStatus).toBe('saved');
  });

  it('flushSave sends pending changes immediately', async () => {
    store().setLevel('topic');
    await store().flushSave();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0][0].workspace.views.read.level).toBe('topic');
  });

  it('flushSave tries a save that failed again: what is on the canvas is still unsaved', async () => {
    save.mockRejectedValueOnce(new Error('server restarting'));
    store().updateBoxPayload<'note'>(SAMPLE_IDS.note, { markdownContent: 'kept' });
    await store().flushSave();
    expect(store().saveStatus).toBe('error');
    expect(save).toHaveBeenCalledTimes(1);

    await store().flushSave(); // nothing new was changed; the failed save is what there is to flush
    expect(save).toHaveBeenCalledTimes(2);
    expect(store().saveStatus).toBe('saved');
    expect(store().saveError).toBeNull();
    expect((save.mock.calls[1][0].boxes.find((b) => b.id === SAMPLE_IDS.note) as NoteBox).payload.markdownContent).toBe('kept');

    await store().flushSave(); // and once it is saved there is nothing left to send
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('addFromServer adds what is new, which is nothing to undo, and leaves what is there as it is', () => {
    const { treeNodes } = store().snapshot!;
    const node = { ...treeNodes[0], id: 'tn_new', order: 9 };
    store().addFromServer({ boxes: [box(SAMPLE_IDS.foldB), createBox({ type: 'fold', workspaceId: 'ws_sample', id: 'f_new' })], treeNodes: [{ ...treeNodes[2], title: '别的' }, node] });
    expect(ids().filter((id) => id === SAMPLE_IDS.foldB)).toHaveLength(1);
    expect(box('f_new')).toBeDefined();
    expect(store().snapshot!.treeNodes).toEqual([...treeNodes, node]);
    expect(store().canUndo()).toBe(false);
  });

  it('what came from the server is still there when something from before it is undone or done again', () => {
    store().updateBoxPayload<'note'>(SAMPLE_IDS.note, { markdownContent: '改过' });
    const node = { ...store().snapshot!.treeNodes[0], id: 'tn_new', order: 9 };
    store().addFromServer({ boxes: [createBox({ type: 'fold', workspaceId: 'ws_sample', id: 'f_new' })], treeNodes: [node] });
    store().updateBoxPayload<'fold'>('f_new', { status: 'ready' }, { history: false });
    const isThere = () => {
      expect(box('f_new')).toMatchObject({ payload: { status: 'ready' } });
      expect(store().snapshot!.treeNodes.map((n) => n.id)).toContain('tn_new');
    };
    store().undo();
    expect(box(SAMPLE_IDS.note)).not.toMatchObject({ payload: { markdownContent: '改过' } });
    isThere();
    store().redo();
    expect(box(SAMPLE_IDS.note)).toMatchObject({ payload: { markdownContent: '改过' } });
    isThere();
  });

  it('addFromServer leaves out what belongs to another document than the one that is open', async () => {
    // an answer for the document that was open when it was asked for, arriving after the user has opened another one
    const sample = store().snapshot!;
    const strayBox = createBox({ type: 'fold', workspaceId: 'ws_other', id: 'f_stray' });
    const strayNode = { ...sample.treeNodes[0], id: 'tn_stray', workspaceId: 'ws_other' };
    const strayEdge = createEdge({ workspaceId: 'ws_other', sourceBoxId: 'f_stray', targetBoxId: 'f_stray2', relationType: 'next' });
    const straySource = { ...sample.sources[0], id: 'src_stray', workspaceId: 'ws_other' };
    store().addFromServer({ boxes: [strayBox], treeNodes: [strayNode], edges: [strayEdge], sources: [straySource] });
    expect(store().snapshot).toBe(sample);
    await vi.advanceTimersByTimeAsync(600);
    expect(save).not.toHaveBeenCalled(); // nothing changed, so nothing is sent

    // what does belong here is still taken, also when it arrives together with what does not
    store().addFromServer({ boxes: [strayBox, createBox({ type: 'fold', workspaceId: 'ws_sample', id: 'f_mine' })] });
    expect(ids()).toEqual([...sample.boxes.map((b) => b.id), 'f_mine']);
  });

  it('asking for a place twice asks twice: a card, a section or a page', () => {
    store().focusBox(SAMPLE_IDS.foldA);
    const first = store().ui.goTo!;
    expect(first).toMatchObject({ kind: 'box', id: SAMPLE_IDS.foldA });
    store().focusBox(SAMPLE_IDS.foldA);
    expect(store().ui.goTo!.nonce).not.toBe(first.nonce);
    store().goTo({ kind: 'section', id: SAMPLE_IDS.topicB });
    expect(store().ui.goTo).toMatchObject({ kind: 'section', id: SAMPLE_IDS.topicB });
    store().goTo({ kind: 'page', sourceId: SAMPLE_IDS.source, page: 4 });
    expect(store().ui.goTo).toMatchObject({ kind: 'page', page: 4 });
  });

  it('what is open and what is filtered starts over with the next document', () => {
    store().openPdfPreview(SAMPLE_IDS.source, 4);
    store().setHidden(['highlight', 'note']);
    store().setBranch(SAMPLE_IDS.topicA);
    store().openBox(SAMPLE_IDS.interactive);
    expect(store().ui).toMatchObject({
      pdfPreview: { sourceId: SAMPLE_IDS.source, page: 4 }, hidden: ['highlight', 'note'], branchId: SAMPLE_IDS.topicA, openBoxId: SAMPLE_IDS.interactive,
    });
    store().loadSnapshot(makeSampleSnapshot());
    expect(store().ui).toMatchObject({ pdfPreview: null, hidden: [], branchId: null, openBoxId: null, goTo: null, selectedBoxIds: [] });
  });
});
