// The layout rules fed with what is true right now: the window, the three sidebars, the source drawer.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { readCanvasChrome, readSidebarLimits, useCanvasChrome, useSidebarLimits, useViewportWidth } from '../../src/web/utils/useCanvasChrome';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';
import { configureWorkspaceStore, useWorkspaceStore } from '../../src/web/store/workspaceStore';
import { makeSampleSnapshot } from '../helpers';
import { setWindowSize } from '../helpers/windowSize';

beforeEach(() => {
  localStorage.clear();
  useSidebarPrefs.setState({ ...SIDEBAR_DEFAULTS, chatOpen: false }); // the chat has its own test below
  configureWorkspaceStore({ save: vi.fn(async () => {}), saveDebounceMs: 10_000 });
  useWorkspaceStore.getState().reset();
  useWorkspaceStore.getState().loadSnapshot(makeSampleSnapshot());
});

describe('useViewportWidth', () => {
  it('is the width of the window, and follows it', () => {
    const { result } = renderHook(() => useViewportWidth());
    expect(result.current).toBe(1440);
    setWindowSize(1100);
    expect(result.current).toBe(1100);
  });
});

describe('useCanvasChrome', () => {
  it('follows the window, both sidebars, the drawer, and whether a document is open', () => {
    const { result } = renderHook(() => useCanvasChrome());
    expect(result.current).toMatchObject({ sidebarWidth: 260, frameworkWidth: 260, canvasWidth: 920, drawerCover: 0 });

    act(() => useSidebarPrefs.getState().setOpen(false));
    expect(result.current).toMatchObject({ sidebarWidth: 0, canvasWidth: 1180 });

    act(() => useSidebarPrefs.getState().setFrameworkOpen(false));
    expect(result.current).toMatchObject({ frameworkWidth: 0, canvasWidth: 1440 });

    act(() => useSidebarPrefs.getState().setFrameworkOpen(true));
    act(() => useWorkspaceStore.getState().setView('tree')); // the framework is on the canvas then, and not beside it as well
    expect(result.current).toMatchObject({ frameworkWidth: 0, canvasWidth: 1440 });
    act(() => useWorkspaceStore.getState().setView('nested'));
    expect(result.current).toMatchObject({ frameworkWidth: 260, canvasWidth: 1180 });
    act(() => useSidebarPrefs.getState().setFrameworkOpen(false));

    setWindowSize(1920);
    act(() => useWorkspaceStore.getState().openPdfPreview('src_1', 1));
    expect(result.current).toMatchObject({ drawerWidth: 540, drawerCover: 556 });

    setWindowSize(640);
    expect(result.current).toMatchObject({ canvasWidth: 640, drawerWidth: 540, drawerCover: 556, noticesRight: 344 });
    expect(result.current.titleMax).toBeNull(); // the button of the hidden framework is on the row: 63 left for the name

    act(() => useWorkspaceStore.getState().reset()); // no document: no framework, and no button for it
    expect(result.current.titleMax).toBe(116);
  });

  it('follows the chat on the right too, which keeps its room first while it was opened last', () => {
    const { result } = renderHook(() => useCanvasChrome());
    act(() => useSidebarPrefs.getState().setChatOpen(true));
    // 1440: 740 for the three; the framework and the documents narrow to 200, the chat to 340
    expect(result.current).toMatchObject({ chatWidth: 340, sidebarWidth: 200, frameworkWidth: 200, canvasWidth: 700 });
    setWindowSize(960);
    expect(result.current).toMatchObject({ chatWidth: 280, sidebarWidth: 200, frameworkWidth: 0, canvasWidth: 480 });
    act(() => useSidebarPrefs.getState().setFrameworkOpen(true)); // asked for again: it is the most important now
    expect(result.current).toMatchObject({ frameworkWidth: 200, chatWidth: 280, sidebarWidth: 0 });
    act(() => useWorkspaceStore.getState().reset()); // no document: no chat
    expect(result.current).toMatchObject({ chatWidth: 0, frameworkWidth: 0, sidebarWidth: 260 });
  });

  it('read once, outside a component, it says the same', () => {
    act(() => useSidebarPrefs.getState().setWidth(320));
    act(() => useWorkspaceStore.getState().openPdfPreview('src_1', 1));
    const { result } = renderHook(() => useCanvasChrome());
    expect(readCanvasChrome()).toEqual(result.current);
    expect(readCanvasChrome()).toMatchObject({ sidebarWidth: 320, frameworkWidth: 260, canvasWidth: 860 });
  });

  it('and so do the limits of the sidebars', () => {
    setWindowSize(1280);
    const { result } = renderHook(() => useSidebarLimits());
    expect(result.current).toMatchObject({ documents: 327, framework: 267 }); // less the button of the hidden chat on the top row
    expect(readSidebarLimits()).toEqual(result.current);
  });
});
