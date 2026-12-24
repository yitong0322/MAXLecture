// A formula in the original of a file without pages, typeset as the cards have theirs. Its source lies unseen over it,
// like the words over the picture of a PDF page: so it is selected, marked and found by the letters the file has.
import { Fragment, memo, useLayoutEffect, useRef, type ReactNode } from 'react';
import { isOnPage, type TextPiece } from '../../../shared/cardText';
import { formulasIn, type Formula } from '../../../shared/formulas';
import type { Quote } from '../../../shared/types';
import { useSelected } from '../../store/selected';
import { typesetFormula } from '../shared/markdown';

/** Slanted letters reach a little out of their own width. */
const SNUG = 0.97;

/** One that is wider than its line becomes smaller: nothing scrolls on the canvas. */
function useFitting() {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let gone = false;
    const fit = () => {
      if (gone) return;
      el.style.fontSize = '';
      const room = el.clientWidth / el.scrollWidth;
      if (room < SNUG) el.style.fontSize = `${Math.floor(room * 1000) / 10}%`;
    };
    fit();
    void document.fonts?.ready.then(fit); // the letters of formulas come in later
    return () => {
      gone = true;
    };
  });
  return ref;
}

interface OriginalFormulaProps {
  text: string;
  formula: Formula;
  /** The card whose original it is in, and where. */
  boxId: string;
  paragraph: number;
}

const OriginalFormula = memo(function OriginalFormula({ text, formula: { tex, display, start, end }, boxId, paragraph }: OriginalFormulaProps) {
  const selected = useSelected(({ now }) => !!now && !isOnPage(now.quote) && !now.quote.written && now.quote.boxId === boxId && now.quote.ranges.some((r) => r.paragraphIndex === paragraph && r.start < end && r.end > start));
  const ref = useFitting();
  const html = typesetFormula(tex, display);
  if (html === null) return text;
  return (
    <span ref={ref} className="mx-formula" role="math" aria-label={tex} data-display={display || undefined} data-selected={selected || undefined}>
      <span className="mx-formula-source">{text}</span>
      <span aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />
    </span>
  );
});

/** What never begins a line: the browser would break one right after a formula. */
const CLOSING = /^[。，、；：！？）」』”’…,.;:!?)\]}%]+/;

/** Words of a paragraph with the formulas among them. */
export function OriginalPieces({ pieces, ...at }: { pieces: readonly TextPiece[]; boxId: string; paragraph: number }): ReactNode {
  return pieces.map(({ text, start, formula }, i) => {
    const closingOf = (n: number) => (pieces[n - 1]?.formula && !pieces[n - 1].formula!.display ? (CLOSING.exec(pieces[n]?.text ?? '')?.[0] ?? '') : '');
    if (!formula) return text.slice(closingOf(i).length);
    const drawn = <OriginalFormula key={start} text={text} formula={formula} {...at} />;
    const closing = closingOf(i + 1);
    return closing ? <span key={start} className="mx-formula-end">{drawn}{closing}</span> : drawn;
  });
}

/** Words of the lecture said again somewhere else, with their formulas in the line. */
export function Quoted({ quote }: { quote: Quote }) {
  const formulas = isOnPage(quote) ? [] : formulasIn(quote.text);
  if (!formulas.length) return quote.text;
  return (
    <>
      {formulas.map(({ start, end, tex }, i) => {
        const html = typesetFormula(tex, false);
        return (
          <Fragment key={start}>
            {quote.text.slice(formulas[i - 1]?.end ?? 0, start)}
            {html === null ? quote.text.slice(start, end) : <span dangerouslySetInnerHTML={{ __html: html }} />}
          </Fragment>
        );
      })}
      {quote.text.slice(formulas.at(-1)!.end)}
    </>
  );
}
