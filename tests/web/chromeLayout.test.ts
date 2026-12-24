// How the window is shared out: the two sidebars, the canvas, what floats over the canvas, and the source drawer.
import { describe, expect, it } from 'vitest';
import {
  canvasChrome,
  FRAMEWORK_BUTTON,
  NOTICE_COLUMN_MIN,
  CANVAS_FLOOR,
  CHAT_BUTTON,
  sidebarLimits,
  sidebarWidths,
  SOURCE_DRAWER_WIDTH,
  TOP_ROW_MIN,
  type ChromeInput,
} from '../../src/web/utils/chromeLayout';

// Most of what follows is about the documents sidebar alone, as with no knowledge framework on the right
// ('none'); the framework has its own part below.
const input = (viewportWidth: number, options: Partial<Omit<ChromeInput, 'viewportWidth'>> = {}): ChromeInput => ({
  viewportWidth,
  sidebarOpen: true,
  sidebarWidth: 260,
  framework: 'none',
  frameworkWidth: 260,
  drawerOpen: false,
  ...options,
});
const chrome = (viewportWidth: number, options: Partial<Omit<ChromeInput, 'viewportWidth'>> = {}) => canvasChrome(input(viewportWidth, options));

describe('how wide the sidebar may be', () => {
  it.each([
    [1440, 480],
    [1100, 400],
    [960, 260],
    [760, 200],
  ])('in a window %i wide: at most %i', (viewportWidth, max) => {
    expect(sidebarLimits(input(viewportWidth)).documents).toBe(max);
  });

  it.each([
    [480, 960, 260],
    [260, 1440, 260],
    [480, 1440, 480],
    [200, 760, 200],
  ])('a stored width of %i in a window %i wide is drawn %i wide', (stored, viewportWidth, drawn) => {
    expect(sidebarWidths(input(viewportWidth, { sidebarWidth: stored })).documents).toBe(drawn);
  });
});

describe('the knowledge framework, second on the left', () => {
  it('the default window with both sidebars: 260 each, the canvas between them', () => {
    expect(chrome(1440, { framework: 'shown' })).toMatchObject({ sidebarWidth: 260, frameworkWidth: 260, canvasWidth: 920, rowWidth: 888 });
  });

  it('hidden, or with no document open, it takes no room', () => {
    expect(chrome(1440, { framework: 'hidden' })).toMatchObject({ frameworkWidth: 0, canvasWidth: 1180 });
    expect(chrome(1440, { framework: 'none' })).toMatchObject({ frameworkWidth: 0, canvasWidth: 1180 });
  });

  it.each([
    [1220, 260, 260],
    [1200, 260, 240],
    [1160, 260, 200],
    [1120, 220, 200],
    [1100, 200, 200],
  ])('in a window %i wide the canvas keeps 700: the framework narrows first, then the documents (%i and %i)', (viewportWidth, documents, framework) => {
    const c = chrome(viewportWidth, { framework: 'shown' });
    expect([c.sidebarWidth, c.frameworkWidth]).toEqual([documents, framework]);
    expect(c.canvasWidth).toBe(700);
  });

  it('neither goes below 200: narrower than that, the canvas gets less', () => {
    expect(chrome(960, { framework: 'shown' })).toMatchObject({ sidebarWidth: 200, frameworkWidth: 200, canvasWidth: 560 });
  });

  it('either one alone keeps to what the window leaves it', () => {
    expect(chrome(960, { sidebarOpen: false, framework: 'shown', frameworkWidth: 480 })).toMatchObject({ frameworkWidth: 260, canvasWidth: 700 });
  });

  it('the documents may be dragged as far as pushes the framework to its narrowest; the framework stops at the documents', () => {
    expect(sidebarLimits(input(1440, { framework: 'shown' }))).toMatchObject({ documents: 480, framework: 480 });
    expect(sidebarLimits(input(1280, { framework: 'shown' }))).toMatchObject({ documents: 380, framework: 320 });
    expect(sidebarLimits(input(1100, { framework: 'shown' }))).toMatchObject({ documents: 200, framework: 200 });
    expect(sidebarLimits(input(1280, { sidebarOpen: false, framework: 'shown' })).framework).toBe(480);
  });

  it('while it is hidden, the button that brings it back is on the top row, and the canvas keeps room for that too', () => {
    expect(FRAMEWORK_BUTTON).toBe(53); // an icon button and the gap before it
    const c = chrome(960, { framework: 'hidden' });
    expect(c).toMatchObject({ sidebarWidth: 207, canvasWidth: 753, rowWidth: 721 });
    expect(c.rowWidth).toBeGreaterThanOrEqual(TOP_ROW_MIN + FRAMEWORK_BUTTON);
    expect(sidebarLimits(input(960, { framework: 'hidden' })).documents).toBe(207);
  });

  it('with the documents hidden too, their name gets what that button leaves', () => {
    expect(chrome(780, { sidebarOpen: false, framework: 'hidden' }).titleMax).toBe(203); // 748 − 12 − 480 − 53
    expect(chrome(960, { sidebarOpen: false, framework: 'hidden' }).titleMax).toBe(260);
    expect(chrome(1440, { sidebarOpen: false, framework: 'hidden' }).titleMax).toBe(260);
  });

  it('with the drawer open in the default window, the rows keep the whole canvas area and the drawer lies between them', () => {
    expect(chrome(1440, { framework: 'shown', drawerOpen: true })).toMatchObject({ drawerWidth: 540, drawerCover: 556, rowWidth: 888 });
  });
});

describe('what the canvas area gets', () => {
  it('the default window with the sidebar open', () => {
    expect(chrome(1440)).toEqual({ sidebarWidth: 260, frameworkWidth: 0, chatWidth: 0, canvasWidth: 1180, drawerWidth: 0, drawerCover: 0, fitCover: 0, rowWidth: 1148, titleMax: 260, noticesRight: 16 });
  });

  it('all of the window while the sidebar is hidden', () => {
    expect(chrome(1440, { sidebarOpen: false })).toMatchObject({ sidebarWidth: 0, canvasWidth: 1440, rowWidth: 1408 });
  });

  it('the smallest window: a sidebar stored wider is drawn narrower, so the top row still fits', () => {
    expect(chrome(960, { sidebarWidth: 480 })).toMatchObject({ sidebarWidth: 260, canvasWidth: 700, rowWidth: 668 });
  });
});

describe('the source drawer open', () => {
  it('is 540 wide and lies between the two rows: they keep the whole width of the canvas area, in any window', () => {
    expect(SOURCE_DRAWER_WIDTH).toBe(540);
    for (const viewportWidth of [960, 1100, 1280, 1440, 1920]) {
      for (const sidebarOpen of [true, false]) {
        const closed = chrome(viewportWidth, { sidebarOpen });
        const open = chrome(viewportWidth, { sidebarOpen, drawerOpen: true });
        expect(open.rowWidth).toBe(closed.rowWidth);
        expect(open.titleMax).toBe(closed.titleMax);
        expect(open).toMatchObject({ drawerWidth: 540, drawerCover: 556 });
      }
    }
  });

  it('is never wider than the canvas area less the gap on either side', () => {
    expect(chrome(400, { sidebarOpen: false, drawerOpen: true })).toMatchObject({ canvasWidth: 400, drawerWidth: 368, drawerCover: 384 });
  });

  it('closed, it asks nothing of anything', () => {
    expect(chrome(960)).toMatchObject({ drawerWidth: 0, drawerCover: 0, fitCover: 0, noticesRight: 16 });
  });
});

describe('the column of notices at the top right of the canvas area', () => {
  it('ends where the rows do while no drawer is open', () => {
    expect(chrome(1440).noticesRight).toBe(16);
  });

  it('ends a panel’s gap short of an open drawer', () => {
    expect(chrome(1440, { drawerOpen: true }).noticesRight).toBe(568); // 540 + 16 + 12
  });

  it('but leaves the column 280 where the drawer leaves less', () => {
    expect(NOTICE_COLUMN_MIN).toBe(280);
    expect(chrome(960, { drawerOpen: true }).noticesRight).toBe(404); // 700 − 16 − 280: over the drawer's edge
  });
});

describe('every window the app supports, either sidebar open or hidden, at any width, the drawer open or closed', () => {
  // Both sidebars at once fit beside a one-line top row from 1100 wide (see above); one of them, in any window.
  const cases = (['none', 'hidden', 'shown'] as const).flatMap((framework) =>
    [960, 1100, 1280, 1440]
      .filter((viewportWidth) => framework !== 'shown' || viewportWidth >= 1100)
      .flatMap((viewportWidth) =>
        [true, false].flatMap((sidebarOpen) =>
          [260, 480].flatMap((sidebarWidth) => [false, true].map((drawerOpen) => ({ viewportWidth, sidebarOpen, sidebarWidth, framework, frameworkWidth: sidebarWidth, drawerOpen }))),
        ),
      ),
  );

  it.each(cases)('$viewportWidth wide, documents open: $sidebarOpen ($sidebarWidth), framework: $framework, drawer open: $drawerOpen: the top row fits on one line', ({ viewportWidth, ...options }) => {
    const c = chrome(viewportWidth, options);
    expect(c.rowWidth).toBeGreaterThanOrEqual(TOP_ROW_MIN + (options.framework === 'hidden' ? FRAMEWORK_BUTTON : 0));
    if (!options.sidebarOpen && options.framework === 'none') expect(c.titleMax).toBe(260); // and the name of the document is on it, as wide as it gets
  });
});

describe('how wide the document name in the toolbar may be (sidebar hidden)', () => {
  it('its full width in the smallest window', () => {
    expect(chrome(960, { sidebarOpen: false }).titleMax).toBe(260);
  });

  it('the drawer never makes it narrower: the rows do not move for it', () => {
    expect(chrome(1440, { sidebarOpen: false, drawerOpen: true }).titleMax).toBe(260);
    expect(chrome(1280, { sidebarOpen: false, drawerOpen: true }).titleMax).toBe(260);
  });

  it('less in a window narrower than the app supports', () => {
    expect(chrome(700, { sidebarOpen: false }).titleMax).toBe(176);
  });

  it('and nothing but its icon when there is hardly any room', () => {
    expect(chrome(600, { sidebarOpen: false }).titleMax).toBeNull();
  });
});

describe('how much of the canvas area’s right side the views leave to the drawer', () => {
  it('nothing while the drawer is closed', () => {
    expect(chrome(1440).fitCover).toBe(0);
  });

  it('all the drawer hides (540 and the gap beside it), while what it leaves is worth fitting into', () => {
    expect(chrome(1440, { drawerOpen: true }).fitCover).toBe(556); // 592 left beside the drawer
    expect(chrome(1280, { drawerOpen: true }).fitCover).toBe(556); // 432
    expect(chrome(960, { drawerOpen: true, sidebarOpen: false }).fitCover).toBe(556); // 372
  });

  it('but nothing where that would shrink everything into a strip', () => {
    expect(chrome(1100, { drawerOpen: true }).fitCover).toBe(0); // 252 left
    expect(chrome(960, { drawerOpen: true }).fitCover).toBe(0); // 112 left
    expect(chrome(1440, { framework: 'shown', drawerOpen: true }).fitCover).toBe(0); // 332 left
  });
});

describe('the chat on the right', () => {
  it('takes its stored width beside the others, and the canvas keeps 700 by narrowing the least important first', () => {
    // 1440: 740 for the sidebars; 360 + 260 + 260 is 880: the framework to 200, the documents to 200, the chat to 340
    expect(chrome(1440, { framework: 'shown', chat: 'shown' })).toMatchObject({ chatWidth: 340, sidebarWidth: 200, frameworkWidth: 200, canvasWidth: 700 });
    // opened last, the framework keeps its width and the documents and the chat give way
    expect(chrome(1440, { framework: 'shown', chat: 'shown', recent: ['framework', 'documents', 'chat'] })).toMatchObject({ frameworkWidth: 260, sidebarWidth: 200, chatWidth: 280 });
    expect(chrome(1920, { framework: 'shown', chat: 'shown' })).toMatchObject({ chatWidth: 360, sidebarWidth: 260, frameworkWidth: 260, canvasWidth: 1040 });
  });

  it('hidden, or with no document open, it takes no room', () => {
    expect(chrome(1440, { chat: 'hidden' })).toMatchObject({ chatWidth: 0, canvasWidth: 1180 });
    expect(chrome(1440, { chat: 'none', chatWidth: 500 })).toMatchObject({ chatWidth: 0, canvasWidth: 1180 });
  });

  it('where all three at their narrowest leave the canvas less than 480, the least important ones are not drawn', () => {
    expect(CANVAS_FLOOR).toBe(480);
    // 960: the chat (280) and the documents (200) leave 480; the framework would leave 280
    expect(chrome(960, { framework: 'shown', chat: 'shown' })).toMatchObject({ chatWidth: 280, sidebarWidth: 200, frameworkWidth: 0, canvasWidth: 480 });
    // the framework opened last: it stays, and the documents give way
    expect(chrome(960, { framework: 'shown', chat: 'shown', recent: ['framework', 'chat', 'documents'] })).toMatchObject({ frameworkWidth: 200, chatWidth: 280, sidebarWidth: 0 });
  });

  it('a sidebar that is not drawn for want of room has its button on the top row, and that is counted too', () => {
    const c = chrome(960, { framework: 'shown', chat: 'shown' });
    expect(c.rowWidth).toBe(448);
    // 1100: all three would leave 420; without the framework the room is 1100 − 700 − 53 and both narrow to their least
    expect(chrome(1100, { framework: 'shown', chat: 'shown' })).toMatchObject({ frameworkWidth: 0, sidebarWidth: 200, chatWidth: 280, canvasWidth: 620 });
    expect(chrome(1280, { framework: 'shown', chat: 'shown' })).toMatchObject({ frameworkWidth: 200, sidebarWidth: 200, chatWidth: 280, canvasWidth: 600 });
  });

  it('the one opened last is always drawn, however small the window', () => {
    expect(chrome(600, { sidebarOpen: false, chat: 'shown' })).toMatchObject({ chatWidth: 280, canvasWidth: 320 });
  });

  it('hidden, its button is on the top row', () => {
    expect(CHAT_BUTTON).toBe(53);
    expect(chrome(780, { sidebarOpen: false, chat: 'hidden' }).titleMax).toBe(203); // 748 − 12 − 480 − 53
  });

  it('each may be dragged as far as pushes those less important to their narrowest; those more important stand as drawn', () => {
    expect(sidebarLimits(input(1440, { framework: 'shown', chat: 'shown' }))).toEqual({ chat: 340, documents: 200, framework: 200 });
    expect(sidebarLimits(input(1920, { framework: 'shown', chat: 'shown' }))).toEqual({ chat: 560, documents: 480, framework: 480 });
    expect(sidebarLimits(input(1920, { framework: 'shown', chat: 'shown', recent: ['documents', 'chat', 'framework'] }))).toEqual({ documents: 480, chat: 560, framework: 480 });
    expect(sidebarLimits(input(1600, { framework: 'shown', chat: 'shown' }))).toEqual({ chat: 500, documents: 340, framework: 280 });
  });

  it('the source drawer lies at the right of the canvas area, beside the chat', () => {
    expect(chrome(1920, { framework: 'shown', chat: 'shown', drawerOpen: true })).toMatchObject({ drawerWidth: 540, drawerCover: 556, fitCover: 556 });
  });
});
