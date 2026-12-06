// The simple board description that the rest of the tool works with.
// It is made from a KiCad file once. The drawing code never looks at the KiCad file.

import type { Point, Polygon, Rect } from "./geometry";

export type RowKind = "pins" | "sockets" | "opening" | "off";
export const ROW_KINDS: RowKind[] = ["pins", "sockets", "opening", "off"];

export interface Pin {
  key: string;
  number: string;
  name: string;
  x: number;
  y: number;
}

export interface PinRow {
  id: string;
  title: string;
  // One line of pins, or two lines next to each other (a double row). Pins in each line are in order.
  lines: Pin[][];
  pitch: number;
  defaultKind: RowKind;
  // The part's own outline, used when the row is cut out as an opening.
  outline: Rect;
}

export type OpeningShape = "rect" | "circle";

export interface Opening {
  id: string;
  title: string;
  shape: OpeningShape;
  // For a circle, the rectangle is its bounding square.
  box: Rect;
  defaultOn: boolean;
}

export interface Board {
  name: string;
  outline: Polygon;
  rows: PinRow[];
  openings: Opening[];
}

export function rowPins(row: PinRow): Pin[] {
  return row.lines.flat();
}

export function allPins(board: Board): Pin[] {
  return board.rows.flatMap(rowPins);
}

export function pinCenter(pins: Pin[]): Point {
  const sum = pins.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
  return { x: sum.x / pins.length, y: sum.y / pins.length };
}
