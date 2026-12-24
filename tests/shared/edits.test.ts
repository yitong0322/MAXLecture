// Edits of the canvas asked for in the chat: what the
// model may ask for, how that is checked against the canvas it was shown, and how it is done.
import { describe, expect, it } from 'vitest';
import { applyEdits, briefOf, briefText, checkOps, EDIT_LIMIT, type EditOp } from '../../src/shared/edits';
import { outlineOf, sectionsOf } from '../../src/shared/outline';
import type { FoldBox, TextQuote } from '../../src/shared/types';
import { makeSampleSnapshot, SAMPLE_IDS as I } from '../helpers';

const card = (s: ReturnType<typeof makeSampleSnapshot>, id: string) => s.boxes.find((b): b is FoldBox => b.id === id && b.type === 'fold');

describe('the brief of the canvas the model is shown', () => {
  it('has every section, card, note, other block and link, with their ids, and what is picked', () => {
    const brief = briefOf(makeSampleSnapshot(), { picked: [I.foldA], words: '引入新变量' });
    expect(brief.sections.map((s) => s.id)).toEqual([I.chapter, I.topicA, I.subtopicA1, I.topicB]);
    expect(brief.cards.map((c) => [c.id, c.sectionId])).toEqual([
      [I.foldA, I.topicA],
      [I.foldB, I.topicB],
    ]);
    expect(brief.notes.map((n) => n.id)).toContain(I.note);
    expect(brief.blocks.map((b) => b.id)).toEqual(expect.arrayContaining([I.qa, I.interactive, I.link, I.sourceBox]));
    expect(brief.links).toEqual([{ id: 'edge_next', from: I.foldA, to: I.foldB, kind: 'derive', label: null }]);
    // the words of a picked card go along, so that "this card" can be written about
    expect(brief.cards[0].text).toContain('拉格朗日乘子法引入新变量');
    expect(brief.cards[1].text).toBeUndefined();
    expect(brief.picked).toEqual([I.foldA]);
    expect(brief.words).toBe('引入新变量');
  });

  it('reads as an outline with the ids in brackets', () => {
    const text = briefText(briefOf(makeSampleSnapshot(), { picked: [I.foldA], words: null }));
    expect(text).toContain(`S [${I.chapter}] "约束优化"`);
    expect(text).toContain(`  S [${I.topicA}] "拉格朗日乘子法"`);
    expect(text).toContain(`C [${I.foldA}] "拉格朗日乘子法"`);
    expect(text).toContain(`[edge_next] [${I.foldA}] -derive-> [${I.foldB}]`);
    expect(text).toContain(`Picked: [${I.foldA}]`);
  });
});

describe('what the model asks for is checked against that brief', () => {
  const brief = briefOf(makeSampleSnapshot(), { picked: [], words: null });

  it('keeps what is well formed and names things that are there', () => {
    const { ops, refused } = checkOps(
      [
        { op: 'rename', id: I.topicB, title: 'KKT' },
        { op: 'add_card', ref: 'n1', title: '例子', in: I.topicB },
        { op: 'link', from: 'n1', to: I.foldB, kind: 'example' },
      ],
      brief,
    );
    expect(ops.map((o) => o.op)).toEqual(['rename', 'add_card', 'link']);
    expect(refused).toEqual([]);
  });

  it('refuses ids it was not shown (another document), unknown ops, and what is not well formed', () => {
    const { ops, refused } = checkOps(
      [
        { op: 'delete', id: 'box_of_another_document' },
        { op: 'recolor', id: I.foldA, color: 'red' },
        { op: 'rename', id: I.foldA },
        { op: 'link', from: I.foldA, to: I.note, kind: 'contrast' }, // a note is no card
      ],
      brief,
    );
    expect(ops).toEqual([]);
    expect(refused.map((r) => r.why)).toEqual(['unknown', 'format', 'format', 'unknown']);
    expect(refused[0]).toMatchObject({ index: 0, op: 'delete', id: 'box_of_another_document' });
  });

  it('a ref can only be used after the op that makes it', () => {
    const { ops, refused } = checkOps(
      [
        { op: 'link', from: 'n1', to: I.foldB, kind: 'example' },
        { op: 'add_card', ref: 'n1', title: '例子', in: null },
      ],
      brief,
    );
    expect(ops.map((o) => o.op)).toEqual(['add_card']);
    expect(refused[0].why).toBe('unknown');
  });

  it(`does at most ${EDIT_LIMIT} in one turn`, () => {
    const many = Array.from({ length: EDIT_LIMIT + 5 }, (_, i) => ({ op: 'add_section', title: `节 ${i}`, in: null }));
    const { ops, refused } = checkOps(many, brief);
    expect(ops).toHaveLength(EDIT_LIMIT);
    expect(refused).toHaveLength(5);
    expect(refused.every((r) => r.why === 'limit')).toBe(true);
  });

  it('a lecture of a course may be added to, but not renamed, moved or deleted', () => {
    const fixed = { ...brief, sections: brief.sections.map((s) => (s.id === I.chapter ? { ...s, fixed: true as const } : s)) };
    const { ops, refused } = checkOps(
      [
        { op: 'rename', id: I.chapter, title: 'x' },
        { op: 'delete', id: I.chapter },
        { op: 'add_section', title: '新', in: I.chapter },
      ],
      fixed,
    );
    expect(ops.map((o) => o.op)).toEqual(['add_section']);
    expect(refused.map((r) => r.why)).toEqual(['fixed', 'fixed']);
  });
});

describe('doing them', () => {
  it('adds, renames, links and deletes in one go, and says what changed', () => {
    const s = makeSampleSnapshot();
    const ops: EditOp[] = [
      { op: 'add_section', ref: 's1', title: '例题', in: I.chapter },
      { op: 'add_card', ref: 'c1', title: '例 3.4', takeaway: '一道求极值的题。', points: ['先列 L', '再求驻点'], in: 's1' },
      { op: 'rename', id: I.topicB, title: 'KKT（不等式）' },
      { op: 'link', from: 'c1', to: I.foldA, kind: 'example' },
      { op: 'delete', id: I.note },
    ];
    const { snapshot, changes, refused } = applyEdits(s, ops);
    expect(refused).toEqual([]);
    const section = snapshot.treeNodes.find((n) => n.title === '例题')!;
    expect(section.parentId).toBe(I.chapter);
    const made = snapshot.boxes.find((b): b is FoldBox => b.type === 'fold' && b.payload.title === '例 3.4')!;
    expect(made.payload).toMatchObject({ userEdited: true, status: 'ready', levels: { takeaway: '一道求极值的题。', key: ['先列 L', '再求驻点'] } });
    expect(sectionsOf(outlineOf(snapshot)).find((n) => n.id === section.id)!.kids.flatMap((k) => k.cards.map((c) => c.box.id))).toEqual([made.id]);
    expect(snapshot.treeNodes.find((n) => n.id === I.topicB)!.title).toBe('KKT（不等式）');
    expect(card(snapshot, I.foldB)!.payload.title).toBe('KKT（不等式）'); // the card of the same name with it
    expect(snapshot.edges).toContainEqual(expect.objectContaining({ sourceBoxId: made.id, targetBoxId: I.foldA, relationType: 'example' }));
    expect(snapshot.boxes.some((b) => b.id === I.note)).toBe(false);
    expect(changes.map((c) => [c.op, c.target])).toEqual([
      ['add_section', 'section'],
      ['add_card', 'box'],
      ['rename', 'section'],
      ['link', 'link'],
      ['delete', 'none'],
    ]);
    expect(changes[1]).toMatchObject({ id: made.id, title: '例 3.4' });
    expect(changes[2]).toMatchObject({ title: 'KKT（不等式）', was: 'KKT 条件' });
    expect(changes[4]).toMatchObject({ title: '**自己的理解**：$\\nabla L(\\theta)=0$' });
  });

  it('does not touch what it is given', () => {
    const s = makeSampleSnapshot();
    const before = JSON.stringify(s);
    applyEdits(s, [{ op: 'delete', id: I.foldA }]);
    expect(JSON.stringify(s)).toBe(before);
  });

  it('writes a card as the user would, and a note', () => {
    const { snapshot } = applyEdits(makeSampleSnapshot(), [
      { op: 'write_card', id: I.foldB, points: ['互补松弛', '对偶可行'] },
      { op: 'write_note', id: I.note, text: '新的理解' },
      { op: 'add_note', ref: 'n', text: '一个例子：…', on: I.foldA },
    ]);
    expect(card(snapshot, I.foldB)!.payload).toMatchObject({ userEdited: true, levels: { takeaway: '不等式约束下的最优性条件。', key: ['互补松弛', '对偶可行'] } });
    expect(snapshot.boxes.find((b) => b.id === I.note)).toMatchObject({ payload: { markdownContent: '新的理解' } });
    expect(snapshot.boxes.find((b) => b.type === 'note' && b.payload.markdownContent === '一个例子：…')).toMatchObject({ homeId: I.foldA });
  });

  it('moves a card into another section, and takes a link away', () => {
    const { snapshot, changes } = applyEdits(makeSampleSnapshot(), [
      { op: 'move', id: I.foldB, in: I.topicA },
      { op: 'unlink', id: 'edge_next' },
    ]);
    const topicA = sectionsOf(outlineOf(snapshot)).find((n) => n.id === I.topicA)!;
    expect(JSON.stringify(topicA)).toContain(I.foldB);
    expect(snapshot.edges).toEqual([]);
    expect(changes.map((c) => c.op)).toEqual(['move', 'unlink']);
  });

  it('merges cards into the first: the words of the others follow its own, and what was with them comes along', () => {
    const s = makeSampleSnapshot();
    // words marked in the second card's own text
    const quote: TextQuote = { text: '互补松弛', boxId: I.foldB, ranges: [{ paragraphIndex: 0, start: 20, end: 24 }] };
    s.boxes.push({ id: 'box_hl_b', workspaceId: s.workspace.id, type: 'highlight', payload: { quote, color: 'blue' } });
    const { snapshot, changes } = applyEdits(s, [{ op: 'merge', ids: [I.foldA, I.foldB], title: '拉格朗日与 KKT', takeaway: '两种约束下的最优性条件。' }]);
    const merged = card(snapshot, I.foldA)!;
    expect(card(snapshot, I.foldB)).toBeUndefined();
    expect(merged.payload.title).toBe('拉格朗日与 KKT');
    expect(merged.payload.levels.takeaway).toBe('两种约束下的最优性条件。');
    expect(merged.payload.paragraphs.map((p) => p.pageNumber)).toEqual([3, 4, 6]);
    expect(merged.payload.levels.key).toEqual(['构造拉格朗日函数 $L(x,\\lambda)=f(x)-\\lambda g(x)$', '令 $\\nabla L(\\theta)=0$ 求驻点', '互补松弛']);
    // the note and the link of the second card stand with the first now; the highlight is in its words
    expect(snapshot.boxes.find((b) => b.id === I.note)).toMatchObject({ homeId: I.foldA });
    expect(snapshot.boxes.find((b) => b.id === I.link)).toMatchObject({ homeId: I.foldA });
    expect(snapshot.boxes.find((b) => b.id === 'box_hl_b')).toMatchObject({ payload: { quote: { boxId: I.foldA, ranges: [{ paragraphIndex: 2, start: 20, end: 24 }] } } });
    // the line between the two goes: it would lead from the card to itself
    expect(snapshot.edges).toEqual([]);
    expect(changes).toEqual([expect.objectContaining({ op: 'merge', id: I.foldA, title: '拉格朗日与 KKT', count: 2 })]);
  });

  it('what is gone by the time it is done, or changes nothing, is said, not done', () => {
    const { snapshot, refused, changes } = applyEdits(makeSampleSnapshot(), [
      { op: 'delete', id: 'box_gone' },
      { op: 'link', from: I.foldA, to: I.foldB, kind: 'contrast' }, // the two have a link already
      { op: 'rename', id: I.foldA, title: '拉格朗日乘子法' }, // its name already
    ]);
    expect(changes).toEqual([]);
    expect(refused.map((r) => r.why)).toEqual(['unknown', 'nothing', 'nothing']);
    expect(snapshot).toEqual(makeSampleSnapshot());
  });

  it('keeps a lecture of a course where it is', () => {
    const { refused } = applyEdits(makeSampleSnapshot(), [{ op: 'delete', id: I.chapter }], { isFixed: (id) => id === I.chapter });
    expect(refused).toEqual([expect.objectContaining({ why: 'fixed' })]);
  });

  it('asks the course where a section may go', () => {
    const { refused } = applyEdits(makeSampleSnapshot(), [{ op: 'move', id: I.foldB, in: I.topicA }], { mayGo: () => false });
    expect(refused).toEqual([expect.objectContaining({ why: 'nothing' })]);
  });
});
