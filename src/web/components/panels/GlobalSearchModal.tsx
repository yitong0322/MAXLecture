// Global search (⌘K / ⌘F): everything that is written in the document, the original included. Choosing a hit leads to
// it: words of the original to their page in 通读, everything else to its block in the view that is open. What a branch or
// a filter leaves out is shown again first. What is typed can also be asked of the AI (AskOption).
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Search } from 'lucide-react';
import { isCourseWorkspaceId } from '../../../shared/course';
import { t } from '../../../shared/i18n';
import type { BoxType, SearchField, SearchHit } from '../../../shared/types';
import { findWords } from '../../../shared/words';
import { useLanguage } from '../../store/language';
import { pickBoxes } from '../../store/picked';
import { goToWords, uncover } from '../../store/uncover';
import { findBox, useWorkspaceStore } from '../../store/workspaceStore';
import { FORMULA, normalizeQuery, searchWorkspaceBoxes } from '../../utils/search';
import { MarkdownView } from '../shared/MarkdownView';
import { GlassSurface } from '../ui/GlassSurface';
import { AskOption, chooseAsk, useAskChoice, useCanAsk } from './AskOption';

/** Read when they are shown, in the language of the moment. */
const boxTypeLabel = (type: BoxType): string =>
  ({ fold: t('卡片'), source: t('原文切片'), qa: t('追问'), note: t('笔记'), interactive: t('互动图解'), link: t('链接'), highlight: t('高亮') })[type];

const fieldLabel = (field: SearchField): string =>
  ({
    title: t('标题'),
    takeaway: t('一句话'),
    key: t('要点'),
    full: t('原文'),
    note: t('笔记'),
    qa: t('追问'),
    link: t('链接'),
    caption: t('图注'),
    interactive: t('互动图解'),
    highlight: t('高亮'),
    underline: t('下划线'),
  })[field];

const MAX_RESULTS = 50;

/** Leads to a hit of `query`. */
export function reveal({ boxId, field, paragraphIndex }: Pick<SearchHit, 'boxId' | 'field' | 'paragraphIndex'>, query: string): void {
  const state = useWorkspaceStore.getState();
  const box = findBox(state, boxId);
  if (!box) return;
  uncover(boxId);
  pickBoxes([boxId]);
  if (box.type === 'highlight') return goToWords(box.payload.quote);
  const paragraph = box.type === 'fold' && field === 'full' && paragraphIndex !== null ? box.payload.paragraphs[paragraphIndex] : null;
  if (box.type !== 'fold' || !paragraph) return state.focusBox(boxId);
  const { sourceId } = box.payload;
  const text = query.trim();
  if (sourceId && paragraph.pageNumber) goToWords({ text, sourceId, page: paragraph.pageNumber, rects: [] }, { cardId: boxId, within: paragraph.text });
  else goToWords({ text, boxId, ranges: findWords([paragraph.text], text).map((r) => ({ ...r, paragraphIndex: paragraphIndex! })) });
}

export interface GlobalSearchModalProps {
  open: boolean;
  onClose: () => void;
}

export function GlobalSearchModal({ open, onClose }: GlobalSearchModalProps) {
  const boxes = useWorkspaceStore((s) => s.snapshot?.boxes);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const hits = useMemo(() => (boxes ? searchWorkspaceBoxes(boxes, query).slice(0, MAX_RESULTS) : []), [boxes, query]);
  // in a course, which lecture each hit is in: the name of its branch
  const branches = useWorkspaceStore((s) => (s.snapshot && isCourseWorkspaceId(s.snapshot.workspace.id) ? s.snapshot.treeNodes : null));
  const lectureOf = useMemo(() => {
    if (!branches) return () => null;
    const names = new Map(branches.map((n) => [n.id, n.title]));
    const docs = new Map((boxes ?? []).map((b) => [b.id, b.workspaceId]));
    return (boxId: string) => names.get(docs.get(boxId) ?? '') ?? null;
  }, [branches, boxes]);
  const language = useLanguage();
  // 问 AI: first where what is typed is a question, else where nothing is found
  const ask = useAskChoice(query, hits.length > 0);
  const askable = useCanAsk();
  const askAt = !ask ? -1 : ask.first ? 0 : hits.length;
  const count = hits.length + (ask ? 1 : 0);
  const hitAt = (i: number) => hits[ask?.first ? i - 1 : i];
  const at = (n: number) => (ask?.first ? n + 1 : n);
  const titles = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of boxes ?? []) {
      const p = b.payload as { title?: string };
      m.set(b.id, p.title || (b.type === 'note' && b.payload.quote ? t('批注') : b.type === 'highlight' && b.payload.style === 'underline' ? t('下划线') : boxTypeLabel(b.type)));
    }
    return m;
    // the names it gives are those of the language
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boxes, language]);

  useEffect(() => {
    if (!open) return;
    setActive(0);
    const t = setTimeout(() => inputRef.current?.select(), 0);
    return () => clearTimeout(t);
  }, [open]);
  useEffect(() => setActive(0), [query]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);

  if (!open) return null;

  const choose = (hit: SearchHit) => {
    reveal(hit, query);
    onClose();
  };
  const chooseAt = (i: number) => {
    if (ask && i === askAt) {
      // a question asked is in the drawer now; Enter the next time search opens is not to ask it again
      if (ask.kind === 'ask') setQuery('');
      onClose();
      return chooseAsk(ask);
    }
    const hit = hitAt(i);
    if (hit) choose(hit);
  };
  const askOption = ask ? <AskOption choice={ask} index={askAt} active={active === askAt} onHover={() => setActive(askAt)} onChoose={() => chooseAt(askAt)} /> : null;

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(count - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      chooseAt(active);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 50,
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'flex-start',
        paddingTop: '12vh',
        background: 'rgb(var(--sk-shadow-rgb) / 0.16)',
      }}
    >
      <GlassSurface
        solid
        role="dialog"
        aria-modal="true"
        aria-label={t('全局搜索')}
        style={{ width: 'min(640px, calc(100vw - 32px))', maxHeight: '70vh', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 18px', borderBottom: '0.5px solid var(--sk-border)' }}>
          <Search size={18} color="var(--sk-ink3)" />
          <input
            ref={inputRef}
            type="search"
            role="searchbox"
            aria-label={t('搜索画布')}
            aria-controls="maxlec-search-results"
            aria-activedescendant={active < count ? `maxlec-hit-${active}` : undefined}
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={askable ? t('搜索全部卡片和原文，或者向 AI 提问') : t('搜索全部卡片，包括折叠起来的原文')}
            className="sk-text-body"
            style={{ flex: 1, border: 'none', outline: 'none', background: 'transparent', color: 'var(--sk-ink)', fontFamily: 'inherit' }}
          />
          <kbd className="sk-text-mini" style={{ color: 'var(--sk-ink3)', fontFamily: 'var(--sk-font-mono)' }}>
            Esc
          </kbd>
        </div>

        <ul
          id="maxlec-search-results"
          ref={listRef}
          role="listbox"
          aria-label={t('搜索结果')}
          style={{ listStyle: 'none', margin: 0, padding: 8, overflowY: 'auto' }}
        >
          {ask?.first ? askOption : null}
          {hits.map((hit, i) => (
            <li
              key={`${hit.boxId}-${hit.field}-${hit.paragraphIndex ?? ''}-${i}`}
              id={`maxlec-hit-${at(i)}`}
              data-index={at(i)}
              role="option"
              aria-selected={at(i) === active}
              onMouseEnter={() => setActive(at(i))}
              onClick={() => choose(hit)}
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--sk-radius-input)',
                cursor: 'pointer',
                background: at(i) === active ? 'var(--sk-blue-surface)' : 'transparent',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
                <span className="sk-text-tag" style={{ color: 'var(--sk-ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {titles.get(hit.boxId)}
                </span>
                <span
                  className="sk-text-mini"
                  style={{ padding: '1px 6px', borderRadius: 'var(--sk-radius-pill)', background: 'var(--sk-fill)', color: 'var(--sk-ink2)', flex: 'none' }}
                >
                  {fieldLabel(hit.field)}
                  {hit.pageNumber !== null ? ` · P.${hit.pageNumber}` : hit.paragraphIndex !== null ? t(' · 第 {n} 段', { n: hit.paragraphIndex + 1 }) : ''}
                </span>
                {lectureOf(hit.boxId) ? (
                  <span className="sk-text-mini" style={{ color: 'var(--sk-ink3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {lectureOf(hit.boxId)}
                  </span>
                ) : null}
              </div>
              <div className="sk-text-caption" style={{ color: 'var(--sk-ink2)' }}>
                <Highlighted text={hit.snippet} query={query} />
              </div>
            </li>
          ))}
          {query.trim() && !hits.length ? (
            <li role="presentation" className="sk-text-caption" style={{ padding: 12, color: 'var(--sk-ink3)' }}>
              {t('没有找到「{query}」', { query: query.trim() })}
            </li>
          ) : null}
          {ask && !ask.first ? askOption : null}
        </ul>
      </GlassSurface>
    </div>
  );
}

const MARKED = { background: 'var(--sk-yellow-soft)', color: 'var(--sk-yellow-on)' };

/** An excerpt with what was looked for marked: its letters, or all of a formula they are in. */
function Highlighted({ text, query }: { text: string; query: string }) {
  const at = text.toLowerCase().indexOf(normalizeQuery(query));
  const to = at + normalizeQuery(query).length;
  const parts: ReactNode[] = [];
  const words = (from: number, end: number) => {
    const [a, b] = [Math.min(end, Math.max(from, at)), Math.max(from, Math.min(end, to))];
    if (at < 0 || a >= b) return void parts.push(text.slice(from, end));
    parts.push(text.slice(from, a), <mark key={a} style={MARKED}>{text.slice(a, b)}</mark>, text.slice(b, end));
  };
  let done = 0;
  for (const { 0: formula, index } of text.matchAll(FORMULA)) {
    words(done, index);
    done = index + formula.length;
    const drawn = <MarkdownView key={`f${index}`} inline source={formula} />;
    parts.push(at >= 0 && at < done && to > index ? <mark key={`m${index}`} style={MARKED}>{drawn}</mark> : drawn);
  }
  words(done, text.length);
  return <>{parts}</>;
}
