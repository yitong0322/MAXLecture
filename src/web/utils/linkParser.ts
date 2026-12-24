// External link parsing for LinkBox: recognise YouTube and Bilibili videos (BV / av) and turn them into
// embeddable player URLs; every other http(s) page is an article. Also the "mm:ss note" timestamp helpers.
import type { LinkKind } from '../../shared/types';

export type VideoProvider = 'youtube' | 'bilibili';

export interface ParsedLinkMeta {
  /** Normalised absolute URL (https:// added when the scheme was missing). The input as-is when unparseable. */
  url: string;
  kind: LinkKind;
  provider: VideoProvider | null;
  /** YouTube video id, Bilibili BV id or "av123". */
  videoId: string | null;
  /** Player URL to put in an <iframe>; null for articles and generic links. */
  embedUrl: string | null;
  /** Start time carried by the original link (YouTube ?t=, Bilibili ?t=), in seconds. */
  startSeconds: number | null;
}

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const BV_ID = /^BV[0-9A-Za-z]{10}$/;

function toUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  // "youtu.be/xyz" or "www.bilibili.com/video/..." without a scheme: assume https if it looks like a host
  const candidate = hasScheme ? trimmed : /^[\w-]+(\.[\w-]+)+(\/|$)/.test(trimmed) ? `https://${trimmed}` : null;
  if (!candidate) return null;
  try {
    return new URL(candidate);
  } catch {
    return null;
  }
}

/** "90", "90s", "1m30s", "1h2m3s" → seconds. */
function parseTimeParam(value: string | null): number | null {
  if (!value) return null;
  if (/^\d+$/.test(value)) return Number(value);
  const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(value);
  if (!m || (!m[1] && !m[2] && !m[3])) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0);
}

function youtubeId(u: URL): string | null {
  const host = u.hostname.replace(/^(www\.|m\.|music\.)/, '');
  let id: string | null = null;
  if (host === 'youtu.be') id = u.pathname.split('/')[1] ?? null;
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else {
      const m = /^\/(?:embed|shorts|live|v)\/([^/?#]+)/.exec(u.pathname);
      id = m ? m[1] : null;
    }
  }
  return id && YT_ID.test(id) ? id : null;
}

function bilibiliId(u: URL): { bvid?: string; aid?: string } | null {
  const host = u.hostname.replace(/^(www\.|m\.)/, '');
  if (host !== 'bilibili.com') return null;
  const m = /^\/video\/([^/?#]+)/.exec(u.pathname);
  if (!m) return null;
  if (BV_ID.test(m[1])) return { bvid: m[1] };
  const av = /^av(\d+)$/i.exec(m[1]);
  return av ? { aid: av[1] } : null;
}

export function parseExternalLink(rawUrl: string): ParsedLinkMeta {
  const u = toUrl(rawUrl);
  const generic: ParsedLinkMeta = {
    url: u ? u.href : rawUrl.trim(),
    kind: 'generic',
    provider: null,
    videoId: null,
    embedUrl: null,
    startSeconds: null,
  };
  if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return generic;

  const yt = youtubeId(u);
  if (yt) {
    return {
      ...generic,
      kind: 'video',
      provider: 'youtube',
      videoId: yt,
      embedUrl: `https://www.youtube.com/embed/${yt}`,
      startSeconds: parseTimeParam(u.searchParams.get('t') ?? u.searchParams.get('start')),
    };
  }

  const bili = bilibiliId(u);
  if (bili) {
    const embed = new URL('https://player.bilibili.com/player.html');
    if (bili.bvid) embed.searchParams.set('bvid', bili.bvid);
    else embed.searchParams.set('aid', bili.aid!);
    const page = u.searchParams.get('p');
    if (page && /^\d+$/.test(page)) embed.searchParams.set('page', page);
    return {
      ...generic,
      kind: 'video',
      provider: 'bilibili',
      videoId: bili.bvid ?? `av${bili.aid}`,
      embedUrl: embed.href,
      startSeconds: parseTimeParam(u.searchParams.get('t')),
    };
  }

  return { ...generic, kind: 'article' };
}

/** The player URL that starts playing at `seconds`. YouTube uses ?start=, Bilibili ?t=. */
export function embedUrlAt(embedUrl: string, seconds: number, autoplay = true): string {
  const s = Math.max(0, Math.floor(seconds));
  let u: URL;
  try {
    u = new URL(embedUrl);
  } catch {
    return embedUrl;
  }
  if (/(^|\.)youtube(-nocookie)?\.com$/.test(u.hostname)) {
    u.searchParams.set('start', String(s));
    if (autoplay) u.searchParams.set('autoplay', '1');
  } else if (/(^|\.)bilibili\.com$/.test(u.hostname)) {
    u.searchParams.set('t', String(s));
    if (autoplay) u.searchParams.set('autoplay', '1');
  } else {
    u.hash = `t=${s}`; // HTML media fragment
  }
  return u.href;
}

/** "02:15 核心定理推导" → { seconds: 135, note }. Also "1:02:03 note". Null when there is no valid time. */
export function parseTimestampNote(input: string): { seconds: number; note: string } | null {
  const m = /^\s*(?:(\d+):)?(\d{1,2}):(\d{2})(?:\s+([\s\S]*))?$/.exec(input);
  if (!m) return null;
  const [h, min, sec] = [Number(m[1] ?? 0), Number(m[2]), Number(m[3])];
  if (sec >= 60 || (m[1] !== undefined && min >= 60)) return null;
  return { seconds: h * 3600 + min * 60 + sec, note: (m[4] ?? '').trim() };
}

/** 135 → "02:15", 3723 → "1:02:03". */
export function formatTimestamp(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
