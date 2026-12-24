// What floats along the bottom of the canvas: the view bar in the middle. While the local service
// cannot be reached, the left side says that nothing is saved; where that side is too narrow for it, the note is on
// a line of its own above.
// Whether the document is saved is said beside the title of the documents sidebar instead: it changes with every
// edit and would keep moving things here. Shown while a document is open.
import type { CSSProperties } from 'react';
import { t } from '../../../shared/i18n';
import { GROUP_GAP } from '../../utils/chromeLayout';
import { useElementWidth } from '../../utils/canvasAreaLayout';
import { ViewBar } from '../lecture/ViewBar';
import { Notice } from './controls';

/** A side of the row: an equal share of what the bar leaves, so the bar is in the middle. What it holds wraps inside it. */
const SIDE: CSSProperties = { flex: '1 1 0px', minWidth: 0, display: 'flex', alignItems: 'flex-end' };

/** The least the note needs beside the bar (a little over two lines of it); with less it goes above it. */
const NOTE_BESIDE_MIN = 240;

export interface CanvasBottomBarProps {
  /** Why nothing is being saved (the local service cannot be reached), or null. */
  offline: string | null;
}

export function CanvasBottomBar({ offline }: CanvasBottomBarProps) {
  const [lineRef, lineWidth] = useElementWidth<HTMLDivElement>();
  const [barRef, barWidth] = useElementWidth<HTMLDivElement>();
  const note = offline ? <OfflineNote cause={offline} /> : null;
  const noteAbove = note !== null && lineWidth > 0 && (lineWidth - barWidth) / 2 - GROUP_GAP < NOTE_BESIDE_MIN;
  return (
    // only the pieces take the pointer: the canvas under the empty parts of the row can still be dragged
    // the note above is a second line of the row: GROUP_GAP between them, as between any two lines of it
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: GROUP_GAP, pointerEvents: 'none' }}>
      {noteAbove ? note : null}
      {/* on the bottom line: a note two lines high makes the row higher, never moves the bar up */}
      <div data-testid="bottom-line" ref={lineRef} style={{ alignSelf: 'stretch', display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: GROUP_GAP, pointerEvents: 'none' }}>
        <div style={SIDE}>{noteAbove ? null : note}</div>
        <div data-testid="view-bar" ref={barRef} style={{ flex: 'none', pointerEvents: 'auto' }}>
          <ViewBar />
        </div>
        <div style={SIDE} />
      </div>
    </div>
  );
}

/** In place of the left side while the local service cannot be reached: the canvas on screen is not being saved. */
function OfflineNote({ cause }: { cause: string }) {
  return (
    <div style={{ maxWidth: 420, minWidth: 0, pointerEvents: 'auto' }}>
      <Notice tone="warning">{t('连不上本地服务，当前画布不会保存：{cause}', { cause })}</Notice>
    </div>
  );
}
