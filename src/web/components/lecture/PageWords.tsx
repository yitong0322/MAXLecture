// A page of the file with its words: they can be selected, and what is marked among them is drawn and can be pressed.
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent } from 'react';
import { isOnPage } from '../../../shared/cardText';
import type { CanvasBox, PageQuote, Quote } from '../../../shared/types';
import { marksOnPage } from '../../store/lecture';
import { pickSection } from '../../store/picked';
import { pointAt, useSelected } from '../../store/selected';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { quoteAt } from '../../utils/pageWords';
import { SourcePage } from '../shared/SourcePage';
import { findOnPage } from './measure';
import { PageMarks, pickMark, useLedTo } from './PageMarks';

const store = () => useWorkspaceStore.getState();

/** Marks from before one could select on the pages know their words, but not where they stand. */
function findOldMarks(words: HTMLElement, sourceId: string, page: number): void {
  const found = new Map<string, Partial<PageQuote>>();
  for (const { id, quote } of marksOnPage(store(), sourceId, page)) {
    const there = quote.rects.length ? null : findOnPage(words, quote.text);
    if (there) found.set(id, there);
  }
  if (!found.size) return;
  const placed = (box: CanvasBox): CanvasBox => {
    const there = found.get(box.id);
    return there && 'quote' in box.payload ? ({ ...box, payload: { ...box.payload, quote: { ...box.payload.quote, ...there } } } as CanvasBox) : box;
  };
  store().change((s) => ({ ...s, boxes: s.boxes.map(placed) }), { history: false });
}

/** What a click and the pointer mean on a page: the mark that is there. */
export function usePageMarks(sourceId: string, page: number) {
  const markAt = (e: ReactMouseEvent<HTMLElement>) => {
    const { left, top, width, height } = e.currentTarget.getBoundingClientRect();
    const marks = marksOnPage(store(), sourceId, page).map(({ id, quote }) => ({ id, rects: quote.rects }));
    return quoteAt(marks, (e.clientX - left) / width, (e.clientY - top) / height);
  };
  return {
    onClick: (e: ReactMouseEvent<HTMLElement>) => {
      if (useSelected.getState().now || (e.target as Element).closest('.mx-plus')) return; // the end of selecting, or of making something
      const mark = markAt(e);
      if (mark) pickMark(mark.id);
      else pickSection(null);
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      const mark = e.buttons || (e.target as Element).closest('.mx-plus') ? null : markAt(e);
      if (mark) e.currentTarget.dataset.on = 'mark';
      else delete e.currentTarget.dataset.on;
      pointAt(mark?.id ?? null);
    },
    onPointerLeave: (e: ReactPointerEvent<HTMLElement>) => {
      delete e.currentTarget.dataset.on;
      pointAt(null);
    },
  };
}

interface PageWordsProps {
  /** The piece of the canvas the page is. */
  piece: string;
  sourceId: string;
  page: number;
  width: number;
  height: number;
  sharpness: number;
  style: CSSProperties;
}

/** Where it is too small to be read, nothing can be selected. */
export function PageWords({ piece, sourceId, page, width, height, sharpness, style }: PageWordsProps) {
  const [words, setWords] = useState<HTMLElement | null>(null);
  const marks = useWorkspaceStore((s) => marksOnPage(s, sourceId, page));
  const selected = useSelected(({ now }) => (now?.piece === piece && isOnPage(now.quote) ? now.quote : undefined));
  const size = useMemo(() => ({ w: width, h: height }), [width, height]);
  const led = useLedTo(useCallback((quote: Quote) => isOnPage(quote) && quote.sourceId === sourceId && quote.page === page, [sourceId, page]));
  const rects = led && isOnPage(led.quote) ? led.quote.rects : [];

  useEffect(() => {
    if (words) findOldMarks(words, sourceId, page);
  }, [words, marks, sourceId, page]);
  // one is led to words of which only the page is known: they are looked for there, and then one is led right to them
  useEffect(() => {
    if (!words || !led || !isOnPage(led.quote) || led.quote.rects.length) return;
    const found = findOnPage(words, led.quote.text, led.within);
    if (found) store().goTo({ kind: 'words', quote: { ...led.quote, ...found } });
  }, [words, led]);

  return (
    <>
      <SourcePage sourceId={sourceId} page={page} width={width} height={height} sharpness={sharpness} onWords={sharpness >= 1 ? setWords : undefined} style={style} />
      <PageMarks sourceId={sourceId} page={page} size={size} selected={selected} flash={led && { nonce: led.nonce, rects }} />
    </>
  );
}
