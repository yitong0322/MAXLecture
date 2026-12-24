// 往年考题 at what they test: 「考过 3 次」 beside a point of the lectures, a click on it lists the questions; and beside a
// question that is picked, the points it tests.
import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { t } from '../../../shared/i18n';
import { namesPaper, paperName } from '../../../shared/exams';
import type { ExamInfo, XY } from '../../../shared/types';
import { courseOf } from '../../store/courseState';
import { goToEnd, useTests, type Asked } from '../../store/exams';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { ContextMenu } from '../ui/ContextMenu';
import { ACTIONS } from '../../views/stage';

/** `still`: on something that is one button itself, and opens to where they can be pressed. */
export function AskedMark({ asked, still = false }: { asked: readonly Asked[]; still?: boolean }) {
  const [at, setAt] = useState<XY | null>(null);
  if (!asked.length) return null;
  const times = t('考过 {n} 次', { n: asked.length });
  const names = asked.map((q) => q.name).join('\n');
  if (still) return <span className="mx-asked-times" title={names}>{times}</span>;
  return (
    // a press in the menu is none on the name it was opened from
    <span className="mx-asked-at" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="mx-asked-times nodrag"
        aria-haspopup="menu"
        title={names}
        onClick={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setAt({ x: box.left, y: box.bottom + ACTIONS.gap / 2 });
        }}
      >
        {times}
      </button>
      {at ? <ContextMenu {...at} onClose={() => setAt(null)} items={asked.map((q) => ({ label: [q.name, q.title].filter(Boolean).join(' · '), onSelect: () => goToEnd(q) }))} /> : null}
    </span>
  );
}

/** What the questions test, a line each. */
export function TestedList({ questionIds }: { questionIds: readonly string[] }) {
  const tests = useTests(questionIds);
  if (!tests.length) return null;
  return (
    <div role="group" aria-label={t('考的知识点')} className="mx-tested">
      {tests.map((c) => (
        <button key={c.boxId} type="button" title={t('到「{title}」', { title: c.title })} onClick={() => goToEnd(c)}>
          <ChevronRight size={13} aria-hidden />
          <span>{c.title}</span>
        </button>
      ))}
    </div>
  );
}

/** 通读: the questions that asked for what a card says, each to go to, beside the pages it speaks about. */
export function AskedBy({ asked }: { asked: readonly Asked[] }) {
  if (!asked.length) return null;
  return (
    <div className="mx-tags">
      {asked.map((q) => (
        <button key={`${q.away ?? ''} ${q.boxId}`} type="button" className="mx-asked-times nodrag" title={t('到「{title}」', { title: q.title })} onClick={(e) => (e.stopPropagation(), goToEnd(q))} onDoubleClick={(e) => e.stopPropagation()}>
          {t('{question} 考过', { question: q.name })}
        </button>
      ))}
    </div>
  );
}

/** In a course: which paper a section stands for, if it does. */
export const usePaper = (id: string): ExamInfo | undefined => useWorkspaceStore((s) => courseOf(s.snapshot)?.course.documents[id]?.exam);

/** Which paper it is, where its name does not say it. */
export function PaperName({ id, title }: { id: string; title: string }) {
  const exam = usePaper(id);
  const name = exam && paperName(exam);
  return exam && name && !namesPaper(title, exam) ? <span className="mx-range">{name}</span> : null;
}
