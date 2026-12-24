// 连线: after it one presses a card and then another, and they are linked; or one has the model look for links.
import { Route, Sparkles } from 'lucide-react';
import { useRef } from 'react';
import { isCourseWorkspaceId } from '../../../shared/course';
import { t } from '../../../shared/i18n';
import { findLinks, useFindingLinks } from '../../store/findingLinks';
import { useIngestRunning } from '../../store/ingestActivity';
import { canLink, startLinking, stopLinking, useLinking } from '../../store/linking';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { POPOVER_TOP } from '../../utils/chromeLayout';
import { usePanelShift } from '../../utils/usePanelShift';
import { GlassSurface } from '../ui/GlassSurface';
import { GlassPillButton, PlainButton } from './controls';

const PANEL_WIDTH = 220;

/** `offline`: the local service, which asks the model, cannot be reached. */
export function LinkingButton({ offline = false }: { offline?: boolean }) {
  const { on, from } = useLinking();
  const enough = useWorkspaceStore(canLink);
  const id = useWorkspaceStore((s) => s.snapshot?.workspace.id ?? '');
  const inCourse = isCourseWorkspaceId(id);
  const isImporting = useIngestRunning(id); // links them itself once the cards are written
  const isFinding = useFindingLinks((all) => all[id]?.isRunning ?? false);
  const ref = useRef<HTMLDivElement>(null);
  const open = on && from === null;
  const shift = usePanelShift(ref, open, PANEL_WIDTH);
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <GlassPillButton iconOnly aria-label={t('连线')} title={t('连线（L）')} active={on} disabled={!enough} onClick={() => (on ? stopLinking() : startLinking())}>
        <Route size={18} />
      </GlassPillButton>
      {open ? (
        <GlassSurface
          solid
          radius="info"
          style={{
            position: 'absolute', right: -shift, top: POPOVER_TOP, width: PANEL_WIDTH, boxSizing: 'border-box', padding: '12px 16px 16px', zIndex: 30,
            display: 'flex', flexDirection: 'column', gap: 12,
          }}
        >
          <span role="status" className="sk-text-caption" style={{ color: 'var(--sk-ink)' }}>{t('先点一张卡片，再点另一张')}</span>
          <PlainButton
            title={inCourse ? t('AI 读各讲的卡片，建议后面的讲用到了前面哪一讲的什么：虚线是建议，点一下连上，点 ✕ 不要') : t('AI 读所有的卡片，把有关系的连起来')}
            disabled={offline || isImporting || isFinding}
            onClick={() => void findLinks()}
            style={{ justifyContent: 'center' }}
          >
            <Sparkles size={14} aria-hidden />{inCourse ? t('让 AI 找跨讲联系') : t('让 AI 找联系')}
          </PlainButton>
        </GlassSurface>
      ) : null}
    </div>
  );
}
