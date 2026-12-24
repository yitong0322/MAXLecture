// "P.4" page anchor chip. Clicking opens the PDF drawer on that page ("看原文").
import type { MouseEvent } from 'react';
import { t } from '../../../shared/i18n';
import { useWorkspaceStore } from '../../store/workspaceStore';

export interface PageBadgeProps {
  sourceId: string | null;
  page: number;
}

export function PageBadge({ sourceId, page }: PageBadgeProps) {
  const onClick = (e: MouseEvent) => {
    e.stopPropagation();
    if (sourceId) useWorkspaceStore.getState().openPdfPreview(sourceId, page);
  };
  return (
    <button
      type="button"
      className="nodrag sk-pressable"
      aria-label={t('查看原文 P.{page}', { page })}
      title={sourceId ? t('在右侧查看原文第 {page} 页', { page }) : t('没有关联的原文文件')}
      disabled={!sourceId}
      onClick={onClick}
      onDoubleClick={(e) => e.stopPropagation()}
      style={{
        flex: 'none',
        border: 'none',
        cursor: sourceId ? 'pointer' : 'default',
        borderRadius: 'var(--sk-radius-pill)',
        padding: '1px 7px',
        fontFamily: 'inherit',
        fontSize: 'var(--sk-font-mini)',
        fontWeight: 'var(--sk-weight-mini)',
        lineHeight: '16px',
        color: 'var(--sk-blue-text)',
        background: 'var(--sk-blue-surface)',
        whiteSpace: 'nowrap',
      }}
    >
      P.{page}
    </button>
  );
}
