// A panel that drops from a toolbar button is right-aligned to its button. Where the top row has wrapped onto a
// second line (a window narrower than supported), that could put it outside the row: over the sidebar's edge or
// off the window. It is moved to stay inside.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('../../src/web/api/client', () => ({
  ApiClientError: class extends Error {},
  api: { uploadSource: vi.fn(), addSourceUrl: vi.fn(), ingest: vi.fn() },
}));

import { FilterPopover } from '../../src/web/components/panels/FilterPopover';
import { UploadDropzone } from '../../src/web/components/panels/UploadDropzone';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { shiftInside } from '../../src/web/utils/usePanelShift';
import { makeSampleSnapshot } from '../helpers';

describe('shiftInside: how far to move a panel so it lies inside the line', () => {
  const line = { left: 276, right: 768 };
  it('not at all when it is inside', () => {
    expect(shiftInside({ left: 404, right: 764 }, line)).toBe(0);
    expect(shiftInside({ left: 276, right: 768 }, line)).toBe(0);
  });
  it('right, by what sticks out at the left', () => {
    expect(shiftInside({ left: 192, right: 552 }, line)).toBe(84);
    expect(shiftInside({ left: -128, right: 232 }, { left: 16, right: 448 })).toBe(144);
  });
  it('left, by what sticks out at the right', () => {
    expect(shiftInside({ left: 500, right: 860 }, line)).toBe(-92);
  });
  it('to the left end when the panel is wider than the line: its start is what must be readable', () => {
    expect(shiftInside({ left: 0, right: 360 }, { left: 100, right: 400 })).toBe(100);
    expect(shiftInside({ left: 200, right: 560 }, { left: 100, right: 400 })).toBe(-100);
  });
});

describe('the panels of the toolbar', () => {
  const rect = (left: number, right: number) => ({ left, right, width: right - left, top: 0, bottom: 44, height: 44, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
  /** The toolbar spans 276..768 (a short row, as in a page narrower than supported); the button's wrapper,
   * the toolbar's only child, is where `at` says. */
  const lay = (at: [number, number]) =>
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('role') === 'toolbar') return rect(276, 768);
      if (this.parentElement?.getAttribute('role') === 'toolbar') return rect(...at);
      return rect(0, 0);
    });

  beforeEach(() => {
    configureWorkspaceStore({ save: vi.fn(async () => {}), saveDebounceMs: 10_000 });
    useWorkspaceStore.getState().reset();
    useWorkspaceStore.getState().loadSnapshot(makeSampleSnapshot());
  });
  afterEach(() => vi.restoreAllMocks());

  const openImport = () => {
    render(
      <div role="toolbar">
        <UploadDropzone />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: /导入/ }));
    return screen.getByRole('dialog', { name: '导入文档或网页' });
  };
  const openFilter = () => {
    render(
      <div role="toolbar">
        <FilterPopover />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: '筛选' }));
    return screen.getByRole('dialog', { name: '筛选' });
  };

  it('the import panel (360 wide) is right-aligned to its button while that keeps it inside the line', () => {
    lay([682, 764]); // 404..764
    expect(openImport().style.right).toBe('0px');
  });

  it('and is moved right when its button is near the left end of a short line', () => {
    lay([470, 552]); // 192..552: it would start 84 left of the line, over the sidebar's edge
    expect(openImport().style.right).toBe('-84px');
  });

  it('the filter panel (300 wide) likewise', () => {
    lay([520, 566]); // 266..566: 10 left of the line
    expect(openFilter().style.right).toBe('-10px');
  });

  it('nothing is moved where nothing has been laid out (no sizes to go by)', () => {
    expect(openImport().style.right).toBe('0px');
  });
});
