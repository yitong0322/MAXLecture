// One slide of a PowerPoint (.pptx) deck, laid out for drawing in the web app (GET /api/sources/:id/slides/:n).
// The server resolves what PowerPoint inherits (layout and master placeholders, text styles, theme colours and
// fonts), so the client only places boxes. All lengths are points (1/72 inch); colours are CSS colours.

export interface SlideBox {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Clockwise degrees. */
  rotate?: number;
  flipH?: boolean;
  flipV?: boolean;
}

export interface SlideRun {
  text: string;
  size: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  color?: string;
  /** CSS font-family list, without the generic fallback. */
  font?: string;
  /** Percent: positive raises (superscript), negative lowers. */
  baseline?: number;
}

export interface SlideParagraph {
  runs: SlideRun[];
  align: 'left' | 'center' | 'right' | 'justify';
  level: number;
  /** The bullet as it is drawn ("•", "1.", "a)"), or null. */
  bullet: string | null;
  marginLeft: number;
  /** Negative for a hanging indent. */
  indent: number;
  /** Multiple of the font's normal line height (PowerPoint's "single" spacing), or null for single. */
  lineHeight: number | null;
  /** Exact line height in points, when the deck sets one (it wins over lineHeight). */
  lineHeightPt?: number;
  spaceBefore: number;
  spaceAfter: number;
  /** Font size of an empty paragraph (it still takes a line). */
  size: number;
}

export interface SlideText {
  paragraphs: SlideParagraph[];
  anchor: 'top' | 'middle' | 'bottom';
  /** Left, top, right, bottom. */
  insets: [number, number, number, number];
  wrap: boolean;
  /** Text that runs down the box: every line turned a quarter clockwise (`down`) or anticlockwise (`up`), Chinese and
   * Japanese upright with Latin turned clockwise (`eastAsian`), or every letter upright, one under the other (`stacked`). */
  vertical?: 'down' | 'up' | 'eastAsian' | 'stacked';
}

export interface SlideLine {
  color: string;
  width: number;
  /** Dash, gap, dash, gap… in points; none for a solid line. */
  dash?: number[];
}

/** Part of the outline of a shape that is not a plain box (a line, a connector, an arrow, a star, a freeform). */
export interface SlidePath {
  /** SVG path data in points within the shape's box, flipped as the shape is, before the box is turned. */
  d: string;
  /** Filled with the shape's fill, with the colour of its line (a line end, such as an arrowhead), or not at all. */
  fill: 'shape' | 'line' | null;
  /** Darker (below 0) or lighter (above 0) than the fill, as PowerPoint shades the top of a can or the side of a cube. */
  shade?: number;
  /** Drawn with the shape's line. */
  stroke: boolean;
}

export interface SlideTableCell {
  text: SlideText;
  fill: string | null;
  /** The cell's own borders, a side null where it has none; null when the cell sets none (the table style draws them). */
  borders: { l: SlideLine | null; t: SlideLine | null; r: SlideLine | null; b: SlideLine | null } | null;
}

export type SlideShapeRole = 'title' | 'subtitle' | 'body' | 'other';

export type SlideShape =
  | (SlideBox & {
      kind: 'shape';
      geometry: 'rect' | 'roundRect' | 'ellipse' | 'other';
      /** The outline of an `other` shape, when it is one PowerPoint defines that is drawn here; without it, its box. */
      paths?: SlidePath[];
      fill: string | null;
      line: SlideLine | null;
      text: SlideText | null;
      role: SlideShapeRole;
      /** Drawn by the slide's layout or master, not by the slide itself. */
      inherited?: boolean;
    })
  | (SlideBox & {
      kind: 'picture';
      /** File name under the deck's media folder, or null when the browser cannot show it (EMF, WMF, TIFF…). */
      media: string | null;
      /** Fractions cut from each side of the image. */
      crop: { l: number; t: number; r: number; b: number } | null;
      inherited?: boolean;
    })
  | (SlideBox & {
      kind: 'table';
      columns: number[];
      rows: { height: number; cells: SlideTableCell[] }[];
    })
  | (SlideBox & {
      /** A chart, diagram or embedded object that is not drawn. */
      kind: 'object';
    });

export interface SlideLayout {
  /** 1-based position in the deck. */
  number: number;
  count: number;
  width: number;
  height: number;
  hidden: boolean;
  background: { color: string } | { media: string } | null;
  shapes: SlideShape[];
}
