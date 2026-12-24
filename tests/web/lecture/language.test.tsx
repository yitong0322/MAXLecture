// The canvas in the language chosen in the settings: what stands on it is drawn again at once in the other one.
import { act, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: () => ({ promise: new Promise(() => {}), destroy: () => {} }) }));
vi.mock('@xyflow/react', async (original) => (await import('../../helpers/flights')).arrivingAtOnce(await original()));

import { setLanguage } from '../../../src/shared/i18n';
import { openLecture, piece } from '../../helpers/canvas';
import { cardId, makeLecture } from '../../helpers/lecture';

const lecture = () =>
  makeLecture({
    title: 'Point Features',
    pageCount: 6,
    tree: [{ title: 'Harris', kids: [{ title: 'Window shift', pages: [1, 2] }, { title: 'Structure tensor', pages: [3, 4] }] }],
  });

afterEach(() => act(() => setLanguage('zh')));

describe('the canvas follows the language', () => {
  it('通读: the pages and the cards on them change their words when the language changes', async () => {
    await openLecture(lecture());
    expect(screen.getAllByRole('button', { name: '给第 1 页新建' }).length).toBeGreaterThan(0);
    expect(piece(cardId('Window shift'))).not.toBeNull();

    act(() => setLanguage('en'));

    expect(screen.queryAllByRole('button', { name: '给第 1 页新建' })).toHaveLength(0);
    expect(screen.getAllByRole('button', { name: 'New for page 1' }).length).toBeGreaterThan(0);
  });

  it('树状图: the names of the sections keep what the lecture calls them, their page counts change', async () => {
    await openLecture(lecture(), 'tree');
    expect(document.body.textContent).toContain('Harris');
    expect(document.body.textContent).toMatch(/\d+ 页/);

    act(() => setLanguage('en'));

    expect(document.body.textContent).toContain('Harris');
    expect(document.body.textContent).not.toMatch(/\d+ 页/);
    expect(document.body.textContent).toMatch(/\d+ pages?/);
  });
});
