// t() for a sentence that holds something other than text, such as the name of a button drawn as one: each language
// puts it where its own words want it.
import { Fragment, type ReactNode } from 'react';
import { t, type TextParams } from '../../shared/i18n';

/** `zh` is the sentence in Chinese with {placeholders}; a parameter that is not text or a number is put in as it is. */
export function tNode(zh: string, params: Record<string, ReactNode>): ReactNode {
  const texts: TextParams = {};
  const nodes: Record<string, ReactNode> = {};
  for (const [name, value] of Object.entries(params)) {
    if (typeof value === 'string' || typeof value === 'number') texts[name] = value;
    else nodes[name] = value;
  }
  return t(zh, texts)
    .split(/\{(\w+)\}/)
    .map((part, i) => (i % 2 ? <Fragment key={i}>{part in nodes ? nodes[part] : `{${part}}`}</Fragment> : part));
}
