// What shows while one links: a ring round the card it starts from, a line from there to the mouse, and a ring round the
// card it would go to.
import { useReactFlow, useViewportStore, ViewportPortal } from '@xyflow/react';
import { useEffect, useState, type CSSProperties, type RefObject } from 'react';
import type { XY } from '../../../shared/types';
import { useLinking } from '../../store/linking';
import { linkEnds, pullLine } from '../../views/links';
import type { Drawn } from './useDrawn';
import { cardUnder } from './useLinkingPresses';

interface Mouse extends XY { card: string | null }

export function LinkingLayer({ root, drawn, now }: { root: RefObject<HTMLElement | null>; drawn: Drawn; now: RefObject<Drawn | null> }) {
  const { on, from } = useLinking();
  const flow = useReactFlow();
  const [mouse, setMouse] = useState<Mouse | null>(null);
  // the mouse means another place when the window moves under it
  const [, , zoom] = useViewportStore((s) => s.transform);
  useEffect(() => {
    if (!on) return;
    const onMove = ({ target, clientX: x, clientY: y }: PointerEvent) => setMouse(target instanceof Node && root.current?.contains(target) ? { x, y, card: cardUnder(now.current, target) } : null);
    // the second is all one hears when the window moves under the mouse
    const heard = ['pointermove', 'pointerover'] as const;
    for (const type of heard) window.addEventListener(type, onMove);
    return () => {
      for (const type of heard) window.removeEventListener(type, onMove);
      setMouse(null);
    };
  }, [now, on, root]);
  if (!on) return null;
  const ends = linkEnds(drawn.view, drawn.layout);
  const [start, end] = [from && ends.get(from), mouse?.card && ends.get(mouse.card)];
  const line = start && mouse && start !== end ? pullLine(start, end || flow.screenToFlowPosition(mouse), 1 / zoom) : null;
  return (
    <ViewportPortal>
      {[...new Set([start, end])].map((r) => r ? <div key={r.id} className="mx-into" data-kind={r.kind} style={{ left: r.x, top: r.y, width: r.w, height: r.h, '--mx-thick': `${2 / zoom}px` } as CSSProperties} /> : null)}
      {line ? (
        <svg className="mx-pull" width={1} height={1} aria-hidden>
          <path d={line.d} strokeWidth={2 / zoom} />
          <polygon points={line.head} />
        </svg>
      ) : null}
    </ViewportPortal>
  );
}
