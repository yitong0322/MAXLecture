// A course is looked at as its lectures are: what is a chapter in a lecture is one in the course too. So a line between
// two cards of one chapter is drawn, and one to another chapter or another lecture comes up with the name that is
// picked; 整理 moves sections only within a chapter. The lectures (and the courses of a semester) are the containers.
import { isContainer, isPaper, lectureNumbers, type Course } from '../../shared/course';
import type { Outline, OutlineNode } from '../../shared/outline';
import type { SourceDocument, WorkspaceSnapshot } from '../../shared/types';

/** The chapters of every lecture one after another, the sections of the course's own as they are; the cards a lecture
 * has outside its framework are a chapter of their own. */
export function withinLectures(outline: Outline, isContainer: (id: string) => boolean): Outline {
  const unwrap = (n: OutlineNode): OutlineNode[] => {
    if (!isContainer(n.id)) return [n];
    const own = n.cards.length || n.folded ? [{ ...n, kids: [] }] : [];
    return [...own, ...n.kids.flatMap(unwrap)];
  };
  return { ...outline, chapters: outline.chapters.flatMap(unwrap) };
}

/** 通读 of a course is one of these after the other. */
export interface Part {
  /** The lecture or the past paper whose name begins it (or the course of a semester, whose lectures follow); null for a section of the
   * course's own, whose name is that of its chapter, and for what has no section. */
  node: OutlineNode | null;
  /** 「第 n 讲」; null for what is no lecture. */
  lecture: number | null;
  /** What is in it, as when it is opened alone. */
  outline: Outline;
  sources: SourceDocument[];
}

/** A section with all in it, `by` levels further up. */
const raised = (n: OutlineNode, by: number): OutlineNode => (by ? { ...n, depth: n.depth - by, kids: n.kids.map((k) => raised(k, by)) } : n);

export function partsOf(outline: Outline, s: WorkspaceSnapshot, course: Course): Part[] {
  const numbers = lectureNumbers(s, course);
  const { loose } = outline;
  const left = new Set(loose.extras);
  const part = (node: OutlineNode | null, chapters: OutlineNode[]): Part => ({ node, lecture: null, outline: { ...outline, chapters, loose: { cards: [], extras: [], highlights: [] } }, sources: [] });
  const walk = (n: OutlineNode): Part[] => {
    if (!isContainer(course, n.id)) return [part(null, [raised(n, n.depth)])];
    const lecture = numbers.get(n.id);
    if (lecture === undefined && !isPaper(course, n.id)) return [part(n, []), ...n.kids.flatMap(walk)];
    const extras = loose.extras.filter((e) => e.workspaceId === n.id);
    extras.forEach((e) => left.delete(e));
    const own: Part = { ...part(n, n.kids.map((k) => raised(k, n.depth + 1))), lecture: lecture ?? null, sources: s.sources.filter((x) => x.workspaceId === n.id) };
    return [{ ...own, outline: { ...own.outline, loose: { cards: n.cards, extras, highlights: loose.highlights } } }];
  };
  const parts = outline.chapters.flatMap(walk);
  if (!loose.cards.length && !left.size) return parts;
  const rest = part(null, []);
  return [...parts, { ...rest, outline: { ...rest.outline, loose: { ...loose, extras: [...left] } } }];
}
