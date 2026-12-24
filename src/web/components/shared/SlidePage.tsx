// Draws one slide of a stored PowerPoint deck (GET /api/sources/:id/slides/:n) from its layout: the boxes, lines,
// arrows and other shapes, text, pictures and tables at their places on the slide. The slide is laid out in points,
// one point to one CSS pixel, and scaled as a whole to `width`, so small text is not raised to the browser's minimum
// font size. `crop` (fractions 0..1) shows part of the slide, the way a SourceBox keeps part of a PDF page.
// The look is close, not exact: charts, SmartArt and embedded objects are drawn as empty frames, gradients as their
// first colour, shapes the server has no outline for as boxes, and fonts the Mac does not have fall back to the
// system font.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { t } from '../../../shared/i18n';
import type { CropRect } from '../../../shared/types';
import type { SlideLayout } from '../../../shared/slides';
import { api } from '../../api/client';
import { PagePlaceholder } from './PagePlaceholder';
import { groundOf, SlideShapes, type MediaOf } from './SlideDrawing';
import './words.css';

export interface SlidePageProps {
  sourceId: string;
  page: number;
  width: number;
  /** Height when the caller knows it beforehand; otherwise it follows from the slide once that is loaded. */
  height?: number;
  crop?: CropRect | null;
  /** Called once the slide is loaded, with the number of slides in the deck. */
  onDocumentLoad?: (count: number) => void;
  /** With it the words of the slide can be selected (see SourcePage). */
  onWords?: (words: HTMLElement | null) => void;
  style?: CSSProperties;
  label?: string;
}

const cache = new Map<string, Promise<SlideLayout>>();
const CACHE_LIMIT = 200;

/** For tests: forget slides already loaded. */
export function clearSlideCache() {
  cache.clear();
}

function loadSlide(sourceId: string, n: number): Promise<SlideLayout> {
  const key = `${sourceId}:${n}`;
  let p = cache.get(key);
  if (!p) {
    p = api.getSlide(sourceId, n);
    p.catch(() => cache.delete(key));
    cache.set(key, p);
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  }
  return p;
}

type Status = 'loading' | 'ready' | 'error';

export function SlidePage({ sourceId, page, width, height, crop = null, onDocumentLoad, onWords, style, label }: SlidePageProps) {
  const [slide, setSlide] = useState<SlideLayout | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const onLoadRef = useRef(onDocumentLoad);
  onLoadRef.current = onDocumentLoad;

  useEffect(() => {
    if (!sourceId) return;
    let cancelled = false;
    setStatus('loading');
    loadSlide(sourceId, Math.max(1, Math.round(page))).then(
      (s) => {
        if (cancelled) return;
        setSlide(s);
        setStatus('ready');
        onLoadRef.current?.(s.count);
      },
      () => {
        if (!cancelled) setStatus('error');
      },
    );
    return () => {
      cancelled = true;
    };
  }, [sourceId, page]);

  const shown = status === 'ready' ? slide : null;
  const slideW = shown?.width ?? 960;
  const slideH = shown?.height ?? 540;
  const fracW = crop ? Math.max(0.01, crop.w) : 1;
  const fracH = crop ? Math.max(0.01, crop.h) : 1;
  const scale = width / (slideW * fracW);
  const cssHeight = height ?? Math.round(slideH * fracH * scale * 100) / 100;
  const media: MediaOf = (name) => ({ src: api.sourceMediaUrl(sourceId, name) });

  return (
    <div
      data-testid="slide-page"
      data-page={page}
      role={onWords ? 'group' : 'img'}
      aria-label={label ?? t('第 {page} 页', { page })}
      style={{
        position: 'relative',
        width,
        height: cssHeight,
        borderRadius: 'var(--sk-radius-input)',
        overflow: 'hidden',
        background: 'var(--sk-card)',
        boxShadow: shown ? 'var(--sk-shadow-list)' : 'none',
        ...style,
      }}
    >
      {shown ? (
        <div
          ref={onWords}
          data-slide-canvas=""
          data-words={onWords ? '' : undefined}
          style={{
            position: 'absolute',
            left: `${-(crop?.x ?? 0) * slideW * scale}px`,
            top: `${-(crop?.y ?? 0) * slideH * scale}px`,
            ...groundOf(shown, media).style,
            transform: `scale(${scale})`,
            transformOrigin: '0 0',
            // pressed beside its words (words.css) it is a picture
            userSelect: 'none',
            pointerEvents: 'none',
          }}
        >
          <SlideShapes slide={shown} media={media} />
        </div>
      ) : (
        <PagePlaceholder failed={status === 'error'} width={width} height={cssHeight} />
      )}
    </div>
  );
}
