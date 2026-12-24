// The second sidebar on the left: the knowledge framework of the open document. Its width is shared out with the
// documents sidebar beside it and the chat on the right (see chromeLayout.test.ts); here, what it does with that. The
// chat is hidden here: its button on the top row takes 53 of the room.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FrameworkSidebar } from '../../src/web/components/panels/FrameworkSidebar';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { useSidebarUi } from '../../src/web/store/sidebarUi';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { makeSampleSnapshot } from '../helpers';
import { setWindowSize } from '../helpers/windowSize';

const prefs = () => useSidebarPrefs.getState();
const sidebar = () => screen.getByRole('complementary', { name: '知识框架侧栏' });
const edge = () => screen.getByRole('separator', { name: '调整知识框架宽度' });

function mount() {
  const user = userEvent.setup();
  render(<FrameworkSidebar />);
  return user;
}

beforeEach(() => {
  localStorage.clear();
  setWindowSize(1440);
  useSidebarPrefs.setState({ ...SIDEBAR_DEFAULTS, chatOpen: false });
  useSidebarUi.setState({ renamingId: null, closedTreeNodeIds: [], selectedTreeNodeId: null });
  configureWorkspaceStore({ save: vi.fn(async () => {}), saveDebounceMs: 10_000 });
  useWorkspaceStore.getState().reset();
  useWorkspaceStore.getState().loadSnapshot(makeSampleSnapshot());
});

describe('what it holds', () => {
  it('the knowledge framework of the open document, under a title', () => {
    mount();
    expect(within(sidebar()).getByText('知识框架')).toBeInTheDocument();
    expect(within(sidebar()).getByRole('navigation', { name: '知识框架' })).toBeInTheDocument();
    expect(within(sidebar()).getByRole('treeitem', { name: /KKT 条件/ })).toBeInTheDocument();
  });

  it('its title row is level with the capsules of the toolbar beside it', () => {
    mount();
    const titleRow = screen.getByRole('button', { name: '收起知识框架' }).parentElement!;
    expect(titleRow).toHaveTextContent('知识框架');
    expect(titleRow).toHaveStyle({ padding: '25px 8px 9px 14px' });
  });

  it('收起知识框架 hides it (remembered)', async () => {
    const user = mount();
    await user.click(screen.getByRole('button', { name: '收起知识框架' }));
    expect(prefs().frameworkOpen).toBe(false);
  });
});

describe('its width', () => {
  it('is the stored width', () => {
    useSidebarPrefs.setState({ frameworkWidth: 333 });
    mount();
    expect(sidebar()).toHaveStyle({ width: '333px' });
  });

  it('in a window too small for both sidebars it gives way first, and the stored width is kept', () => {
    setWindowSize(1260);
    mount();
    expect(sidebar()).toHaveStyle({ width: '247px' }); // 1260 − 700 − 53 − 260
    expect(prefs().frameworkWidth).toBe(260);
    expect(edge()).toHaveAttribute('aria-valuenow', '247');
    expect(edge()).toHaveAttribute('aria-valuemax', '247');
    setWindowSize(1440);
    expect(sidebar()).toHaveStyle({ width: '260px' });
  });

  it('its edge is on the right: pulled right it gets wider, as far as leaves the documents where they are', () => {
    mount();
    fireEvent.mouseDown(edge(), { clientX: 520, button: 0 });
    fireEvent.mouseMove(window, { clientX: 580 });
    expect(prefs().frameworkWidth).toBe(320);
    expect(edge()).toHaveAttribute('aria-valuenow', '320');
    fireEvent.mouseMove(window, { clientX: 9999 });
    expect(prefs().frameworkWidth).toBe(427); // 1440 − 700 − 53 − 260
    fireEvent.mouseMove(window, { clientX: -9999 });
    expect(prefs().frameworkWidth).toBe(200);
    fireEvent.mouseUp(window);
    fireEvent.mouseMove(window, { clientX: 1000 }); // not dragging any more
    expect(prefs().frameworkWidth).toBe(200);
  });

  it('stops where the canvas would get too narrow', () => {
    setWindowSize(1280);
    mount();
    fireEvent.mouseDown(edge(), { clientX: 520, button: 0 });
    fireEvent.mouseMove(window, { clientX: 1280 });
    expect(prefs().frameworkWidth).toBe(267); // 1280 − 700 − 53 − 260
    fireEvent.mouseUp(window);
  });

  it('from the keyboard → widens and ← narrows it; End and Home go to the widest and the narrowest', async () => {
    const user = mount();
    act(() => edge().focus());
    await user.keyboard('{ArrowRight}');
    expect(prefs().frameworkWidth).toBe(276);
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(prefs().frameworkWidth).toBe(244);
    await user.keyboard('{End}');
    expect(prefs().frameworkWidth).toBe(427);
    await user.keyboard('{Home}');
    expect(prefs().frameworkWidth).toBe(200);
  });

  it('a double click on the edge puts the width back', () => {
    mount();
    act(() => prefs().setFrameworkWidth(400));
    fireEvent.mouseDown(edge(), { clientX: 1040, button: 0, detail: 1 });
    fireEvent.mouseUp(window, { clientX: 1040 });
    fireEvent.mouseDown(edge(), { clientX: 1040, button: 0, detail: 2 });
    expect(prefs().frameworkWidth).toBe(260);
    fireEvent.mouseMove(window, { clientX: 980 }); // a shaky second click is not a drag
    fireEvent.mouseUp(window, { clientX: 980 });
    expect(prefs().frameworkWidth).toBe(260);
  });
});
