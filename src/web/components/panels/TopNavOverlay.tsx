// What floats along the top of the canvas: at the left which page of the file one is on, at the
// right the tools for the open document. The views are in the one bar at the bottom (see CanvasBottomBar).
import type { ReactNode } from 'react';
import { Download } from 'lucide-react';
import { isCourseWorkspaceId } from '../../../shared/course';
import { t } from '../../../shared/i18n';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { GROUP_GAP } from '../../utils/chromeLayout';
import { PageCounter } from '../lecture/PageCounter';
import { GlassPillButton } from './controls';

export interface TopNavOverlayProps {
  /** Rendered at the left of the bar while the documents sidebar is hidden: the button that brings it back, which
   * gives way first when room is short, and the settings button that is at the sidebar's foot while it is shown. */
  leading?: ReactNode;
  /** Rendered at the right of the bar: the tools for the open document (import, filter, search). */
  trailing?: ReactNode;
  /** Shows the 导出 button (opens ExportModal) while a document is open. */
  onExport?: () => void;
  /** The local service, which writes the file, cannot be reached. */
  exportDisabled?: boolean;
  /** Rendered last, after 导出: the button that brings back the sidebar on the right, next to where it appears. */
  end?: ReactNode;
}

export function TopNavOverlay({ leading, trailing, onExport, exportDisabled = false, end }: TopNavOverlayProps) {
  const loaded = useWorkspaceStore((s) => s.snapshot !== null);
  // what is exported is one lecture: a course is all of them
  const inCourse = useWorkspaceStore((s) => s.snapshot !== null && isCourseWorkspaceId(s.snapshot.workspace.id));

  return (
    // One line at every supported window size (see utils/chromeLayout). Wrapping is only what happens in a
    // window narrower than that, where a second line is better than tools out of reach (and the source drawer
    // then starts under the second line: chromeLayout counts on this gap between the two).
    <div role="toolbar" aria-label={t('画布导航')} style={{ display: 'flex', alignItems: 'center', gap: GROUP_GAP, flexWrap: 'wrap', pointerEvents: 'none' }}>
      {leading ? <div style={{ minWidth: 0, pointerEvents: 'auto' }}>{leading}</div> : null}
      {loaded ? <PageCounter /> : null}
      {trailing || onExport || end ? (
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 8, pointerEvents: 'auto' }}>
          {trailing}
          {onExport && loaded ? (
            <GlassPillButton iconOnly aria-label={t('导出')} title={inCourse ? t('课程暂时不能导出：打开其中一讲再导出') : t('导出为离线网页或 PDF')} disabled={exportDisabled || inCourse} onClick={onExport}>
              <Download size={18} />
            </GlassPillButton>
          ) : null}
          {end}
        </div>
      ) : null}
    </div>
  );
}
