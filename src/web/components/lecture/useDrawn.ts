// What the canvas draws right now: the open document in its view, with its pieces where they stand.
import { createContext, useEffect, useMemo, useState, type RefObject } from 'react';
import type { Language } from '../../../shared/i18n';
import type { Outline } from '../../../shared/outline';
import type { Arrangement, LectureView, Size, TextLevel } from '../../../shared/types';
import { isContainer, lectureNumbers } from '../../../shared/course';
import { useArranging } from '../../store/arranging';
import { awayTags, useAway } from '../../store/away';
import { useShut } from '../../store/branches';
import { courseOf, useCourse } from '../../store/courseState';
import { useExamLinks, type ExamLinks } from '../../store/exams';
import { useLanguage } from '../../store/language';
import { useResizing } from '../../store/resizing';
import { shownOutlineIn } from '../../store/lecture';
import { loadPageShapes, ratioOf, shapesKnown, usePageShapes } from '../../store/pageShapes';
import { useWorkspaceStore } from '../../store/workspaceStore';
import type { Shown } from '../../views/follow';
import { arrangementOf, orderKey, orderOf } from '../../views/nestedLayout';
import { partsOf, withinLectures } from '../../views/courseLook';
import { foldAway } from '../../views/folds';
import { sceneOf, type Scene } from '../../views/scene';
import type { SizeBook } from './sizes';

export interface Drawn extends Shown {
  scene: Scene;
  /** The way the lecture is looked at: the view, how much text, which part of it. */
  look: string;
  /** Sections and cards shown in full among what is folded. */
  opened: ReadonlySet<string>;
  /** Every piece has been measured; until then some of them stand where a guess puts them. */
  settled: boolean;
  /** What past papers asked for. */
  exams?: ExamLinks;
  /** The language of the interface: the pieces and the names of the links are drawn again in another one. */
  language: Language;
  /** The corner of a card is being dragged (store/resizing.ts). */
  resizing?: boolean;
}

/** What is drawn right now, for what is pressed on it. */
export const DrawnContext = createContext<RefObject<Drawn | null>>({ current: null });
/** The same for what is pressed beside the canvas (整理). */
export const drawnNow: { current: Drawn | null } = { current: null };

/** A row or a name stands for its section, a card for itself. */
const standsFor = (pieceId: string) => pieceId.replace(/^(gist|label):/, '');

/** A piece has another size in each view, with more or less text, and opened. */
export const sizeKey = (view: LectureView, level: TextLevel, pieceId: string, opened: ReadonlySet<string>) =>
  `${view}/${level}/${pieceId}${opened.has(standsFor(pieceId)) ? '+' : ''}`;

/** What the boxes were arranged like in this sitting is kept under these, the best first: with these very cards, which is
 * how one wants them back when a card is carried back, or else the last time; with as much text, or else any. */
const arrangedUnder = (outline: Outline, look: string, part: string): string[] => {
  const order = orderOf(outline);
  return [look + order, part + order, look, part];
};
const KEPT = 400;

const guess = (id: string): Size => (id.startsWith('gist:') ? { w: 640, h: 96 } : /^(label:|root$)/.test(id) ? { w: 160, h: 30 } : { w: 256, h: 160 });

export function useDrawn(book: SizeBook, version: number): Drawn | null {
  const shown = useWorkspaceStore(shownOutlineIn);
  const shut = useShut();
  // a course is drawn as its lectures are: lines within their chapters (courseLook.ts)
  const open = useCourse((c) => c.open);
  const course = useWorkspaceStore((s) => (open && courseOf(s.snapshot) === open ? open.course : null));
  const suggestions = useCourse((c) => c.suggestions);
  const away = useAway((a) => a.links);
  const awayFor = useAway((a) => a.forId);
  const branchId = useWorkspaceStore((s) => s.ui.branchId);
  const hidden = useWorkspaceStore((s) => s.ui.hidden);
  const snapshotId = useWorkspaceStore((s) => s.snapshot?.workspace.id);
  const edges = useWorkspaceStore((s) => s.snapshot?.edges);
  const sources = useWorkspaceStore((s) => s.snapshot?.sources);
  const view = useWorkspaceStore((s) => s.snapshot?.workspace.view ?? 'read');
  const level = useWorkspaceStore((s) => s.snapshot?.workspace.views[s.snapshot.workspace.view].level ?? 'full');
  const openedIds = useWorkspaceStore((s) => s.ui.opened[s.snapshot?.workspace.view ?? 'read']);
  const shapes = usePageShapes();
  const language = useLanguage();
  const resizing = useResizing((r) => r.now);

  useEffect(() => sources?.forEach((s) => void loadPageShapes(s)), [sources]);
  const ready = !!sources && shapesKnown(shapes, sources);
  /** How the boxes were arranged, the newest last: a change leaves them there (see nestedLayout). */
  const [arranged] = useState(() => new Map<string, Arrangement>());
  // a course by the names of its chapters, all of it on one page
  const onePage = course !== null && view === 'nested' && level === 'topic';
  const folding = view === 'tree' || onePage;
  const part = JSON.stringify(onePage ? [branchId, hidden, 'one page'] : [branchId, hidden]);
  /** How they stood when the document was left, or before the step that was undone. */
  const kept = useWorkspaceStore((s) => s.snapshot?.workspace.views.nested.arranged ?? null);
  const plain = branchId === null && hidden.length === 0 && !onePage;
  // after 整理 they are arranged anew, once
  const anew = useArranging((s) => s.anew);
  const [arrangedAt, setArrangedAt] = useState(anew);

  const exams = useExamLinks();
  const treeNodes = useWorkspaceStore((s) => s.snapshot?.treeNodes);
  const { numbers, parts } = useMemo(() => {
    const { snapshot } = useWorkspaceStore.getState();
    if (!course || !snapshot || !shown) return {};
    return { numbers: lectureNumbers(snapshot, course), parts: partsOf(shown, snapshot, course) };
    // what they are made from of the snapshot is the sections and the files
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [course, shown, treeNodes, sources]);

  const drawn = useMemo(() => {
    if (!shown || !edges || !sources || !ready) return null;
    const outline = folding ? foldAway(shown, shut) : shown;
    const within = course ? (o: Outline) => withinLectures(o, (id) => isContainer(course, id)) : undefined;
    const opened = new Set(openedIds);
    let settled = true;
    const sizeOf = (id: string): Size => {
      const size = book.get(sizeKey(view, level, id, opened));
      if (!size) settled = false;
      return size?.h ? size : guess(id);
    };
    const onlyCited = branchId !== null || hidden.length > 0;
    const look = JSON.stringify([view, level, branchId, hidden]);
    const own = plain && kept?.order === orderKey(outline) ? kept : undefined;
    const before = view !== 'nested' || anew !== arrangedAt ? undefined : (own ?? arrangedUnder(outline, look, part).map((key) => arranged.get(key)).find(Boolean) ?? (onePage ? null : kept) ?? undefined);
    const scene = sceneOf({ outline, edges, sources, view, level, opened, onlyCited, sizeOf, ratioOf: (id, page) => ratioOf(shapes, id, page), before, within, parts, numbers, suggested: course ? suggestions : undefined, away: awayFor === snapshotId ? awayTags(away) : undefined, resizing: view === 'nested' ? (resizing ?? undefined) : undefined });
    return { view, level, outline, scene, layout: scene.layout, look, opened, settled, exams, language, resizing: resizing !== null };
    // `version` stands for the sizes in the book
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book, version, shown, shut, course, parts, numbers, suggestions, away, awayFor, snapshotId, edges, sources, ready, view, level, openedIds, branchId, hidden, shapes, kept, anew, arrangedAt, exams, language, folding, onePage, resizing]);
  useEffect(() => {
    // while a corner is dragged nothing is kept: each frame is drawn from how it stood before, and let go it is kept once
    if (drawn?.view !== 'nested' || !drawn.settled || drawn.resizing) return;
    const now = arrangementOf(drawn.layout, orderKey(drawn.outline));
    for (const key of arrangedUnder(drawn.outline, drawn.look, part)) {
      arranged.delete(key);
      arranged.set(key, now);
    }
    for (const key of arranged.keys()) {
      if (arranged.size <= KEPT) break;
      arranged.delete(key);
    }
    if (plain) useWorkspaceStore.getState().keepArrangement(now);
    setArrangedAt(anew);
  }, [arranged, drawn, part, plain, anew]);
  return drawn;
}
