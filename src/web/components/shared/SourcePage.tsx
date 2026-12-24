// One page of a source's original: a PDF page, or a slide of a PowerPoint deck. Everything that shows the original
// (the preview drawer, source boxes) goes through here, so it does not need to know which kind of file it is.
import type { CSSProperties } from 'react';
import type { CropRect } from '../../../shared/types';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { PdfPageCanvas } from './PdfPageCanvas';
import { PdfWords } from './PdfWords';
import { SlidePage } from './SlidePage';

export interface SourcePageProps {
  sourceId: string;
  page: number;
  width: number;
  /** Height when the caller knows it beforehand; otherwise it follows from the page once that is loaded. */
  height?: number;
  crop?: CropRect | null;
  /** How many times as many pixels as at 100% (for what is shown enlarged, see useSharpness). A slide is always sharp. */
  sharpness?: number;
  /** Called once the original is loaded, with its number of pages or slides. */
  onDocumentLoad?: (count: number) => void;
  /** With it the words of the page can be selected: called with what holds them once they are there, and with null when
   * they go. The same function each time. */
  onWords?: (words: HTMLElement | null) => void;
  style?: CSSProperties;
  label?: string;
}

export function SourcePage(props: SourcePageProps) {
  const kind = useWorkspaceStore((s) => s.snapshot?.sources.find((x) => x.id === props.sourceId)?.kind);
  if (kind === 'pptx') return <SlidePage {...props} />;
  const { onWords, ...page } = props;
  return <PdfPageCanvas {...page}>{onWords ? <PdfWords sourceId={page.sourceId} page={page.page} width={page.width} onWords={onWords} /> : null}</PdfPageCanvas>;
}
