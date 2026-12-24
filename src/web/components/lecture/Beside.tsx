// The row of buttons beside what is picked, as large at every zoom; it goes along with it and is not there when that has
// left the window. `more`: what there is to see about it, under the row.
import { useViewportStore } from '@xyflow/react';
import { useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import type { Rect } from '../../views/layout';
import { ACTIONS, ROOM, rowTop } from '../../views/stage';
import { GlassSurface } from '../ui/GlassSurface';

export function Beside({ at, label, quiet = false, more, children }: { at: Rect; label: string; quiet?: boolean; more?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [{ wide, high }, setSize] = useState<{ wide: number; high: number }>({ wide: 0, high: ACTIONS.h });
  const left = useViewportStore(({ width, transform: [x, , zoom] }) => Math.round(Math.max(ACTIONS.gap, Math.min(at.x * zoom + x, (width || Infinity) - wide - ACTIONS.gap))));
  const top = useViewportStore(({ height, transform: [, y, zoom] }) => Math.round(rowTop({ top: at.y * zoom + y, bottom: (at.y + at.h) * zoom + y }, height, high)));
  const gone = useViewportStore(({ height, transform: [, y, zoom] }) => (at.y + at.h) * zoom + y <= ROOM.top || (height > 0 && at.y * zoom + y > height));
  useLayoutEffect(() => {
    const now = { wide: ref.current?.offsetWidth ?? 0, high: (more && ref.current?.offsetHeight) || ACTIONS.h };
    setSize((was) => (was.wide === now.wide && was.high === now.high ? was : now));
  }, [children, more, gone]);
  if (gone) return null;
  return (
    // what is selected in the card stays selected while a button is pressed
    <div ref={ref} className="mx-actions-at" data-quiet={quiet} onMouseDown={(e: MouseEvent) => e.target instanceof HTMLInputElement || e.preventDefault()} style={{ transform: `translate(${left}px, ${top}px)` }}>
      <GlassSurface solid role="toolbar" aria-label={label} radius="input" shadow="pill" className="mx-actions">
        {children}
      </GlassSurface>
      {more}
    </div>
  );
}
