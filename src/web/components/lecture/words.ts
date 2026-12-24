// The few words the pieces and the panels share.
import { t } from '../../../shared/i18n';
import type { PageRange } from '../../../shared/outline';
import type { ExtraBox, LectureView, TextLevel } from '../../../shared/types';
import type { Item } from '../../views/layout';

/** Read when they are shown, in the language of the moment. */
export const VIEW_LABELS: Record<LectureView, string> = {
  get read() { return t('通读'); },
  get nested() { return t('嵌套框'); },
  get tree() { return t('树状图'); },
};
export const LEVEL_LABELS: Record<TextLevel, string> = { full: 'Full', takeaway: 'Takeaway', topic: 'Topic' };

/** `lecture`: in 通读 of a course, which lecture the pages are of. */
export function pagesText([first, last]: PageRange, lecture?: number): string {
  const where = first === last ? `P.${first}` : `P.${first}–${last}`;
  return lecture === undefined ? where : t('第 {n} 讲 {where}', { n: lecture, where });
}

/** The first line of a note, without the marks of its format. */
export const firstLine = (markdown: string): string =>
  (markdown.split('\n').find((l) => l.trim()) ?? '').replace(/^\s*(#+|[-*+]( \[[ xX]\])?|\d+\.|>)\s+/, '').trim();

function nameOfBlock(box: ExtraBox): string {
  switch (box.type) {
    case 'note':
      return firstLine(box.payload.markdownContent) || t('我的笔记');
    case 'qa':
      return box.payload.messages.find((m) => m.role === 'user')?.content ?? t('追问');
    case 'interactive':
      return box.payload.title || box.payload.prompt || t('互动图解');
    case 'link':
      return box.payload.title || box.payload.url || t('链接');
    case 'source':
      return box.payload.caption || t('原文第 {pageNumber} 页', { pageNumber: box.payload.pageNumber });
  }
}

/** What a piece is called, in a few words. */
export function nameOf(item: Item): string {
  switch (item.kind) {
    case 'extra':
      return nameOfBlock(item.box);
    case 'card':
    case 'text':
      return item.card.box.payload.title || t('未命名卡片');
    case 'page':
      return t('第 {page} 页', { page: item.page });
    case 'root':
      return item.title;
    default:
      return item.node.title;
  }
}
