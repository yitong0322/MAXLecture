// A page of the original, or a part of one, kept with a card. Pressed, it fills the window, with zoom; the page number
// opens it in the source drawer.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Minus, Plus, X, PanelRightOpen } from 'lucide-react';
import { t } from '../../../shared/i18n';
import type { SourceBox } from '../../../shared/types';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { SourcePage } from '../shared/SourcePage';
import { PageBadge } from '../shared/PageBadge';
import { GlassSurface } from '../ui/GlassSurface';
import './blocks.css';

const ZOOMS = [0.5, 0.75, 1, 1.5, 2, 3, 4];

const iconButton = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  minWidth: 32,
  height: 32,
  padding: '0 8px',
  border: 'none',
  cursor: 'pointer',
  borderRadius: 'var(--sk-radius-pill)',
  background: 'transparent',
  color: 'var(--sk-ink)',
  fontFamily: 'inherit',
  fontSize: 'var(--sk-font-caption)',
  gap: 4,
} as const;

export function SourceViewer({ box, onClose }: { box: SourceBox; onClose: () => void }) {
  const p = box.payload;
  const [zoomIndex, setZoomIndex] = useState(ZOOMS.indexOf(1));
  const zoom = ZOOMS[zoomIndex];
  const ref = useRef<HTMLDivElement>(null);
  const baseWidth = Math.min(900, Math.max(320, (typeof window !== 'undefined' ? window.innerWidth : 1200) * 0.7));
  const width = Math.round(baseWidth * zoom);

  useEffect(() => {
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-modal="true"
      aria-label={t('原文切片 P.{pageNumber}', { pageNumber: p.pageNumber })}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      onDoubleClick={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        background: 'color-mix(in srgb, var(--sk-page) 88%, transparent)',
        backdropFilter: 'var(--sk-glass-blur)',
        WebkitBackdropFilter: 'var(--sk-glass-blur)',
        overflow: 'auto',
        outline: 'none',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        padding: '72px 24px 40px',
        boxSizing: 'border-box',
      }}
    >
      <GlassSurface
        solid
        radius="pill"
        shadow="pill"
        style={{ position: 'fixed', top: 16, left: '50%', transform: 'translateX(-50%)', display: 'flex', alignItems: 'center', gap: 2, padding: 4, zIndex: 1 }}
      >
        <button type="button" aria-label={t('缩小')} className="sk-pressable" style={iconButton} disabled={zoomIndex === 0} onClick={() => setZoomIndex((i) => Math.max(0, i - 1))}>
          <Minus size={16} aria-hidden />
        </button>
        <span style={{ minWidth: 48, textAlign: 'center', fontSize: 'var(--sk-font-tag)', fontWeight: 'var(--sk-weight-tag)', color: 'var(--sk-ink2)' }}>
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          aria-label={t('放大')}
          className="sk-pressable"
          style={iconButton}
          disabled={zoomIndex === ZOOMS.length - 1}
          onClick={() => setZoomIndex((i) => Math.min(ZOOMS.length - 1, i + 1))}
        >
          <Plus size={16} aria-hidden />
        </button>
        {p.sourceFileId ? (
          <button
            type="button"
            className="sk-pressable"
            style={iconButton}
            onClick={() => {
              useWorkspaceStore.getState().openPdfPreview(p.sourceFileId, p.pageNumber);
              onClose();
            }}
          >
            <PanelRightOpen size={16} aria-hidden />
            {t('在原文中查看')}
          </button>
        ) : null}
        <button type="button" aria-label={t('关闭')} className="sk-pressable" style={iconButton} onClick={onClose}>
          <X size={16} aria-hidden />
        </button>
      </GlassSurface>
      {p.imageUrl ? (
        <img src={p.imageUrl} alt={p.caption || t('第 {pageNumber} 页', { pageNumber: p.pageNumber })} style={{ width, maxWidth: 'none', borderRadius: 'var(--sk-radius-input)', boxShadow: 'var(--sk-shadow-card)' }} />
      ) : (
        <SourcePage sourceId={p.sourceFileId} page={p.pageNumber} width={width} crop={p.cropRect} style={{ flex: 'none' }} />
      )}
      {p.caption ? <div style={{ marginTop: 12, color: 'var(--sk-ink2)', fontSize: 'var(--sk-font-caption)' }}>{p.caption}</div> : null}
    </div>,
    document.body,
  );
}

const PADDING = 10;

/** `width`: how wide the block is on the canvas. */
export function SourceBlock({ box, selected, width }: { box: SourceBox; selected: boolean; width: number }) {
  const p = box.payload;
  const across = width - 2 * PADDING;
  return (
    <div className="mx-block mx-cutout" data-box-type="source" data-box-id={box.id} data-selected={selected}>
      <button type="button" className="mx-cutout-picture nodrag" aria-label={t('放大查看')} title={t('放大查看')} onClick={() => useWorkspaceStore.getState().openBox(box.id)}>
        {p.imageUrl ? (
          <img src={p.imageUrl} alt={p.caption || t('第 {pageNumber} 页', { pageNumber: p.pageNumber })} draggable={false} style={{ width: '100%', display: 'block' }} />
        ) : p.sourceFileId ? (
          <SourcePage sourceId={p.sourceFileId} page={p.pageNumber} width={across} crop={p.cropRect} style={{ borderRadius: 'inherit', boxShadow: 'none' }} />
        ) : (
          <span className="mx-quiet">{t('没有关联的原文')}</span>
        )}
      </button>
      <div className="mx-cutout-foot">
        <span title={p.caption}>{p.caption || t('原文第 {pageNumber} 页', { pageNumber: p.pageNumber })}</span>
        <PageBadge sourceId={p.sourceFileId || null} page={p.pageNumber} />
      </div>
    </div>
  );
}
