// How the window is shared out between the three sidebars (on the left the documents and the knowledge framework, on the
// right the chat with the AI), the canvas between them, the two rows of controls that float over the canvas, the source
// drawer between those rows, and the column of notices at the top right.
// Pure: everything follows from the window's width and
// what is open. The drawer's distance from the top and the bottom follows from the rows' measured heights instead (see
// App and utils/canvasAreaLayout).
//
// Measured in the app (system font): the view bar 355, the page counter 90 (112 in a file of a thousand pages), a
// text pill such as 导入 82, an icon button 45, 12 between groups and 8 between tools.
import { CHAT_WIDTH, DEFAULT_RECENT, SIDEBAR_WIDTH, type SidebarId } from '../store/sidebarPrefs';

/** Between the edge of the canvas area and whatever floats over it. */
export const OVERLAY_GAP = 16;
/** Between a row of controls and a drawer, and between a drawer and the column of notices beside it. */
export const PANEL_GAP = 12;
/** The source drawer (the original pages of a document): never wider than the canvas area
 * less the gap on either side (see sourceDrawerWidth). */
export const SOURCE_DRAWER_WIDTH = 540;
/** A notice card at the top right of the canvas area (the progress of an import). */
export const NOTICE_WIDTH = 320;
/** The column of notices keeps at least this much where an open drawer leaves less beside it: it goes over the
 * drawer's edge rather than squeezing what it says. */
export const NOTICE_COLUMN_MIN = 280;
/** What the sidebars have to leave the canvas (960 − 260): 通读 shows a page there with its card beside it, both large
 * enough to read. */
export const CANVAS_MIN_WIDTH = 700;
/** Where the sidebars at their narrowest would leave the canvas less than this, the least important of them is not
 * drawn (its button comes to the top row): the rows still fit on two lines then. */
export const CANVAS_FLOOR = 480;
/** The button on the top row that brings the knowledge framework back while it is hidden: an icon button and the gap
 * before it. */
export const FRAMEWORK_BUTTON = 45 + 8;
/** The same for the chat, at the end of the top row. */
export const CHAT_BUTTON = 45 + 8;
/** Page counter and tools on one line, at their worst: 112, and 82 and four icon buttons with 8 between. It still
 * counts the model-settings button (45 and the 12 before it), which is on this row only while the documents sidebar is
 * hidden (beside the button that brings the sidebar back) and otherwise at the sidebar's foot. */
export const TOP_ROW_MIN = 480;
/** The views keep clear of the drawer while it leaves at least this much of the canvas area beside it. With less, what
 * they show would be too small to read, so the drawer lies over it. */
export const FIT_BESIDE_DRAWER_MIN = 360;
/** The button that names the open document while the sidebar is hidden. */
export const TITLE_BUTTON = { max: 260, min: 96 } as const;

/** Between the groups on the top row, and between its two lines where it has to wrap. */
export const GROUP_GAP = 12;
/** A control on the top or bottom row with its glass edge: 44 and two edges of 0.5, as a Retina screen draws them
 * (a 1x screen draws each edge as a whole pixel: 46). The rows are measured as drawn; this is what counts until then. */
export const CONTROL_HEIGHT = 45;

/** Where a panel dropped from the top row (导入, 筛选) starts, from the top of its button: a PANEL_GAP under the
 * button's glass, which is the row's full CONTROL_HEIGHT (44 and its edge), so on the line where the drawer and the
 * notices start. */
export const POPOVER_TOP = `calc(100% + ${PANEL_GAP}px)`;

/** The knowledge framework or the chat: shown; hidden, with a button on the top row that brings it back; or none at
 * all, while no document is open. */
export type FrameworkState = 'shown' | 'hidden' | 'none';

export interface ChromeInput {
  viewportWidth: number;
  sidebarOpen: boolean;
  /** The stored width of the documents sidebar. */
  sidebarWidth: number;
  framework: FrameworkState;
  /** The stored width of the knowledge framework. */
  frameworkWidth: number;
  /** The chat on the right; none when not given. */
  chat?: FrameworkState;
  chatWidth?: number;
  /** The sidebars, the one opened last first (sidebarPrefs). */
  recent?: readonly SidebarId[];
  drawerOpen: boolean;
}

type SidebarInput = Omit<ChromeInput, 'drawerOpen'>;
type Widths = Record<SidebarId, number>;

const SIZES: Record<SidebarId, { min: number; max: number; default: number }> = { documents: SIDEBAR_WIDTH, framework: SIDEBAR_WIDTH, chat: CHAT_WIDTH };

/** The sidebars that are asked for, the most important first. */
function wanted(input: SidebarInput): SidebarId[] {
  const open: Widths = { documents: Number(input.sidebarOpen), framework: Number(input.framework === 'shown'), chat: Number(input.chat === 'shown') };
  const order = [...new Set([...(input.recent ?? []), ...DEFAULT_RECENT])];
  return order.filter((id) => open[id]);
}

const storedWidth = (input: SidebarInput, id: SidebarId): number => {
  const w = { documents: input.sidebarWidth, framework: input.frameworkWidth, chat: input.chatWidth ?? CHAT_WIDTH.default }[id];
  return Math.min(SIZES[id].max, Math.max(SIZES[id].min, w));
};

/** What the top row holds besides its tools: the buttons of the framework and the chat while they are not drawn. */
function rowExtra(input: SidebarInput, drawn: readonly SidebarId[]): number {
  const away = (state: FrameworkState | undefined, id: SidebarId) => state !== undefined && state !== 'none' && !drawn.includes(id);
  return (away(input.framework, 'framework') ? FRAMEWORK_BUTTON : 0) + (away(input.chat, 'chat') ? CHAT_BUTTON : 0);
}

/** The sidebars that are drawn, the most important first: the first one always; each other one only while all of them
 * at their narrowest leave the canvas CANVAS_FLOOR. */
function drawnSidebars(input: SidebarInput): SidebarId[] {
  const drawn: SidebarId[] = [];
  for (const id of wanted(input)) {
    const next = [...drawn, id];
    const least = next.reduce((n, x) => n + SIZES[x].min, 0);
    if (!drawn.length || input.viewportWidth - least >= CANVAS_FLOOR) drawn.push(id);
  }
  return drawn;
}

/** What the sidebars together may take while the canvas keeps room for its top row on one line. */
const sidebarRoom = (input: SidebarInput, drawn: readonly SidebarId[]): number => input.viewportWidth - CANVAS_MIN_WIDTH - rowExtra(input, drawn);

/** The stored widths as they are drawn (0 for a sidebar that is not there). A window too small for all of them makes
 * the least important narrower first, then the next, none below its minimum; what was chosen is not forgotten. */
export function sidebarWidths(input: SidebarInput): Widths {
  const drawn = drawnSidebars(input);
  const widths: Widths = { documents: 0, framework: 0, chat: 0 };
  for (const id of drawn) widths[id] = storedWidth(input, id);
  let excess = drawn.reduce((n, id) => n + widths[id], 0) - sidebarRoom(input, drawn);
  for (const id of [...drawn].reverse()) {
    if (excess <= 0) break;
    const cut = Math.min(excess, widths[id] - SIZES[id].min);
    widths[id] -= cut;
    excess -= cut;
  }
  return widths;
}

/** The widest each sidebar may be dragged: as far as pushes those less important than it to their narrowest; those
 * more important stand as they are drawn. */
export function sidebarLimits(input: SidebarInput): Widths {
  const drawn = drawnSidebars(input);
  const widths = sidebarWidths(input);
  const room = sidebarRoom(input, drawn);
  const limit = (id: SidebarId): number => {
    const at = drawn.indexOf(id);
    const beside = drawn.reduce((n, x, i) => (x === id ? n : n + (i < at ? widths[x] : SIZES[x].min)), 0);
    return Math.min(SIZES[id].max, Math.max(SIZES[id].min, room - beside));
  };
  return { documents: limit('documents'), framework: limit('framework'), chat: limit('chat') };
}

export interface CanvasChrome {
  /** As drawn; 0 while the documents sidebar is hidden, or not drawn for want of room. */
  sidebarWidth: number;
  /** As drawn; 0 unless the knowledge framework is shown and has room. */
  frameworkWidth: number;
  /** As drawn; 0 unless the chat is shown and has room. */
  chatWidth: number;
  canvasWidth: number;
  /** The source drawer as drawn; 0 while it is closed. */
  drawerWidth: number;
  /** How much of the canvas area's right side the drawer hides: the drawer and the gap beside it. */
  drawerCover: number;
  /** How much of the canvas's right side the views leave to the drawer: all it hides, or nothing where that would
   * leave them too little (see views/stage). */
  fitCover: number;
  /** The width the top row and the bottom row have: all of the canvas area less the gap on either side. A drawer
   * lies between the rows and never moves them. */
  rowWidth: number;
  /** The widest the document-name button may be; null: only its icon. */
  titleMax: number | null;
  /** The column of notices: its distance from the canvas area's right edge. */
  noticesRight: number;
}

/** The source drawer as drawn: never wider than the canvas area less a gap on either side, as in a window
 * narrower than supported with both sidebars beside it. Its page is drawn to fit. */
export const sourceDrawerWidth = (canvasWidth: number): number => Math.min(SOURCE_DRAWER_WIDTH, canvasWidth - 2 * OVERLAY_GAP);

export function canvasChrome(input: ChromeInput): CanvasChrome {
  const { viewportWidth, drawerOpen } = input;
  const drawn = drawnSidebars(input);
  const { documents: sidebarWidth, framework: frameworkWidth, chat: chatWidth } = sidebarWidths(input);
  const canvasWidth = viewportWidth - sidebarWidth - frameworkWidth - chatWidth;
  const rowWidth = canvasWidth - 2 * OVERLAY_GAP;
  const drawerWidth = drawerOpen ? sourceDrawerWidth(canvasWidth) : 0;
  const drawerCover = drawerWidth ? OVERLAY_GAP + drawerWidth : 0;
  const fitCover = drawerCover && rowWidth - drawerCover >= FIT_BESIDE_DRAWER_MIN ? drawerCover : 0;
  // the name of the document gives way before the tools, and before the buttons of hidden sidebars
  const forTitle = rowWidth - GROUP_GAP - TOP_ROW_MIN - rowExtra(input, drawn);
  const titleMax = forTitle < TITLE_BUTTON.min ? null : Math.min(TITLE_BUTTON.max, forTitle);
  const noticesRight = drawerCover ? Math.min(drawerCover + PANEL_GAP, canvasWidth - OVERLAY_GAP - NOTICE_COLUMN_MIN) : OVERLAY_GAP;
  return { sidebarWidth, frameworkWidth, chatWidth, canvasWidth, drawerWidth, drawerCover, fitCover, rowWidth, titleMax, noticesRight };
}
