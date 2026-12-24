// The second sidebar on the left, between the documents and the canvas: the knowledge framework of the open document
// (KnowledgeTreeSection). It is shown or hidden on its own and its width is changed from its right edge; both are
// remembered on this computer. While it is hidden, as it is beside the tree, a button on the top row brings it back (see
// App). A window too small for all the sidebars makes the least important narrower first (see utils/chromeLayout).
import { PanelLeftClose } from 'lucide-react';
import { t } from '../../../shared/i18n';
import { showFramework } from '../../store/frameworkSidebar';
import { useSidebarPrefs } from '../../store/sidebarPrefs';
import { readCanvasChrome, readSidebarLimits, useCanvasChrome, useSidebarLimits } from '../../utils/useCanvasChrome';
import { KnowledgeTreeSection } from './KnowledgeTreeSection';
import { SidebarEdge } from './SidebarEdge';

export function FrameworkSidebar() {
  const width = useCanvasChrome().frameworkWidth;
  const maxWidth = useSidebarLimits().framework;
  const setWidth = useSidebarPrefs((s) => s.setFrameworkWidth);

  return (
    <aside
      aria-label={t('知识框架侧栏')}
      className="nokey"
      style={{
        position: 'relative',
        zIndex: 1,
        flex: 'none',
        width,
        height: '100%',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        background: 'var(--sk-card)',
        borderRight: '0.5px solid var(--sk-border)',
      }}
    >
      {/* level with the capsules of the toolbar beside it, like the title row of the documents sidebar */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 2, padding: '25px 8px 9px 14px' }}>
        <span className="sk-text-tag" style={{ flex: 1, color: 'var(--sk-ink2)' }}>
          {t('知识框架')}
        </span>
        <button type="button" className="lib-icon-button" aria-label={t('收起知识框架')} title={t('收起知识框架')} onClick={() => showFramework(false)}>
          <PanelLeftClose size={16} aria-hidden />
        </button>
      </div>

      <KnowledgeTreeSection />

      <SidebarEdge
        side="right"
        label={t('调整知识框架宽度')}
        width={width}
        maxWidth={maxWidth}
        readDrawn={() => readCanvasChrome().frameworkWidth}
        readLimit={() => readSidebarLimits().framework}
        setWidth={setWidth}
      />
    </aside>
  );
}
