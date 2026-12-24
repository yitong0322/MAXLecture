// A link: a video (YouTube / Bilibili, embedded player with "mm:ss note" timestamps that seek the player) or an article
// on the web, whose text can be fetched and made into cards like a file. On the canvas it is a tile; pressed, it opens
// large over the canvas.
import { Link2, Play } from 'lucide-react';
import { useMemo, useState, type CSSProperties, type FormEvent } from 'react';
import { t } from '../../../shared/i18n';
import { api } from '../../api/client';
import { describeImportError, importIntoDocument, useImports } from '../../store/imports';
import { useWorkspaceStore } from '../../store/workspaceStore';
import { isJobActive } from '../../../shared/imports';
import { newId } from '../../../shared/factories';
import type { LinkBox } from '../../../shared/types';
import { embedUrlAt, formatTimestamp, parseExternalLink, parseTimestampNote } from '../../utils/linkParser';
import { familyVar } from '../shared/colors';
import './blocks.css';

const S = {
  root: { display: 'flex', flexDirection: 'column', gap: 10, color: 'var(--sk-ink)', fontSize: 'var(--sk-font-caption)' },
  link: { alignSelf: 'flex-start', color: 'var(--sk-primary)', fontSize: 'var(--sk-font-caption)', textDecoration: 'none' },
  player: {
    width: '100%',
    aspectRatio: '16 / 9',
    flex: 'none',
    border: 'none',
    borderRadius: 'var(--sk-radius-info)',
    background: 'var(--sk-fill)',
  },
  list: { display: 'flex', flexDirection: 'column', gap: 4, overflowY: 'auto', maxHeight: 220 },
  stamp: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    gap: 8,
    alignItems: 'baseline',
    textAlign: 'left',
    padding: '6px 10px',
    border: 'none',
    borderRadius: 'var(--sk-radius-list-icon)',
    background: 'var(--sk-fill)',
    color: 'var(--sk-ink)',
    fontFamily: 'inherit',
    fontSize: 'var(--sk-font-caption)',
    cursor: 'pointer',
  },
  time: { color: 'var(--sk-primary)', fontFamily: 'var(--sk-font-mono)', fontWeight: 'var(--sk-weight-tag)' },
  form: { display: 'flex', gap: 6, flex: 'none' },
  input: {
    flex: 1,
    minWidth: 0,
    padding: '7px 10px',
    borderRadius: 'var(--sk-radius-input)',
    border: '0.5px solid var(--sk-border)',
    background: 'var(--sk-page)',
    color: 'var(--sk-ink)',
    fontFamily: 'inherit',
    fontSize: 'var(--sk-font-caption)',
    outline: 'none',
  },
  button: {
    flex: 'none',
    padding: '7px 12px',
    border: 'none',
    borderRadius: 'var(--sk-radius-input)',
    background: 'var(--sk-primary-fill)',
    color: 'var(--sk-on-primary-fill)',
    fontFamily: 'inherit',
    fontSize: 'var(--sk-font-tag)',
    fontWeight: 'var(--sk-weight-tag)',
    cursor: 'pointer',
  },
  ghost: {
    flex: 'none',
    padding: '4px 8px',
    border: 'none',
    borderRadius: 'var(--sk-radius-list-icon)',
    background: 'transparent',
    color: 'var(--sk-ink3)',
    fontFamily: 'inherit',
    fontSize: 'var(--sk-font-tag)',
    cursor: 'pointer',
  },
  muted: { color: 'var(--sk-ink2)', fontSize: 'var(--sk-font-caption)', lineHeight: 'var(--sk-line-body)' },
  error: { color: 'var(--sk-danger)', fontSize: 'var(--sk-font-tag)' },
  thumb: { width: '100%', maxHeight: 140, objectFit: 'cover', borderRadius: 'var(--sk-radius-info)', flex: 'none' },
} satisfies Record<string, CSSProperties>;

const kindLabel = (kind: 'video' | 'article' | 'generic'): string => ({ video: t('视频'), article: t('文章'), generic: t('链接') })[kind];

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
};


export const linkTitle = ({ payload: { title, url } }: LinkBox): string => title || (url ? hostOf(url) : t('外部链接'));

/** On the canvas: where it leads, and how many moments of a video have a note. */
export function LinkTile({ box, selected }: { box: LinkBox; selected: boolean }) {
  const { kind, url, timestamps } = box.payload;
  const Icon = kind === 'video' ? Play : Link2;
  const about = [kindLabel(kind), ...(url ? [hostOf(url)] : []), ...(timestamps.length ? [t('{n} 处时间戳', { n: timestamps.length })] : [])];
  return (
    <button
      type="button"
      className="mx-block mx-tile"
      data-box-type="link"
      data-box-id={box.id}
      data-selected={selected}
      title={linkTitle(box)}
      onClick={() => useWorkspaceStore.getState().openBox(box.id)}
    >
      <span className="mx-tile-sign" style={{ background: familyVar('teal', 'surface'), color: familyVar('teal', 'text') }}>
        <Icon size={16} aria-hidden />
      </span>
      <span className="mx-tile-words">
        <strong>{linkTitle(box)}</strong>
        <span>{about.join(' · ')}</span>
      </span>
    </button>
  );
}

/** Opened, over the canvas. */
export function LinkView({ box }: { box: LinkBox }) {
  const p = box.payload;
  return (
    <div style={S.root}>
      {!p.url ? <UrlForm box={box} /> : p.kind === 'video' ? <VideoBody box={box} /> : <ArticleBody box={box} />}
      {p.url ? (
        <a style={S.link} href={p.url} target="_blank" rel="noopener noreferrer">
          {t('打开原页')}
        </a>
      ) : null}
    </div>
  );
}

/** A link without an address yet. */
function UrlForm({ box }: { box: LinkBox }) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const meta = parseExternalLink(value);
    if (meta.kind === 'generic' && !/^https?:/i.test(meta.url)) {
      setError(t('请输入 http(s) 链接'));
      return;
    }
    useWorkspaceStore.getState().updateBoxPayload<'link'>(box.id, {
      url: meta.url,
      kind: meta.kind,
      embedUrl: meta.embedUrl,
      title: box.payload.title || hostOf(meta.url),
    });
  };
  return (
    <form style={S.form} onSubmit={submit}>
      <input
        style={S.input}
        value={value}
        placeholder={t('粘贴 B 站 / YouTube 视频或文章链接')}
        aria-label={t('链接地址')}
        onChange={(e) => {
          setValue(e.target.value);
          setError(null);
        }}
      />
      <button type="submit" className="sk-pressable" style={S.button}>
        {t('添加')}
      </button>
      {error ? (
        <span role="alert" style={S.error}>
          {error}
        </span>
      ) : null}
    </form>
  );
}

function VideoBody({ box }: { box: LinkBox }) {
  const p = box.payload;
  const base = useMemo(() => p.embedUrl ?? parseExternalLink(p.url).embedUrl, [p.embedUrl, p.url]);
  const [seek, setSeek] = useState<{ seconds: number; nonce: number } | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const stamps = useMemo(() => [...p.timestamps].sort((a, b) => a.seconds - b.seconds), [p.timestamps]);

  const src = base ? (seek ? embedUrlAt(base, seek.seconds) : base) : null;

  const add = (e: FormEvent) => {
    e.preventDefault();
    const parsed = parseTimestampNote(draft);
    if (!parsed) {
      setError(t('格式：mm:ss 备注，例如 02:15 核心定理推导'));
      return;
    }
    useWorkspaceStore.getState().updateBoxPayload<'link'>(box.id, (old) => ({
      ...old,
      timestamps: [...old.timestamps, { id: newId('ts'), seconds: parsed.seconds, note: parsed.note }],
    }));
    setDraft('');
    setError(null);
  };

  const remove = (id: string) =>
    useWorkspaceStore
      .getState()
      .updateBoxPayload<'link'>(box.id, (old) => ({ ...old, timestamps: old.timestamps.filter((t) => t.id !== id) }));

  return (
    <>
      {src ? (
        <iframe
          // remount on every seek so clicking the same timestamp twice jumps again
          key={seek?.nonce ?? 0}
          style={S.player}
          src={src}
          title={p.title || t('视频播放器')}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
        />
      ) : (
        <div style={S.muted}>{t('这个视频没法内嵌播放，请点「打开原页」观看。')}</div>
      )}
      {stamps.length ? (
        <div style={S.list} aria-label={t('时间戳笔记')}>
          {stamps.map((stamp) => {
            const label = formatTimestamp(stamp.seconds);
            return (
              <div key={stamp.id} style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button
                  type="button"
                  className="sk-pressable"
                  style={S.stamp}
                  onClick={() => setSeek((s) => ({ seconds: stamp.seconds, nonce: (s?.nonce ?? 0) + 1 }))}
                  title={t('跳到 {label}', { label })}
                >
                  <span style={S.time}>{label}</span>
                  <span>{stamp.note}</span>
                </button>
                <button type="button" style={S.ghost} aria-label={t('删除时间戳 {label}', { label })} onClick={() => remove(stamp.id)}>
                  ×
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <div style={S.muted}>{t('记下关键时刻，点时间就能跳回去。')}</div>
      )}
      <form style={S.form} onSubmit={add}>
        <input
          style={S.input}
          value={draft}
          placeholder={t('mm:ss 备注，例如 02:15 核心定理推导')}
          aria-label={t('时间戳笔记')}
          onChange={(e) => {
            setDraft(e.target.value);
            setError(null);
          }}
        />
        <button type="submit" className="sk-pressable" style={S.button}>
          {t('记录时间戳')}
        </button>
      </form>
      {error ? (
        <div role="alert" style={S.error}>
          {error}
        </div>
      ) : null}
    </>
  );
}

/** What became of the page being turned into cards: being fetched; queued (`batchId`); or not fetched. */
type ImportState = { phase: 'idle' } | { phase: 'fetching' } | { phase: 'queued'; batchId: string } | { phase: 'error'; message: string };

function ArticleBody({ box }: { box: LinkBox }) {
  const p = box.payload;
  const [state, setState] = useState<ImportState>({ phase: 'idle' });
  // the local service imports the page into the document, whatever the window shows meanwhile (store/imports)
  const job = useImports((s) => (state.phase === 'queued' ? (s.batches.find((b) => b.id === state.batchId)?.jobs[0] ?? null) : null));

  const importArticle = async () => {
    const wsId = box.workspaceId;
    setState({ phase: 'fetching' });
    await useWorkspaceStore.getState().flushSave();
    const result = await importIntoDocument(wsId, p.url, (id) => api.addSourceUrl(id, { url: p.url }));
    setState(result.error ? { phase: 'error', message: result.error } : { phase: 'queued', batchId: result.id });
  };

  const failed = job?.state === 'failed' && job.error ? describeImportError(job.error.code, job.error.message) : state.phase === 'error' ? state.message : null;
  const running = state.phase === 'fetching' || (job !== null && isJobActive(job));
  const said = state.phase === 'fetching' ? t('正在抓取正文…') : job && isJobActive(job) ? t('正在生成知识卡片…') : job && !failed ? t('已生成 {count} 张卡片', { count: job.total }) : null;
  return (
    <>
      {p.thumbnailUrl ? <img src={p.thumbnailUrl} alt="" style={S.thumb} /> : null}
      <div style={S.muted}>
        {p.description || hostOf(p.url)}
      </div>
      {p.kind === 'article' ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 'none' }}>
          <button type="button" className="sk-pressable" style={{ ...S.button, opacity: running ? 0.6 : 1 }} disabled={running} onClick={() => void importArticle()}>
            {t('抓取正文，生成卡片')}
          </button>
          <span aria-live="polite" style={S.muted}>
            {said}
          </span>
        </div>
      ) : null}
      {failed ? (
        <div role="alert" style={S.error}>
          {failed}
        </div>
      ) : null}
    </>
  );
}
