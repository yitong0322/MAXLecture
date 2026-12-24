// What became of 让 AI 找联系, at the top right of the canvas area.
import { Loader2 } from 'lucide-react';
import { t } from '../../../shared/i18n';
import { RELATION_TYPES } from '../../../shared/types';
import { forgetFoundLinks, useFindingLinks } from '../../store/findingLinks';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { LINK_STYLES } from '../../views/links';
import { Notice } from './controls';
import { NoticeCard } from './NoticeCard';

export function LinksFound() {
  const id = useWorkspaceStore((s) => s.snapshot?.workspace.id ?? '');
  const now = useFindingLinks((all) => all[id]);
  if (!now) return null;
  const { isRunning, found, error, suggested } = now;
  const kinds = RELATION_TYPES.flatMap((kind) => ((n) => (n ? [{ kind, n }] : []))(found.filter((k) => k === kind).length));
  const title = isRunning
    ? suggested ? t('正在找各讲之间的联系') : t('正在找卡片之间的联系')
    : error ? t('没能找联系')
    : !found.length ? t('没有找到新的联系')
    : suggested ? t('AI 建议了 {n} 条跨讲联系', { n: found.length }) : t('找到 {n} 条联系', { n: found.length });
  return (
    <NoticeCard
      name={t('找联系')}
      title={isRunning ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><Loader2 size={14} className="mx-spin" color="var(--sk-primary)" aria-hidden />{title}</span> : title}
      close={isRunning ? null : { label: t('关闭提示'), act: () => forgetFoundLinks(id) }}
    >
      {kinds.length ? (
        <ul className="sk-text-caption" style={{ listStyle: 'none', margin: 0, padding: '0 0 4px', display: 'flex', flexWrap: 'wrap', gap: '4px 16px' }}>
          {kinds.map(({ kind, n }) => <li key={kind} style={{ color: LINK_STYLES[kind].color }}>{LINK_STYLES[kind].label} {n}</li>)}
        </ul>
      ) : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
    </NoticeCard>
  );
}
