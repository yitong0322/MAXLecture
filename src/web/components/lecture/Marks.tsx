// What the user marked and wrote stays where the rest is folded: in a line each under a sentence or a card, as small
// signs on a line of contents.
import { Highlighter, Image, Underline, Link2, MessageCircleQuestion, PencilLine, Play, Route, Sparkles, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { isLost, isOnPage, isWritten } from '../../../shared/cardText';
import { t } from '../../../shared/i18n';
import { marksOf, type Mark, type OutlineCard } from '../../../shared/outline';
import type { ColorFamily, ExtraBox, MarkStyle, Quote } from '../../../shared/types';
import { goToWords } from '../../store/uncover';
import { familyVar, highlighted, underlined } from '../shared/colors';
import { MarkdownView } from '../shared/MarkdownView';
import { Quoted } from './Formula';
import { pickMark } from './PageMarks';
import { firstLine } from './words';

/** The names are read when they are shown, in the language of the moment. */
export const MARK_SIGNS: Record<Mark, { label: string; icon: LucideIcon; color: ColorFamily }> = {
  highlight: { get label() { return t('高亮'); }, icon: Highlighter, color: 'yellow' },
  underline: { get label() { return t('下划线'); }, icon: Underline, color: 'blue' },
  annotation: { get label() { return t('批注'); }, icon: PencilLine, color: 'orange' },
  note: { get label() { return t('笔记'); }, icon: PencilLine, color: 'yellow' },
  qa: { get label() { return t('追问'); }, icon: MessageCircleQuestion, color: 'pink' },
  interactive: { get label() { return t('互动图解'); }, icon: Sparkles, color: 'purple' },
  link: { get label() { return t('链接'); }, icon: Link2, color: 'teal' },
};

/** `mark`: what marks the words; `lost`: they are no longer in what the card says. */
interface Line { key: string; icon?: LucideIcon; color?: ColorFamily; body: ReactNode; words?: Quote; mark?: string; lost?: boolean }

/** Marked words in their colour, highlighted or with a line under them. */
const marked = (id: string, words: Quote, color: ColorFamily, style: MarkStyle = 'highlight'): Line => ({
  key: `${id} words`,
  words,
  mark: id,
  body: <span className="mx-marked" style={style === 'underline' ? underlined(color) : highlighted(color)}><Quoted quote={words} /></span>,
});

function linesOf(box: ExtraBox): Line[] {
  const { quote } = box.type === 'note' ? box.payload : {};
  return [...(quote && box.type === 'note' ? [marked(box.id, quote, box.payload.colorTheme)] : []), lineOf(box)];
}

function lineOf(box: ExtraBox): Line {
  switch (box.type) {
    case 'note':
      return { key: box.id, icon: PencilLine, color: box.payload.colorTheme, body: <MarkdownView inline source={firstLine(box.payload.markdownContent) || t('空白笔记')} /> };
    case 'qa': {
      const { messages } = box.payload;
      const asked = messages.find((m) => m.role === 'user')?.content;
      const answer = messages.find((m) => m.role === 'assistant')?.content;
      return {
        key: box.id, icon: MessageCircleQuestion, color: 'pink',
        body: <><strong>{asked ?? t('还没提问')}</strong>{answer ? <MarkdownView inline className="mx-mark-answer" source={firstLine(answer)} /> : null}</>,
      };
    }
    case 'interactive':
      return { key: box.id, icon: Sparkles, color: 'purple', body: box.payload.title || t('互动图解') };
    case 'link':
      return { key: box.id, icon: box.payload.kind === 'video' ? Play : Link2, color: 'teal', body: box.payload.title || box.payload.url };
    case 'source':
      return { key: box.id, icon: Image, color: 'gray', body: box.payload.caption || t('原文第 {pageNumber} 页', { pageNumber: box.payload.pageNumber }) };
  }
}

/** One line for each thing; without `extras` only what is marked in the original of the cards. Marked words lead to where
 * they stand. */
export function MarkLines({ cards, extras = false }: { cards: OutlineCard[]; extras?: boolean }) {
  const lines = cards.flatMap((card) => [
    ...card.highlights.map(({ id, payload }) => ({ ...marked(id, payload.quote, payload.color, payload.style), lost: isLost(card.box.payload.levels, payload.quote) })),
    ...(extras ? card.extras.flatMap(linesOf) : []),
  ]);
  if (!lines.length) return null;
  return (
    <ul className="mx-marks" aria-label={t('我的标记')}>
      {lines.map(({ key, icon: Icon, color, body, words, mark, lost }) => (
        <li key={key} data-mark-line={mark} data-lost={lost || undefined} title={lost ? t('卡片改过，这几个字已不在卡片里') : undefined}>
          {Icon ? <Icon size={13} aria-hidden style={{ color: familyVar(color!, 'text') }} /> : null}
          {words ? (
            <button
              type="button"
              className="mx-mark-link nodrag"
              onClick={(e) => {
                e.stopPropagation();
                // the words of what a card says are right there: their mark is picked, to change it
                if (isWritten(words) && mark) pickMark(mark);
                else goToWords(words);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <span className="mx-mark-words">{body}</span>
              {isOnPage(words) ? <span className="mx-mark-page">P.{words.page}</span> : null}
            </button>
          ) : (
            <span className="mx-mark-words" style={color !== 'gray' ? { color: familyVar(color!, 'text') } : undefined}>{body}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** A sign for each kind of thing the cards have; `far`: and for a link to another chapter. */
export function MarkSigns({ cards, far = false }: { cards: OutlineCard[]; far?: boolean }) {
  const has = cards.map(marksOf);
  const kinds = (Object.keys(MARK_SIGNS) as Mark[]).filter((m) => has.some((s) => s.has(m)));
  if (!kinds.length && !far) return null;
  return (
    <span className="mx-signs">
      {kinds.map((m) => {
        const { label, icon: Icon, color } = MARK_SIGNS[m];
        return <Icon key={m} size={13} role="img" aria-label={label} style={{ color: familyVar(color, 'text') }} />;
      })}
      {far ? <Route size={13} role="img" aria-label={t('连到别的章')} style={{ color: 'var(--sk-ink2)' }} /> : null}
    </span>
  );
}
