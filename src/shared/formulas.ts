// The formulas in the text of a file without pages (Markdown, or a Word document written that way), by the same signs a
// card has them by (src/web/components/shared/markdown.ts).

export interface Formula {
  /** Where it is in the text, its signs included. */
  start: number;
  end: number;
  tex: string;
  /** On a line of its own; it has the end of that line with it. */
  display: boolean;
}

/** What is no formula comes first: a sign written as a sign, and code. */
const SIGNS = /^\s*~~~[\s\S]*|\\[\s\S]|(`+)(?:[\s\S]*?[^`])\1(?!`)|\$\$([\s\S]+?)\$\$(?:[^\S\n]*\n)?|\$(?!\s)((?:\\\$|[^$\n])+?)(?<!\s)\$(?!\d)/g;

export function formulasIn(text: string): Formula[] {
  if (!text.includes('$')) return [];
  return [...text.matchAll(SIGNS)].flatMap((m) => {
    const tex = (m[2] ?? m[3] ?? '').trim();
    return tex ? [{ start: m.index, end: m.index + m[0].length, tex, display: m[2] !== undefined }] : [];
  });
}
