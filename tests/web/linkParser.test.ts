import { describe, expect, it } from 'vitest';
import { embedUrlAt, formatTimestamp, parseExternalLink, parseTimestampNote } from '../../src/web/utils/linkParser';

describe('parseExternalLink', () => {
  it('turns a Bilibili BV link into an embeddable player URL', () => {
    const meta = parseExternalLink('https://www.bilibili.com/video/BV1xx411c7mD');
    expect(meta.kind).toBe('video');
    expect(meta.provider).toBe('bilibili');
    expect(meta.videoId).toBe('BV1xx411c7mD');
    expect(meta.embedUrl).toMatch(/^https:\/\/player\.bilibili\.com\/player\.html\?/);
    expect(new URL(meta.embedUrl!).searchParams.get('bvid')).toBe('BV1xx411c7mD');
  });

  it('turns a Bilibili av link into a player URL with aid', () => {
    const meta = parseExternalLink('https://www.bilibili.com/video/av170001?p=2');
    expect(meta.kind).toBe('video');
    const embed = new URL(meta.embedUrl!);
    expect(embed.searchParams.get('aid')).toBe('170001');
    expect(embed.searchParams.get('page')).toBe('2');
  });

  it('turns youtu.be and youtube.com watch links into the embed URL', () => {
    const short = parseExternalLink('youtu.be/dQw4w9WgXcQ');
    expect(short.kind).toBe('video');
    expect(short.provider).toBe('youtube');
    expect(short.embedUrl).toBe('https://www.youtube.com/embed/dQw4w9WgXcQ');

    const watch = parseExternalLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90s');
    expect(watch.embedUrl).toBe('https://www.youtube.com/embed/dQw4w9WgXcQ');
    expect(watch.startSeconds).toBe(90);
  });

  it('recognises ordinary pages as articles and other schemes as generic', () => {
    const article = parseExternalLink('https://example.com/blog/lagrange-multipliers');
    expect(article).toMatchObject({ kind: 'article', embedUrl: null, provider: null });
    expect(article.url).toBe('https://example.com/blog/lagrange-multipliers');
    expect(parseExternalLink('mailto:someone@example.com').kind).toBe('generic');
    expect(parseExternalLink('not a url').kind).toBe('generic');
  });

  it('parses and formats mm:ss timestamps and seeks the player', () => {
    expect(parseTimestampNote('02:15 核心定理推导')).toEqual({ seconds: 135, note: '核心定理推导' });
    expect(parseTimestampNote('1:02:03 小结')).toEqual({ seconds: 3723, note: '小结' });
    expect(parseTimestampNote('没有时间')).toBeNull();
    expect(parseTimestampNote('02:75 bad')).toBeNull();
    expect(formatTimestamp(135)).toBe('02:15');
    expect(formatTimestamp(3723)).toBe('1:02:03');
    expect(new URL(embedUrlAt('https://www.youtube.com/embed/dQw4w9WgXcQ', 135)).searchParams.get('start')).toBe('135');
    expect(new URL(embedUrlAt('https://player.bilibili.com/player.html?bvid=BV1xx411c7mD', 135)).searchParams.get('t')).toBe('135');
  });
});
