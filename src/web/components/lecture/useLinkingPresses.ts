// While one links, a press on a card is for that alone: it neither picks nor carries nor opens it, whatever of it is
// pressed. One presses one card and then the other, or pulls from the one to the other.
import { useMemo, useRef, type MouseEvent, type PointerEvent, type RefObject } from 'react';
import { useLinking } from '../../store/linking';
import { cardOf } from '../../views/links';
import { pressCard } from '../shared/linkActions';
import { freeKeys } from './useCanvasKeys';
import { swallowClick } from './useCarrying';
import type { Drawn } from './useDrawn';

/** The card one means there; null beside the cards. */
export function cardUnder(drawn: Drawn | null, target: EventTarget | null): string | null {
  const id = target instanceof Element ? target.closest<HTMLElement>('.react-flow__node')?.dataset.id : undefined;
  const item = id && drawn?.layout.items.find((i) => i.id === id);
  return item ? cardOf(drawn!.view, item) : null;
}

export function useLinkingPresses(now: RefObject<Drawn | null>) {
  /** The card this press began on, and whether it is the first card since then. */
  const press = useRef<{ on: string; begins: boolean } | null>(null);
  return useMemo(() => {
    const linkingOn = (e: MouseEvent) => (useLinking.getState().on ? cardUnder(now.current, e.target) : null);
    return {
      onPointerDownCapture(e: PointerEvent) {
        press.current = null;
        const card = linkingOn(e);
        if (!card) return;
        e.stopPropagation();
        if (e.button !== 0 || e.ctrlKey) return;
        press.current = { on: card, begins: useLinking.getState().from === null };
        if (press.current.begins) pressCard(card);
      },
      onPointerUpCapture(e: PointerEvent) {
        const began = press.current;
        press.current = null;
        if (!began) return;
        swallowClick();
        const card = linkingOn(e);
        if (!card || (began.begins && began.on === card)) return;
        freeKeys();
        pressCard(card);
      },
      onDoubleClickCapture(e: MouseEvent) {
        if (linkingOn(e)) e.stopPropagation();
      },
    };
  }, [now]);
}
