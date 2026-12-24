// Past papers: a document of questions is a paper (Workspace.exam),
// each of its questions a card that says where it is from, and 「考过」 links lead from a question to what it tests.
import { t } from './i18n';
import type { ExamInfo, ExamQuestion, LibraryNode } from './types';

const named = (...parts: Array<string | null>) => parts.filter((p) => p?.trim()).join(' ');

/** 2023 期末. */
export const paperName = ({ year, name }: ExamInfo): string => named(year, name);

const bare = (s: string) => s.replace(/\s+/g, '').toLowerCase();

/** Whether a title says which paper it is already: 2023期末 says 2023 期末. */
export const namesPaper = (title: string, exam: ExamInfo): boolean => bare(title).includes(bare(paperName(exam)));

/** Q3(a); a question that is not numbered by a figure goes by what it is called. */
export const numberOf = (number: string) => (/^\d/.test(number) ? `Q${number}` : number);

/** 2023 期末 Q3(a). */
export const questionLabel = ({ year, exam, number }: ExamQuestion): string => named(year, exam, numberOf(number));

/** The newest year first, those without one last; in a year by name. */
export function byYear(a: ExamInfo, b: ExamInfo): number {
  if (a.year !== b.year) {
    if (a.year === null || b.year === null) return a.year === null ? 1 : -1;
    return b.year.localeCompare(a.year, undefined, { numeric: true });
  }
  return a.name.localeCompare(b.name, 'zh', { numeric: true });
}

export interface CourseAround {
  folderId: string;
  lectures: string[];
  exams: string[];
}

function inside(nodes: LibraryNode[]): Pick<CourseAround, 'lectures' | 'exams'> {
  const documents = (list: LibraryNode[]): Extract<LibraryNode, { kind: 'document' }>[] => list.flatMap((n) => (n.kind === 'folder' ? documents(n.children) : [n]));
  const all = documents(nodes);
  return { lectures: all.filter((d) => !d.exam).map((d) => d.id), exams: all.filter((d) => d.exam).map((d) => d.id) };
}

/** The course a document belongs to: the nearest folder around it that has lectures (past papers often have a folder of
 * their own in it), else the folder it is in; null outside any folder. */
export function courseAround(tree: LibraryNode[], documentId: string): CourseAround | null {
  const around = (nodes: LibraryNode[]): Extract<LibraryNode, { kind: 'folder' }>[] | null => {
    for (const n of nodes) {
      if (n.id === documentId) return [];
      const deeper = n.kind === 'folder' ? around(n.children) : null;
      if (n.kind === 'folder' && deeper) return [...deeper, n];
    }
    return null;
  };
  const folders = (around(tree) ?? []).map((f) => ({ folderId: f.id, ...inside(f.children) }));
  return folders.find((f) => f.lectures.length) ?? folders[0] ?? null;
}

/** The papers of whose course a lecture is. */
export const papersAbout = (tree: LibraryNode[], lectureId: string): string[] => inside(tree).exams.filter((id) => courseAround(tree, id)?.lectures.includes(lectureId));

/** What stands in the tree for all the papers of a folder. */
export const pastPapers = (): string => t('往年考题');
