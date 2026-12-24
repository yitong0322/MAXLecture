// Search covers what is open: in a course every lecture, each hit saying which lecture it is in. Words of a page are
// read in the course's own 通读, where every lecture is: such a hit goes there, without leaving the course.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { api } from '../../../src/web/api/client';
import { GlobalSearchModal, reveal } from '../../../src/web/components/panels/GlobalSearchModal';
import { store } from '../../helpers/canvas';
import { documentOf, folderOf, lectureOf } from '../../helpers/course';
import { openCourseCanvas } from '../../helpers/courseCanvas';
import { cardId } from '../../helpers/lecture';

const one = lectureOf('ws_1', { title: '第一讲', tree: [{ title: 'A', kids: [{ title: 'a', pages: [1, 2] }, { title: 'b', pages: [3, 3] }] }, { title: 'B', pages: [4, 5] }] });
const two = lectureOf('ws_2', { title: '第二讲', tree: [{ title: 'C', kids: [{ title: 'c', pages: [1, 4] }] }, { title: 'D', pages: [5, 6] }] });
const folder = folderOf('fld_ml', '机器学习', [documentOf(one), documentOf(two)]);

afterEach(() => vi.restoreAllMocks());

describe('search in a course', () => {
  it('finds in every lecture, and says which lecture each hit is in', async () => {
    await openCourseCanvas(folder, [one, two]);
    render(<GlobalSearchModal open onClose={() => undefined} />);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '第 4 页的原文' } });
    const hits = within(screen.getByRole('listbox')).getAllByRole('option');
    expect(hits.map((h) => h.textContent)).toEqual([expect.stringMatching(/^B.*第一讲/), expect.stringMatching(/^c.*第二讲/)]);
  });

  it('a hit in what a page says stays in the course, in 通读, at those words', async () => {
    const opened = vi.spyOn(api, 'getWorkspace');
    await openCourseCanvas(folder, [one, two]);
    reveal({ boxId: cardId('c'), field: 'full', paragraphIndex: 3 }, '第 4 页的原文');
    await waitFor(() => expect(store().ui.goTo).toMatchObject({ kind: 'words', quote: { text: '第 4 页的原文', page: 4 } }));
    expect(opened).not.toHaveBeenCalled();
    expect(store().snapshot!.workspace.id).toBe('crs_fld_ml');
    expect(store().snapshot!.workspace.view).toBe('read');
  });

  it('a hit in a card’s title or what it says stays in the course, at the card', async () => {
    const opened = vi.spyOn(api, 'getWorkspace');
    await openCourseCanvas(folder, [one, two]);
    reveal({ boxId: cardId('c'), field: 'title', paragraphIndex: null }, 'c');
    expect(opened).not.toHaveBeenCalled();
    expect(store().snapshot!.workspace.id).toBe('crs_fld_ml');
    expect(store().ui.goTo).toMatchObject({ kind: 'box', id: cardId('c') });
  });
});
