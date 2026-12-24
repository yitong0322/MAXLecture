import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { FilterPopover } from '../../src/web/components/panels/FilterPopover';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { makeSampleSnapshot } from '../helpers';

const store = () => useWorkspaceStore.getState();

beforeEach(() => {
  configureWorkspaceStore({ save: async () => undefined, saveDebounceMs: 10_000 });
  store().reset();
  store().loadSnapshot(makeSampleSnapshot());
});

describe('the filter', () => {
  const button = () => screen.getByRole('button', { name: /^筛选/ });
  const panel = () => screen.getByRole('dialog', { name: '筛选' });
  const chip = (name: string) => within(panel()).getByRole('button', { name });

  it('is an icon with its name; everything one can have on a card is on at first, and the cards with none of it', () => {
    render(<FilterPopover />);
    expect(button().textContent).toBe('');
    expect(button()).toHaveAttribute('title', '筛选');
    expect(button()).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(button());
    expect(within(panel()).getByText('显示')).toBeInTheDocument();
    const chips = within(panel()).getAllByRole('button');
    expect(chips.map((b) => b.textContent)).toEqual(['高亮', '下划线', '批注', '笔记', '追问', '互动图解', '链接', '没有标记的']);
    expect(chips.every((b) => b.getAttribute('aria-pressed') === 'true')).toBe(true);
    expect(within(panel()).queryByRole('button', { name: '全部显示' })).toBeNull();
  });

  it('a press on a kind hides it, a press again brings it back; the button says what is hidden', () => {
    render(<FilterPopover />);
    fireEvent.click(button());
    fireEvent.click(chip('高亮'));
    fireEvent.click(chip('没有标记的'));
    expect(store().ui.hidden).toEqual(['highlight', 'unmarked']);
    expect(chip('高亮')).toHaveAttribute('aria-pressed', 'false');
    expect(chip('笔记')).toHaveAttribute('aria-pressed', 'true');
    expect(button()).toHaveAttribute('title', '筛选：不看高亮、没有标记的');
    expect(button()).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(chip('高亮'));
    expect(store().ui.hidden).toEqual(['unmarked']);
    fireEvent.click(chip('全部显示'));
    expect(store().ui.hidden).toEqual([]);
    expect(button()).toHaveAttribute('title', '筛选');
    expect(within(panel()).queryByRole('button', { name: '全部显示' })).toBeNull();
  });

  it('closes with Escape and with a press elsewhere, and what is hidden stays hidden', () => {
    render(<FilterPopover />);
    fireEvent.click(button());
    fireEvent.click(chip('链接'));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(button());
    fireEvent(document.body, new Event('pointerdown', { bubbles: true }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(store().ui.hidden).toEqual(['link']);
  });
});
