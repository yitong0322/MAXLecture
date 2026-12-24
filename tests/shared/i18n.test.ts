// The two languages of the interface: t() gives a text, written in Chinese in the code,
// in the language chosen in the settings.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EN } from '../../src/shared/i18n/en';
import { getLanguage, inEveryLanguage, isLanguage, onLanguageChange, setLanguage, t, textIn } from '../../src/shared/i18n';

afterEach(() => setLanguage('zh'));

describe('t()', () => {
  it('is Chinese until told otherwise: the app has been Chinese so far', () => {
    expect(getLanguage()).toBe('zh');
    expect(t('删除')).toBe('删除');
  });

  it('gives the English of the table once the language is English', () => {
    setLanguage('en');
    expect(t('删除')).toBe(EN['删除']);
    expect(t('删除')).toBe('Delete');
  });

  it('shows the Chinese of a text the table has no English for, never a blank', () => {
    setLanguage('en');
    expect(t('一句表里没有的话')).toBe('一句表里没有的话');
  });

  it('fills in what it is given, in either language', () => {
    expect(t('第 {page} 页', { page: 3 })).toBe('第 3 页');
    setLanguage('en');
    expect(t('第 {page} 页', { page: 3 })).toBe('Page 3');
    expect(t('{label}（{hint}）', { label: 'Search', hint: '⌘K' })).toBe('Search (⌘K)');
  });

  it('counts in English: one card, two cards; Chinese has one form', () => {
    expect(t('{n} 张卡片', { n: 1 })).toBe('1 张卡片');
    setLanguage('en');
    expect(t('{n} 张卡片', { n: 1 })).toBe('1 card');
    expect(t('{n} 张卡片', { n: 2 })).toBe('2 cards');
    expect(t('{n} 张卡片', { n: 0 })).toBe('0 cards');
  });

  it('leaves a placeholder it is not given as it is', () => {
    setLanguage('en');
    expect(t('第 {page} 页')).toBe('Page {page}');
  });

  it('tells two English words apart where Chinese has one', () => {
    setLanguage('en');
    expect(t('追问')).toBe('Question');
    expect(t('追问', { ctx: 'act' })).toBe('Ask');
    expect(t('删除', { ctx: 'no such context' })).toBe('Delete');
  });
});

describe('the language', () => {
  it('tells whoever listens when it changes, once', () => {
    const heard = vi.fn();
    const stop = onLanguageChange(heard);
    setLanguage('en');
    setLanguage('en');
    stop();
    setLanguage('zh');
    expect(heard.mock.calls).toEqual([['en']]);
  });

  it('is one of two', () => {
    expect(['zh', 'en'].every(isLanguage)).toBe(true);
    expect(isLanguage('fr')).toBe(false);
    expect(isLanguage(undefined)).toBe(false);
  });

  it('a text can be had in a given language, whatever the interface is in', () => {
    expect(textIn('en', '删除')).toBe('Delete');
    setLanguage('en');
    expect(textIn('zh', '删除')).toBe('删除');
  });

  it('a name the app gives can be recognised in both languages', () => {
    expect(inEveryLanguage('未命名文档')).toEqual(['未命名文档', 'Untitled']);
  });
});
