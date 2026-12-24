// A past paper as an import makes it: every section a question with its own words (helpers/lecture.ts for the rest).
import type { ExamInfo, WorkspaceSnapshot } from '../../src/shared/types';
import { lectureOf } from './course';
import type { Section } from './lecture';

export interface Asked { title: string; number: string; words?: string; parts?: Asked[] }

export function paperOf(id: string, exam: ExamInfo, questions: Asked[]): WorkspaceSnapshot {
  const section = (q: Asked): Section => ({
    title: q.title,
    text: [q.words ?? `${q.title}?`],
    card: { question: { year: exam.year, exam: exam.name, number: q.number }, levels: { takeaway: `asks ${q.title}`, key: [] } },
    kids: q.parts?.map(section),
  });
  const s = lectureOf(id, { title: `${id}.pdf`, tree: questions.map(section) });
  return { ...s, workspace: { ...s.workspace, exam } };
}
