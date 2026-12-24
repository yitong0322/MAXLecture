// The figures of the original that go with a card, each cut from its page: the first three, beside each other, filling
// the card from edge to edge (owner, 2026-12-20).
// Pressing one opens its page in the source drawer.
import { t } from '../../../shared/i18n';
import type { ParsedImage } from '../../../shared/types';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { FIGURE_GAP, figureRow } from '../../utils/figureRow';
import { SourcePage } from '../shared/SourcePage';
import { useSharpness } from '../shared/useSharpness';

const FEW = 3;
/** The page number is written on a figure only where it leaves the figure to be seen. */
const ROOM_FOR_PAGE = 90;

export interface FiguresProps {
  figures: Array<ParsedImage & { sourceId: string }>;
  /** Room across, in CSS pixels. */
  width: number;
  /** The most they may be high; a taller one is drawn smaller, in the middle of its frame. */
  row: number;
  /** The window is near enough to draw them. */
  near: boolean;
}

export function Figures({ figures, width, row, near }: FiguresProps) {
  const sharpness = useSharpness(near);
  if (!figures.length) return null;
  return (
    <div className="mx-figures" style={{ gap: FIGURE_GAP }}>
      {figureRow(figures.slice(0, FEW), width, row).map(({ w, h, pw, ph, figure: { sourceId, pageNumber, crop } }, i) => (
        <button
          key={i}
          type="button"
          className="mx-figure nodrag sk-pressable"
          aria-label={t('第 {pageNumber} 页的图，查看原文', { pageNumber })}
          title={t('在右侧查看原文第 {pageNumber} 页', { pageNumber })}
          onClick={(e) => {
            e.stopPropagation();
            useWorkspaceStore.getState().openPdfPreview(sourceId, pageNumber);
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          style={{ width: w, height: h, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
        >
          {near ? (
            <SourcePage sourceId={sourceId} page={pageNumber} width={pw} height={ph} crop={crop} sharpness={sharpness} label={t('第 {pageNumber} 页的图', { pageNumber })} style={{ borderRadius: pw === w ? 'inherit' : 0, boxShadow: 'none' }} />
          ) : null}
          {Math.min(w, h) >= ROOM_FOR_PAGE ? <span aria-hidden className="mx-page-no" data-on="figure">P.{pageNumber}</span> : null}
        </button>
      ))}
    </div>
  );
}
