// The words of a PDF page, unseen over its picture, so that they can be selected and found. pdf.js puts each where the page
// has it; here they come into the order one reads them in, with room around them in which a press still means them.
// A page that is a picture of words (a scan) has the words read on it during the import instead (readWords.ts).
import { useEffect, useRef } from 'react';
import type { TextLayer } from 'pdfjs-dist';
import { mayHaveReadWords } from '../../../shared/scans';
import { api } from '../../api/client';
import { useReadPages } from '../../store/readPages';
import { inReadingOrder, roomAround } from '../../utils/pageWords';
import { loadPdfDocument, loadPdfjs } from './pdf';
import { readFontAscent, readTextContent } from './readWords';
import './words.css';

const px = (n: number) => `${Math.round(n * 100) / 100}px`;

function arrange(words: HTMLElement, spans: HTMLElement[], width: number, isUpright: boolean): void {
  const page = words.getBoundingClientRect();
  const zoom = page.width / width || 1;
  const rects = spans.map((span) => {
    const r = span.getBoundingClientRect();
    return { x: (r.left - page.left) / zoom, y: (r.top - page.top) / zoom, w: r.width / zoom, h: r.height / zoom };
  });
  words.replaceChildren(...inReadingOrder(rects).map((i) => spans[i]));
  roomAround(rects, width).forEach((room, i) => {
    const { classList, style } = spans[i];
    classList.add('nopan');
    if (!isUpright || style.getPropertyValue('--rotate')) return;
    classList.add('mx-roomy');
    // words are drawn out to the width they have on the page, and the room beside them with them
    const drawnOut = Number(style.getPropertyValue('--scale-x')) || 1;
    const across = { left: room.left, right: room.right, 'far-left': room.farLeft, 'far-right': room.farRight };
    for (const [name, n] of Object.entries(across)) style.setProperty(`--${name}`, px(n / drawnOut));
    for (const name of ['up', 'down'] as const) style.setProperty(`--${name}`, px(room[name]));
  });
}

export interface PdfWordsProps {
  sourceId: string;
  page: number;
  width: number;
  /** Called with what holds the words once they are there, and with null when they go. */
  onWords: (words: HTMLElement | null) => void;
}

export function PdfWords({ sourceId, page, width, onWords }: PdfWordsProps) {
  const host = useRef<HTMLDivElement>(null);
  const readTimes = useReadPages((s) => s.times[sourceId] ?? 0);
  useEffect(() => {
    const words = document.createElement('div');
    words.className = 'mx-words';
    words.dataset.words = '';
    let layer: TextLayer | null = null;
    let read: TextLayer | null = null;
    let gone = false;
    void (async () => {
      const doc = await loadPdfDocument(api.sourceRawUrl(sourceId));
      const [pdfjs, pdfPage] = await Promise.all([loadPdfjs(), doc.getPage(page)]);
      if (gone) return;
      const scale = width / pdfPage.getViewport({ scale: 1 }).width;
      const viewport = pdfPage.getViewport({ scale });
      words.style.setProperty('--total-scale-factor', String(scale));
      host.current?.append(words);
      layer = new pdfjs.TextLayer({ textContentSource: pdfPage.streamTextContent(), container: words, viewport });
      await layer.render();
      if (gone) return;
      const spans = layer.textDivs.filter((span) => span.textContent?.trim());
      if (mayHaveReadWords(spans.map((span) => span.textContent).join(''))) {
        const { lines } = await api.readWords(sourceId, page).catch(() => ({ lines: [] }));
        if (gone) return;
        if (lines.length) {
          read = new pdfjs.TextLayer({ textContentSource: readTextContent(lines, viewport, readFontAscent()), container: words, viewport });
          await read.render();
          if (gone) return;
          spans.push(...read.textDivs.filter((span) => span.textContent?.trim()));
        }
      }
      const isUpright = !viewport.rotation;
      if (isUpright) Object.assign(words.style, { width: '', height: '' }); // as large as the page, not rounded
      arrange(words, spans, width, isUpright);
      onWords(words);
    })().catch(() => {}); // a page without words is still a page
    return () => {
      gone = true;
      layer?.cancel();
      read?.cancel();
      words.remove();
      onWords(null);
    };
  }, [sourceId, page, width, onWords, readTimes]);
  return <div ref={host} />;
}
