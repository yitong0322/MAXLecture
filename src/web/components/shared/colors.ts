// SmartKit color-family helpers. Every color comes from smartkit-tokens.css variables.
import { t } from '../../../shared/i18n';
import type { ColorFamily } from '../../../shared/types';

export type ColorStep = 'surface' | 'soft' | 'mid' | 'strong' | 'solid' | 'text' | 'deep' | 'on';

/** `var(--sk-<family>-<step>)` */
export const familyVar = (family: ColorFamily, step: ColorStep): string => `var(--sk-${family}-${step})`;

/** Marked with a highlighter: the colour is as light in the dark theme, so what is written on it stays dark. */
export const highlighted = (family: ColorFamily) => ({ background: familyVar(family, 'mid'), color: familyVar(family, 'on') });

/** Where a line under words is drawn: on the page of a file, which is white in both themes; on a dark ground of a
 * page (light words, as on a dark slide); or on the app's own cards, which follow the theme. */
export type Ground = 'paper' | 'dark' | 'app';

/** The colour of a line under words, at 3:1 or more against its ground in both themes: on white paper half way
 * from `solid` to `on` (the one is light in the dark theme, the other dark in both, so it keeps its hue there), `mid` on a
 * dark ground, and in the app the step of text, which is light in the dark theme. */
export const underInk = (family: ColorFamily, ground: Ground): string =>
  ground === 'paper' ? `color-mix(in srgb, ${familyVar(family, 'solid')} 50%, ${familyVar(family, 'on')})` : familyVar(family, ground === 'dark' ? 'mid' : 'text');

/** Marked with a line under the words, on the app's own cards. */
export const underlined = (family: ColorFamily) => ({
  textDecorationLine: 'underline',
  textDecorationStyle: 'solid',
  textDecorationColor: underInk(family, 'app'),
  textDecorationThickness: '2px',
  textUnderlineOffset: '3px',
} as const);

/** Read when they are shown, in the language of the moment. */
export const COLOR_LABELS: Record<ColorFamily, string> = {
  get gray() { return t('灰色'); },
  get blue() { return t('蓝色'); },
  get teal() { return t('青色'); },
  get green() { return t('绿色'); },
  get yellow() { return t('黄色'); },
  get orange() { return t('橙色'); },
  get red() { return t('红色'); },
  get pink() { return t('粉色'); },
  get purple() { return t('紫色'); },
};

/** Colors offered by the FoldBox highlight toolbar. */
export const HIGHLIGHT_COLORS: readonly ColorFamily[] = ['yellow', 'green', 'blue', 'pink', 'purple'];
