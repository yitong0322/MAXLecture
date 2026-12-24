// Right-side drawer showing a page of the original ("看原文"): a PDF page, or a slide of a PowerPoint
// deck (see SourcePage). Opened through the store: useWorkspaceStore.getState().openPdfPreview(sourceId, page).
// "放到画布" keeps the page as a block with a card: the one that is picked, or else the one that speaks about the page
// (click); or the one it is dragged onto: the drag carries SOURCE_DRAG_MIME = JSON {sourceId, page}.
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X, ImagePlus } from 'lucide-react';
import { t } from '../../../shared/i18n';
import { ratioOf, usePageShapes } from '../../store/pageShapes';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { OVERLAY_GAP } from '../../utils/chromeLayout';
import { useCanvasChrome } from '../../utils/useCanvasChrome';
import { PAGE_WIDTH } from '../../views/readLayout';
import { PageMarks } from '../lecture/PageMarks';
import { addPageOfOriginal } from '../shared/boxActions';
import { GlassSurface } from '../ui/GlassSurface';
import { SourcePage } from '../shared/SourcePage';
import '../shared/motion.css';
import { useLitLines } from './litWords';

export const SOURCE_DRAG_MIME = 'application/x-maxlec-source-page';

/** What the page leaves of the drawer's width: 20 on either side. */
const PAGE_INSET = 40;

/** The drawer's small round buttons (close, page back and forward). */
const roundButton = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 28,
  height: 28,
  padding: 0,
  border: 'none',
  cursor: 'pointer',
  borderRadius: 'var(--sk-radius-pill)',
  background: 'var(--sk-fill)',
  color: 'var(--sk-ink2)',
  flex: 'none',
} as const;

/** In the canvas area, between its two rows of controls: `top` and `bottom` are how far it keeps from the area's
 * edges. */
export function PdfPreviewDrawer({ top, bottom }: { top: number; bottom: number }) {
  const preview = useWorkspaceStore((s) => s.ui.pdfPreview);
  const source = useWorkspaceStore((s) => (preview ? s.snapshot?.sources.find((x) => x.id === preview.sourceId) : undefined));
  const ratio = usePageShapes((s) => (preview ? ratioOf(s, preview.sourceId, preview.page) : 1));
  const [numPages, setNumPages] = useState<number | null>(null);
  // 540, or what a canvas area narrower than supported leaves (chromeLayout.sourceDrawerWidth); left of 问 AI where both fit
  const { drawerWidth: width } = useCanvasChrome();
  const scroller = useRef<HTMLDivElement>(null);
  // the words an answer of 问 AI comes from, lit on their page
  const { onWords, flash } = useLitLines(preview?.sourceId ?? null, preview?.page ?? 0, scroller);

  useEffect(() => setNumPages(null), [preview?.sourceId]);

  useEffect(() => {
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') useWorkspaceStore.getState().closePdfPreview();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [preview]);

  if (!preview) return null;
  const { sourceId, page } = preview;
  const total = numPages ?? source?.pageCount ?? null;
  const go = (next: number) => {
    const clamped = Math.max(1, total ? Math.min(total, next) : next);
    if (clamped !== page) useWorkspaceStore.getState().openPdfPreview(sourceId, clamped);
  };

  return (
    <GlassSurface
      solid
      as="aside"
      role="dialog"
      aria-label={t('原文预览 第 {page} 页', { page })}
      className="mx-slide-in-right"
      radius="card"
      style={{
        position: 'absolute',
        top,
        right: OVERLAY_GAP,
        bottom,
        width,
        // over the canvas, under the rows (20, 21): a panel dropped from a tool is in front of it
        zIndex: 14,
        display: 'flex',
        flexDirection: 'column',
        color: 'var(--sk-ink)',
        overflow: 'hidden',
      }}
    >
      <header style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 16px 10px', flex: 'none' }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 'var(--sk-font-mini)', fontWeight: 'var(--sk-weight-mini)', color: 'var(--sk-ink3)' }}>{t('原文')}</div>
          <div
            style={{ fontSize: 'var(--sk-font-body)', fontWeight: 'var(--sk-weight-tag)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
            title={source?.title}
          >
            {source?.title ?? t('原文文件')}
          </div>
        </div>
        <button type="button" aria-label={t('关闭原文预览')} className="sk-pressable" style={roundButton} onClick={() => useWorkspaceStore.getState().closePdfPreview()}>
          <X size={16} aria-hidden />
        </button>
      </header>

      <div ref={scroller} className="nowheel" style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '0 20px 12px' }}>
        <div className="mx-piece mx-drawer-page" style={{ position: 'relative', width: width - PAGE_INSET, height: 'auto' }}>
          <SourcePage key={sourceId} sourceId={sourceId} page={page} width={width - PAGE_INSET} onDocumentLoad={setNumPages} onWords={onWords} />
          <PageMarks still sourceId={sourceId} page={page} size={{ w: PAGE_WIDTH, h: PAGE_WIDTH * ratio }} flash={flash} />
        </div>
      </div>

      <footer style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 16px 14px', flex: 'none', borderTop: '0.5px solid var(--sk-border)' }}>
        <button type="button" aria-label={t('上一页')} className="sk-pressable" style={roundButton} disabled={page <= 1} onClick={() => go(page - 1)}>
          <ChevronLeft size={16} aria-hidden />
        </button>
        <span style={{ minWidth: 56, textAlign: 'center', fontSize: 'var(--sk-font-caption)', color: 'var(--sk-ink2)', fontVariantNumeric: 'tabular-nums' }}>
          {total ? `${page} / ${total}` : t('第 {page} 页', { page })}
        </span>
        <button type="button" aria-label={t('下一页')} className="sk-pressable" style={roundButton} disabled={total != null && page >= total} onClick={() => go(page + 1)}>
          <ChevronRight size={16} aria-hidden />
        </button>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          draggable
          aria-label={t('放到画布')}
          title={t('放到讲这一页的卡片下面，也可以拖到别的卡片上')}
          className="sk-pressable"
          onDragStart={(e) => {
            e.dataTransfer.setData(SOURCE_DRAG_MIME, JSON.stringify({ sourceId, page }));
            e.dataTransfer.effectAllowed = 'copy';
          }}
          onClick={() => addPageOfOriginal(sourceId, page)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            height: 32,
            padding: '0 14px',
            border: 'none',
            cursor: 'grab',
            borderRadius: 'var(--sk-radius-pill)',
            background: 'var(--sk-primary-fill)',
            color: 'var(--sk-on-primary-fill)',
            fontFamily: 'inherit',
            fontSize: 'var(--sk-font-caption)',
            fontWeight: 'var(--sk-weight-tag)',
          }}
        >
          <ImagePlus size={16} aria-hidden />
          {t('放到画布')}
        </button>
      </footer>
    </GlassSurface>
  );
}
