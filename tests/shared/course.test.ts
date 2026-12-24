// A course is one snapshot made of all its lectures and of what the course has itself, and back again.
import { describe, expect, it } from 'vitest';
import type { AskRecord } from '../../src/shared/ask';
import { courseWorkspaceId, documentOfNode, isContainer, lectureNumbers, lectureOrder, lecturesOf, mayGo, mergeCourse, settleCourse, splitCourse, touchedDocuments, type CourseParts } from '../../src/shared/course';
import { createBox, createEdge } from '../../src/shared/factories';
import { addSection, moveCard, moveSection, removeSection, renameSection, spotAt } from '../../src/shared/framework';
import type { CanvasBox, FoldBox, KnowledgeTreeNode, LibraryFolder, WorkspaceSnapshot } from '../../src/shared/types';
import { documentOf, emptyCourse, folderOf, lectureOf } from '../helpers/course';
import { cardId, nodeId, shape } from '../helpers/lecture';
import { paperOf } from '../helpers/paper';

const one = lectureOf('ws_1', {
  title: '第一讲',
  tree: [{ title: 'A', kids: [{ title: 'a', pages: [1, 2] }, { title: 'b', pages: [3, 3] }] }, { title: 'B', pages: [4, 5] }],
  links: [['a', 'b', 'next']],
});
const two = lectureOf('ws_2', {
  title: '第二讲',
  tree: [{ title: 'C', kids: [{ title: 'c', pages: [1, 4] }, { title: 'mine', mine: [] }] }, { title: 'D', pages: [5, 6] }],
});
const FOLDER = 'fld_ml';
const COURSE = courseWorkspaceId(FOLDER);
const folder = (...lectures: WorkspaceSnapshot[]): LibraryFolder => folderOf(FOLDER, '机器学习', lectures.map(documentOf));
const parts = (over: Partial<CourseParts> = {}): CourseParts => ({ courses: [emptyCourse(FOLDER, '机器学习')], lectures: [one, two], links: [], ...over });
const merged = (over: Partial<CourseParts> = {}, f = folder(one, two)) => mergeCourse(f, parts(over));
const box = (s: WorkspaceSnapshot, id: string) => s.boxes.find((b) => b.id === id)!;
const spot = (s: WorkspaceSnapshot, side: 'in' | 'before' | 'after', id: string | null) => spotAt(s, { side, id })!;
const docs = (split: ReturnType<typeof splitCourse>) => new Map(split.documents.map((d) => [d.workspace.id, d]));
const strip = (s: WorkspaceSnapshot) => ({ ...s, workspace: { ...s.workspace, updatedAt: '' }, sources: [] });

describe('问答记录 of the course', () => {
  const asked = (id: string, documentId: string): AskRecord[] => [{ id, question: '?', scope: { documentIds: [documentId], sectionId: null }, answer: { excerpts: [], said: [], outside: ['x'] }, createdAt: '2026-12-20T00:00:00.000Z' }];

  it('are its own: those of its lectures are not in it, and saving it says nothing about them', () => {
    const own = { ...emptyCourse(FOLDER, '机器学习'), asked: asked('c', 'ws_1') };
    const { snapshot, course } = merged({ courses: [own], lectures: [{ ...one, asked: asked('l', 'ws_1') }, two] });
    expect(snapshot.asked).toEqual(own.asked);
    const split = docs(splitCourse(snapshot, course));
    expect(split.get(COURSE)!.asked).toEqual(own.asked);
    expect('asked' in split.get('ws_1')!).toBe(false);
    expect('asked' in split.get('ws_2')!).toBe(false);
    expect('asked' in merged().snapshot).toBe(false);
  });

  it('a question asked changes the course itself, and no lecture', () => {
    const { snapshot, course } = merged();
    expect([...touchedDocuments(snapshot, { ...snapshot, asked: asked('c', 'ws_1') }, course).documents]).toEqual([COURSE]);
  });
});

describe('one snapshot for the course', () => {
  it('has the course at the root, a branch for each lecture in the order of the folder, and under it its own chapters', () => {
    const { snapshot } = merged();
    expect(snapshot.workspace.id).toBe(COURSE);
    expect(snapshot.workspace.title).toBe('机器学习');
    expect(shape(snapshot)).toBe('第一讲(A(a b) B) 第二讲(C(c mine) D)');
    expect(shape(mergeCourse(folder(two, one), parts()).snapshot)).toBe('第二讲(C(c mine) D) 第一讲(A(a b) B)');
    expect(snapshot.edges.map((e) => e.id)).toEqual(['ws_1 edge 0']);
    expect(snapshot.sources.map((s) => s.id)).toEqual(['src ws_1', 'src ws_2']);
    expect(box(snapshot, cardId('c')).workspaceId).toBe('ws_2');
  });

  it('knows which names stand for a lecture, and which document a section belongs to', () => {
    const { snapshot, course } = merged();
    expect(isContainer(course, 'ws_1')).toBe(true);
    expect(isContainer(course, nodeId('A'))).toBe(false);
    expect(documentOfNode(snapshot, course, nodeId('a'))).toBe('ws_1');
    expect(documentOfNode(snapshot, course, 'ws_2')).toBe('ws_2');
    expect(documentOfNode(snapshot, course, null)).toBe(COURSE);
  });

  it('opens in its tree, to be read a sentence at a time; afterwards as it was left', () => {
    expect(merged().snapshot.workspace).toMatchObject({ view: 'tree', views: { read: { level: 'takeaway' } } });
    const own = emptyCourse(FOLDER, '机器学习');
    const left = { ...own, workspace: { ...own.workspace, view: 'read' as const, views: { ...own.workspace.views, read: { level: 'full' as const, viewport: { x: 0, y: -900, zoom: 1 } } } } };
    expect(merged({ courses: [left] }).snapshot.workspace).toMatchObject({ view: 'read', views: { read: { level: 'full' } } });
  });

  it('numbers its lectures in their order; what is the course’s own is none of them', () => {
    const { snapshot, course } = merged();
    expect([...lectureNumbers(snapshot, course)]).toEqual([['ws_1', 1], ['ws_2', 2]]);
    const swapped = { ...snapshot, treeNodes: snapshot.treeNodes.map((n) => (n.id === 'ws_1' ? { ...n, order: 9 } : n)) };
    expect([...lectureNumbers(swapped, course)]).toEqual([['ws_2', 1], ['ws_1', 2]]);
  });

  it('puts the course’s own sections where they were among the lectures, and the links between two lectures in', () => {
    const own = emptyCourse(FOLDER, '机器学习');
    own.treeNodes.push({ id: 'n_key', workspaceId: COURSE, parentId: null, title: '期末重点', order: 1 });
    own.boxes.push(createBox({ type: 'fold', workspaceId: COURSE, id: 'k1', treeNodeId: 'n_key', payload: { title: '期末重点', status: 'ready' } }));
    const far = createEdge({ id: 'far', workspaceId: COURSE, sourceBoxId: cardId('c'), targetBoxId: cardId('a'), relationType: 'derive' });
    const { snapshot } = merged({ courses: [own], links: [far] });
    expect(shape(snapshot)).toBe('第一讲(A(a b) B) 期末重点 第二讲(C(c mine) D)');
    expect(snapshot.edges.map((e) => e.id)).toEqual(['ws_1 edge 0', 'far']);
  });

  it('keeps the cards that have no section in their lecture, and sections whose parent is gone as its chapters', () => {
    const loose = { ...one, boxes: [...one.boxes, createBox({ type: 'fold', workspaceId: 'ws_1', id: 'loose', payload: { title: '散卡', status: 'ready' } })] };
    const orphan = { ...two, treeNodes: [...two.treeNodes, { id: 'n_o', workspaceId: 'ws_2', parentId: 'gone', title: 'O', order: 9 }] };
    const { snapshot, course } = mergeCourse(folder(loose, orphan), parts({ lectures: [loose, orphan] }));
    expect(shape(snapshot)).toBe('第一讲[散卡](A(a b) B) 第二讲(C(c mine) D O∅)');
    const back = docs(splitCourse(snapshot, course));
    expect((box(back.get('ws_1')!, 'loose') as FoldBox).treeNodeId).toBeNull();
    expect(back.get('ws_2')!.treeNodes.find((n) => n.id === 'n_o')!.parentId).toBeNull();
  });

  it('shows a semester as its courses, each with its own lectures', () => {
    const semester = folderOf('fld_sem', '第二学期', [folderOf(FOLDER, '机器学习', [documentOf(one)]), folderOf('fld_cv', '视觉', [documentOf(two)])]);
    const { snapshot, course } = mergeCourse(semester, {
      courses: [emptyCourse('fld_sem', '第二学期'), emptyCourse(FOLDER, '机器学习'), emptyCourse('fld_cv', '视觉')],
      lectures: [one, two],
      links: [],
    });
    expect(snapshot.workspace.id).toBe(courseWorkspaceId('fld_sem'));
    expect(shape(snapshot)).toBe('机器学习(第一讲(A(a b) B)) 视觉(第二讲(C(c mine) D))');
    expect(isContainer(course, 'fld_cv')).toBe(true);
    expect(documentOfNode(snapshot, course, 'fld_cv')).toBe(courseWorkspaceId('fld_cv'));
  });
});

describe('back into its documents', () => {
  it('gives each lecture back as it was', () => {
    const { snapshot, course } = merged();
    const back = docs(splitCourse(snapshot, course));
    expect(strip(back.get('ws_1')!)).toEqual(strip(one));
    expect(strip(back.get('ws_2')!)).toEqual(strip(two));
    expect(back.get(COURSE)!.treeNodes).toEqual([]);
    expect(splitCourse(snapshot, course).links).toEqual([]);
  });

  it('writes a new name of a lecture into it, and of a chapter into its lecture', () => {
    const { snapshot, course } = merged();
    const renamed = renameSection(renameSection(snapshot, 'ws_2', '第二讲 · 滤波'), nodeId('A'), '角点');
    const back = docs(splitCourse(renamed, course));
    expect(back.get('ws_2')!.workspace.title).toBe('第二讲 · 滤波');
    expect(back.get('ws_1')!.treeNodes.find((n) => n.id === nodeId('A'))!.title).toBe('角点');
  });

  it('gives the order of the lectures for the folder', () => {
    const { snapshot, course } = merged();
    expect(lectureOrder(snapshot, course)).toEqual([{ folderId: FOLDER, ids: ['ws_1', 'ws_2'] }]);
    const swapped = moveSection(snapshot, 'ws_2', spot(snapshot, 'before', 'ws_1'));
    expect(lectureOrder(swapped, course)).toEqual([{ folderId: FOLDER, ids: ['ws_2', 'ws_1'] }]);
  });

  it('keeps a section of the course’s own where it stands among the lectures', () => {
    const { snapshot, course } = merged();
    const added = settleCourse(addSection(snapshot, { id: 'n_key', title: '期末重点' }, spot(snapshot, 'after', 'ws_1')), course);
    expect(shape(added)).toBe('第一讲(A(a b) B) 期末重点∅ 第二讲(C(c mine) D)');
    const split = splitCourse(added, course);
    const own = docs(split).get(COURSE)!;
    expect(own.treeNodes).toEqual([expect.objectContaining({ id: 'n_key', workspaceId: COURSE, parentId: null, order: 1 })]);
    const again = mergeCourse(folder(one, two), { courses: [own], lectures: [docs(split).get('ws_1')!, docs(split).get('ws_2')!], links: split.links });
    expect(shape(again.snapshot)).toBe('第一讲(A(a b) B) 期末重点∅ 第二讲(C(c mine) D)');
  });

  it('carries a card of the user’s own into another lecture, with what was added to it, and its links become links between two lectures', () => {
    const note = createBox({ type: 'note', workspaceId: 'ws_2', id: 'note', homeId: cardId('mine') });
    const linked = createEdge({ id: 'inner', workspaceId: 'ws_2', sourceBoxId: cardId('c'), targetBoxId: cardId('mine'), relationType: 'example' });
    const withMore = { ...two, boxes: [...two.boxes, note], edges: [linked] };
    const { snapshot, course } = mergeCourse(folder(one, withMore), parts({ lectures: [one, withMore] }));
    const moved = settleCourse(moveCard(snapshot, cardId('mine'), spot(snapshot, 'in', nodeId('B'))), course);
    expect(box(moved, cardId('mine')).workspaceId).toBe('ws_1');
    expect(box(moved, 'note').workspaceId).toBe('ws_1');
    const split = splitCourse(moved, course);
    const back = docs(split);
    expect(back.get('ws_1')!.boxes.map((b) => b.id)).toEqual(expect.arrayContaining([cardId('mine'), 'note']));
    expect(back.get('ws_2')!.boxes.map((b) => b.id)).not.toContain(cardId('mine'));
    expect(back.get('ws_2')!.edges).toEqual([]);
    expect(split.links.map((e) => e.id)).toEqual(['inner']);
  });

  it('a card of the user’s own made for a page lets go of the page when it goes to another lecture', () => {
    const forPage = lectureOf('ws_2', { title: '第二讲', tree: [{ title: 'C', kids: [{ title: 'c', pages: [1, 4] }, { title: 'mine', mine: [2, 2] }] }] });
    const { snapshot, course } = mergeCourse(folder(one, forPage), parts({ lectures: [one, forPage] }));
    expect((box(snapshot, cardId('mine')) as FoldBox).payload).toMatchObject({ sourceId: 'src ws_2', pages: [2, 2] });
    const moved = settleCourse(moveCard(snapshot, cardId('mine'), spot(snapshot, 'in', nodeId('B'))), course);
    const card = box(moved, cardId('mine')) as FoldBox;
    expect(card.payload.sourceId).toBeNull();
    expect(card.payload.pages).toBeUndefined();
  });

  it('what is made in the course belongs to the lecture it is made in, or to the course', () => {
    const { snapshot, course } = merged();
    const made = (s: WorkspaceSnapshot, b: CanvasBox) => ({ ...s, boxes: [...s.boxes, b] });
    let s = addSection(snapshot, { id: 'n_new', title: '新的一节' }, spot(snapshot, 'in', nodeId('A')));
    s = made(s, createBox({ type: 'fold', workspaceId: COURSE, id: 'k_new', treeNodeId: 'n_new', payload: { title: '新卡片' } }));
    s = addSection(s, { id: 'n_top', title: '期末重点' }, spot(s, 'in', null));
    const settled = settleCourse(s, course);
    expect(settled.treeNodes.find((n) => n.id === 'n_new')!.workspaceId).toBe('ws_1');
    expect(box(settled, 'k_new').workspaceId).toBe('ws_1');
    expect(settled.treeNodes.find((n) => n.id === 'n_top')!.workspaceId).toBe(COURSE);
    expect(settleCourse(settled, course)).toBe(settled);
  });

  it('a section that goes takes its cards out of its lecture', () => {
    const { snapshot, course } = merged();
    const back = docs(splitCourse(removeSection(snapshot, nodeId('C')), course));
    expect(back.get('ws_2')!.boxes.map((b) => b.id)).toEqual([cardId('D')]);
  });
});

describe('what changed since the last save', () => {
  const touched = (before: WorkspaceSnapshot, after: WorkspaceSnapshot, course: ReturnType<typeof merged>['course']) => {
    const { documents, links } = touchedDocuments(before, after, course);
    return { documents: [...documents].sort(), links };
  };

  it('is the documents something in them changed in, and whether a link between two of them did', () => {
    const { snapshot, course } = merged();
    expect(touched(snapshot, snapshot, course)).toEqual({ documents: [], links: false });
    expect(touched(snapshot, renameSection(snapshot, nodeId('a'), '角点'), course)).toEqual({ documents: ['ws_1'], links: false });
    expect(touched(snapshot, { ...snapshot, workspace: { ...snapshot.workspace, view: 'tree' } }, course)).toEqual({ documents: [COURSE], links: false });
    const far = createEdge({ workspaceId: COURSE, sourceBoxId: cardId('c'), targetBoxId: cardId('a'), relationType: 'derive' });
    expect(touched(snapshot, { ...snapshot, edges: [...snapshot.edges, far] }, course)).toEqual({ documents: [], links: true });
    const inner = createEdge({ workspaceId: COURSE, sourceBoxId: cardId('c'), targetBoxId: cardId('D'), relationType: 'derive' });
    expect(touched(snapshot, { ...snapshot, edges: [...snapshot.edges, inner] }, course)).toEqual({ documents: ['ws_2'], links: false });
  });

  it('a card that goes to another lecture changes both, and its links', () => {
    const linked = createEdge({ id: 'inner', workspaceId: 'ws_2', sourceBoxId: cardId('c'), targetBoxId: cardId('mine'), relationType: 'example' });
    const withLink = { ...two, edges: [linked] };
    const { snapshot, course } = mergeCourse(folder(one, withLink), parts({ lectures: [one, withLink] }));
    const moved = settleCourse(moveCard(snapshot, cardId('mine'), spot(snapshot, 'in', nodeId('B'))), course);
    expect(touched(snapshot, moved, course)).toEqual({ documents: ['ws_1', 'ws_2'], links: true });
  });
});

describe('the past papers of a course', () => {
  const p22 = paperOf('ws_p22', { year: '2022', name: '期末' }, [{ title: 'Q1 k', number: '1' }]);
  const p23 = paperOf('ws_p23', { year: '2023', name: '期末' }, [{ title: 'Q1 h', number: '1' }]);
  const l1 = lectureOf('ws_l1', { title: 'L1', tree: [{ title: 'x', pages: [1, 1] }] });
  const l2 = lectureOf('ws_l2', { title: 'L2', tree: [{ title: 'y', pages: [1, 1] }] });
  const kids = (s: { treeNodes: KnowledgeTreeNode[] }, parentId: string | null) => s.treeNodes.filter((n) => n.parentId === parentId).sort((a, b) => a.order - b.order).map((n) => n.id);
  const folder = folderOf('fld_p', 'P', [documentOf(p22), documentOf(l1), documentOf(p23), documentOf(l2)]);
  const merged = () => mergeCourse(folder, { courses: [], lectures: [p22, l1, p23, l2], links: [] });

  it('stand in a branch of their own at the end, the newest first, and are not counted as lectures', () => {
    const { snapshot, course } = merged();
    expect(kids(snapshot, null)).toEqual(['ws_l1', 'ws_l2', 'exams_fld_p']);
    expect(kids(snapshot, 'exams_fld_p')).toEqual(['ws_p23', 'ws_p22']);
    expect(lecturesOf(snapshot, course)).toEqual(['ws_l1', 'ws_l2']);
    expect(lectureOrder(snapshot, course)).toEqual([{ folderId: 'fld_p', ids: ['ws_l1', 'ws_l2'] }]);
    expect(documentOfNode(snapshot, course, 'exams_fld_p')).toBe('crs_fld_p');
  });

  it('a folder that has only papers is the branch itself', () => {
    const inner = folderOf('fld_old', '往年', [documentOf(p22), documentOf(p23)]);
    const { snapshot, course } = mergeCourse(folderOf('fld_p', 'P', [documentOf(l1), inner]), { courses: [], lectures: [l1, p22, p23], links: [] });
    expect(kids(snapshot, null)).toEqual(['ws_l1', 'fld_old']);
    expect(kids(snapshot, 'fld_old')).toEqual(['ws_p23', 'ws_p22']);
    expect(lecturesOf(snapshot, course)).toEqual(['ws_l1']);
  });

  it('the branch is saved nowhere, and each paper as it was', () => {
    const { snapshot, course } = merged();
    const { documents } = splitCourse(snapshot, course);
    expect(documents.flatMap((d) => d.treeNodes).some((n) => n.id === 'exams_fld_p')).toBe(false);
    expect(documents.find((d) => d.workspace.id === 'crs_fld_p')!.workspace.title).toBe('P');
    expect(documents.find((d) => d.workspace.id === 'ws_p23')!.boxes).toEqual(p23.boxes);
  });

  it('keep their places, and nothing is put among them', () => {
    const { snapshot, course } = merged();
    expect(mayGo(snapshot, course, 'ws_p23', 'exams_fld_p')).toBe(false);
    expect(mayGo(snapshot, course, 'exams_fld_p', null)).toBe(false);
    expect(mayGo(snapshot, course, 'ws_l1', 'exams_fld_p')).toBe(false);
    expect(mayGo(snapshot, course, 'ws_l1', null)).toBe(true);
  });
});
