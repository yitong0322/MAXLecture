// 树状图, and 嵌套框 of a course at Topic: a branch folded away. Its name stands for all that is in it meanwhile: the lines of the cards under it go to the
// name, and it says how many sections it holds.
import { sectionsOf, type Outline, type OutlineNode } from '../../shared/outline';

export function foldAway(outline: Outline, shut: ReadonlySet<string>): Outline {
  if (!shut.size) return outline;
  const fold = (n: OutlineNode): OutlineNode => {
    if (shut.has(n.id) && n.kids.length) {
      const under = sectionsOf({ ...outline, chapters: n.kids });
      return { ...n, kids: [], folded: { sections: under.length, cards: under.flatMap((s) => s.cards) } };
    }
    const kids = n.kids.map(fold);
    return kids.every((k, i) => k === n.kids[i]) ? n : { ...n, kids };
  };
  const chapters = outline.chapters.map(fold);
  return chapters.every((c, i) => c === outline.chapters[i]) ? outline : { ...outline, chapters };
}

/** The cards a name stands for: its own, and those folded away under it. */
export const cardsUnderName = (n: OutlineNode) => (n.folded ? [...n.cards, ...n.folded.cards] : n.cards);
