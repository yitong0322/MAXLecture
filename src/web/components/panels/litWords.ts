// The words a sentence of an answer of 问 AI comes from, of them the lines that say what it says, lit for a moment on their page in the drawer of the original: the page is read
// for its words only then, they are looked for there, and the drawer goes to them.
import { useEffect, useState, type RefObject } from 'react';
import type { CropRect } from '../../../shared/types';
import { useAskAi } from '../../store/askAi';
import { linesFor } from '../../../shared/terms';
import { linesOnPage } from '../lecture/measure';
import '../shared/ask.css';

export interface LitLines {
  /** For SourcePage: while there are words to light on this page. */
  onWords?: (words: HTMLElement | null) => void;
  /** For PageMarks. */
  flash: { nonce: number; rects: CropRect[] } | null;
}

/** `scroller`: what the page scrolls in. The page is the `.mx-piece` around the words. */
export function useLitLines(sourceId: string | null, page: number, scroller: RefObject<HTMLElement | null>): LitLines {
  const lit = useAskAi((s) => (s.lit && s.lit.sourceId === sourceId && s.lit.page === page ? s.lit : null));
  const [words, setWords] = useState<HTMLElement | null>(null);
  const [flash, setFlash] = useState<LitLines['flash']>(null);

  useEffect(() => {
    if (!words || !lit) return;
    const rects = lit.texts.flatMap((text) => {
      const lines = linesOnPage(words, text);
      return linesFor(lines.map(({ text, rect }) => ({ text, right: rect.x + rect.w })), lit.sentence).map((i) => lines[i].rect);
    });
    setFlash({ nonce: lit.nonce, rects });
    const piece = words.closest<HTMLElement>('.mx-piece');
    const box = scroller.current;
    if (!rects.length || !piece || !box) return;
    const top = piece.offsetTop + Math.min(...rects.map((r) => r.y)) * piece.offsetHeight;
    const bottom = piece.offsetTop + Math.max(...rects.map((r) => r.y + r.h)) * piece.offsetHeight;
    if (top < box.scrollTop || bottom > box.scrollTop + box.clientHeight) box.scrollTo?.({ top: Math.max(0, top - 48), behavior: 'smooth' });
  }, [words, lit, scroller]);

  return { onWords: lit ? setWords : undefined, flash: flash && lit && flash.nonce === lit.nonce ? flash : null };
}
