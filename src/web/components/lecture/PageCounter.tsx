// Which page of the file the window is on; pressed, it takes a number to go to.
import { useMemo, useState } from 'react';
import { lectureNumbers } from '../../../shared/course';
import { t } from '../../../shared/i18n';
import { courseOf } from '../../store/courseState';
import { useSight } from '../../store/sight';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { GlassPillButton } from '../panels/controls';
import { GlassSurface } from '../ui/GlassSurface';
import { pagesText } from './words';
import './viewBar.css';

export function PageCounter() {
  const page = useSight((s) => s.page);
  const source = useWorkspaceStore((s) => s.snapshot?.sources.find((x) => x.id === page?.sourceId));
  const treeNodes = useWorkspaceStore((s) => s.snapshot?.treeNodes);
  /** In a course the pages are counted in each lecture. */
  const lecture = useMemo(() => {
    const { snapshot } = useWorkspaceStore.getState();
    const open = courseOf(snapshot);
    return open && source ? lectureNumbers(snapshot!, open.course).get(source.workspaceId) : undefined;
    // the order of the lectures is in the sections
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treeNodes, source]);
  const [draft, setDraft] = useState<string | null>(null);
  if (!page || !source?.pageCount) return null;
  const total = source.pageCount;

  if (draft === null) {
    return (
      <div style={{ pointerEvents: 'auto' }}>
        <GlassPillButton
          className="mx-counter"
          aria-label={`${lecture === undefined ? '' : `${t('第 {n} 讲', { n: lecture })} `}${t('第 {page} 页，共 {total} 页', { page: page.page, total })}`}
          title={t('{title}　点一下，输入要去的页', { title: source.title })}
          onClick={() => setDraft('')}
          style={{ gap: 5, color: 'var(--sk-ink)' }}
        >
          {pagesText([page.page, page.page], lecture)} <span>/ {total}</span>
        </GlassPillButton>
      </div>
    );
  }
  const go = () => {
    const to = Math.round(Number(draft));
    setDraft(null);
    if (draft.trim() && Number.isFinite(to)) useWorkspaceStore.getState().goTo({ kind: 'page', sourceId: source.id, page: Math.max(1, Math.min(total, to)) });
  };
  return (
    <GlassSurface radius="pill" shadow="pill" style={{ pointerEvents: 'auto' }}>
      <form
        className="mx-counter-form"
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        {lecture === undefined ? 'P.' : t('第 {n} 讲 {where}', { n: lecture, where: 'P.' })}
        <input
          autoFocus
          inputMode="numeric"
          aria-label={t('到第几页')}
          placeholder={String(page.page)}
          value={draft}
          onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
          onBlur={() => setDraft(null)}
          onKeyDown={(e) => e.key === 'Escape' && setDraft(null)}
        />
        / {total}
      </form>
    </GlassSurface>
  );
}
