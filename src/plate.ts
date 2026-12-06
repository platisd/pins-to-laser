// Builds the plate drawing (cut lines and engraved parts) from a board description and the user's setup.

import polygonClipping, { type MultiPolygon as ClipMultiPolygon, type Polygon as ClipPolygon } from "polygon-clipping";
import type { Board, Opening, OpeningShape, Pin, PinRow, RowKind } from "./board";
import type { LabelFont } from "./font";
import {
  type Point,
  type Polygon,
  type Rect,
  type Turn,
  boundsOf,
  circlePolygon,
  distanceRectToPolygonEdge,
  growRect,
  polygonArea,
  rectCenter,
  rectCorners,
  rectInsidePolygon,
  rectsOverlap,
  turnPoint,
  turnRect,
} from "./geometry";
import { DOT_RADIUS, LINE_WIDTH, type LabelPin, type LabelRow, MIN_TEXT_MM, type Placement, layoutLabels } from "./layout";
import type { Setup } from "./setup";

export const PIN_SLOT_MM = 1.2;
export const SOCKET_SLOT_MM = 2.6;
export const EDGE_WOOD_MM = 1.5;
const EDGE_ZONE_MM = 1.0;
const TITLE_MAX_MM = 6;
const TITLE_MIN_MM = 2.5;
const TITLE_MARGIN_MM = 1.0;
const SUBTITLE_SCALE = 0.6;
// Size of a moved title when there is no room for it anywhere automatically.
const MOVED_TITLE_MM = 4;
const EDGE_MARGIN_MM = 0.8;
const OPENING_MARGIN_MM = 0.4;
// Space between the title and the subtitle, as a share of the title height.
const LINE_GAP = 0.45;

export type CutShape =
  | { kind: "rect"; rect: Rect }
  | { kind: "circle"; center: Point; radius: number }
  | { kind: "polygon"; rings: Polygon[] };

export interface PlateRow {
  id: string;
  title: string;
  kind: RowKind;
  slot: Rect | null;
  pins: Pin[];
}

export interface PlateOpening {
  id: string;
  title: string;
  shape: OpeningShape;
  // Part outline on the page, before tolerance.
  box: Rect;
  on: boolean;
  added: boolean;
}

export interface PlateLabel extends Placement {
  path: string;
}

export interface PlateWarning {
  key?: string;
  rowId?: string;
  message: string;
}

export interface Plate {
  turn: Turn;
  boardOutline: Polygon;
  outline: Polygon[][];
  bounds: Rect;
  rows: PlateRow[];
  openings: PlateOpening[];
  innerCuts: CutShape[];
  labels: PlateLabel[];
  lines: string[];
  // `problem`: a title the user moved onto an opening, a slot or the plate edge.
  title: { path: string; box: Rect; size: number; center: Point; moved: boolean; problem: boolean } | null;
  textSize: number;
  usedLines: boolean;
  warnings: PlateWarning[];
}

export function autoQuarterTurns(board: Board): number {
  let across = 0;
  let upDown = 0;
  for (const row of board.rows) {
    const line = row.lines[0];
    const first = line[0];
    const last = line[line.length - 1];
    across += Math.abs(last.x - first.x);
    upDown += Math.abs(last.y - first.y);
  }
  return across > upDown ? 1 : 0;
}

export function rowKind(row: PinRow, setup: Setup): RowKind {
  return setup.rows[row.id] ?? row.defaultKind;
}

export function labelText(pin: Pin, setup: Setup): string {
  return (setup.labels[pin.key] ?? pin.name).trim();
}

export function boardOpenings(board: Board, setup: Setup): (Opening & { on: boolean; added: boolean; defaultTitle: string })[] {
  const fromBoard = board.openings.map((o) => {
    const change = setup.openings[o.id] ?? {};
    return { ...o, title: change.name ?? o.title, defaultTitle: o.title, box: change.box ?? o.box, on: change.on ?? o.defaultOn, added: false };
  });
  const added = setup.added_openings.map((o, i) => {
    const change = setup.openings[o.id] ?? {};
    const defaultTitle = `Added opening ${i + 1}`;
    return {
      id: o.id,
      title: change.name ?? defaultTitle,
      defaultTitle,
      shape: o.shape,
      box: change.box ?? o.box,
      defaultOn: true,
      on: change.on ?? true,
      added: true,
    };
  });
  return [...fromBoard, ...added];
}

export function buildPlate(board: Board, setup: Setup, font: LabelFont): Plate {
  const turn: Turn = { quarterTurns: setup.quarter_turns ?? autoQuarterTurns(board), mirror: setup.mirror };
  const tolerance = setup.tolerance_mm;
  const warnings: PlateWarning[] = [];
  const boardOutline = orient(board.outline.map((p) => turnPoint(p, turn)));

  // Rows and their slots.
  const rows: PlateRow[] = board.rows.map((row) => {
    const pins = row.lines.flat().map((pin) => ({ ...pin, ...turnPoint(pin, turn) }));
    const kind = rowKind(row, setup);
    const turnedLines = row.lines.map((line) => line.map((pin) => ({ ...pin, ...turnPoint(pin, turn) })));
    const slot = kind === "pins" || kind === "sockets" ? growRect(slotRect(turnedLines, row.pitch, kind), tolerance) : null;
    return { id: row.id, title: row.title, kind, slot, pins };
  });

  // Openings, including rows cut out as one opening.
  const openings: PlateOpening[] = boardOpenings(board, setup).map((o) => ({
    id: o.id,
    title: o.title,
    shape: o.shape,
    box: turnRect(o.box, turn),
    on: o.on,
    added: o.added,
  }));
  const openingCuts: { id: string; shape: CutShape; box: Rect }[] = [];
  for (const o of openings.filter((item) => item.on)) {
    const box = growRect(o.box, tolerance);
    openingCuts.push({ id: o.id, shape: shapeFor(o.shape, box), box });
  }
  board.rows.forEach((row, i) => {
    if (rows[i].kind === "opening") {
      const box = growRect(turnRect(row.outline, turn), tolerance);
      openingCuts.push({ id: row.id, shape: { kind: "rect", rect: box }, box });
    }
  });

  // Plate outline: the board outline, made a little bigger where a slot is too close to the edge.
  const slots = rows.filter((row) => row.slot !== null);
  let plateOutline = boardOutline;
  if (setup.grow_plate) {
    plateOutline = growForSlots(boardOutline, slots.map((row) => row.slot!));
    // Corners that are cut at an angle can still be too close: add wood around those slots.
    const tooClose = slots
      .map((row) => row.slot!)
      .filter((slot) => !rectInsidePolygon(slot, plateOutline, 0) || distanceRectToPolygonEdge(slot, plateOutline) < EDGE_WOOD_MM - 0.01);
    if (tooClose.length > 0) {
      const merged = polygonClipping.union([toRing(plateOutline)], ...tooClose.map((slot) => [toRing(rectCorners(growRect(slot, EDGE_WOOD_MM)))]));
      merged.sort((a, b) => Math.abs(polygonArea(fromRing(b[0]))) - Math.abs(polygonArea(fromRing(a[0]))));
      plateOutline = orient(fromRing(merged[0][0]));
    }
  }
  for (const row of slots) {
    const slot = row.slot!;
    const inside = rectInsidePolygon(slot, plateOutline, 0);
    const wood = inside ? distanceRectToPolygonEdge(slot, plateOutline) : 0;
    if (wood < EDGE_WOOD_MM - 0.01) {
      warnings.push({
        rowId: row.id,
        message: inside
          ? `Only ${wood.toFixed(1)} mm of wood between slot ${row.title} and the plate edge (${EDGE_WOOD_MM} mm needed). Turn on "Make the plate bigger where needed".`
          : `Slot ${row.title} goes past the plate edge.`,
      });
    }
  }

  // Openings that cross the plate edge become notches in the outline.
  const crossing = openingCuts.filter((cut) => !rectInsidePolygon(cut.box, plateOutline, 0.01));
  const inner = openingCuts.filter((cut) => !crossing.includes(cut));
  let outline: Polygon[][] = [[plateOutline]];
  if (crossing.length > 0) {
    const subject: ClipPolygon = [toRing(plateOutline)];
    const cutters: ClipPolygon[] = crossing.map((cut) => [toRing(cutPolygon(cut.shape))]);
    const result: ClipMultiPolygon = polygonClipping.difference(subject, ...cutters);
    outline = result.map((poly) => poly.map(fromRing)).filter((poly) => poly.length > 0 && poly[0].length >= 3);
    outline.sort((a, b) => Math.abs(polygonArea(b[0])) - Math.abs(polygonArea(a[0])));
  }
  if (outline.length === 0) {
    outline = [[plateOutline]];
    warnings.push({ message: "The openings cover the whole plate." });
  }
  const mainOutline = outline[0][0];
  const bounds = boundsOf(outline.flat(2))!;

  const innerCuts: CutShape[] = [...slots.map((row) => ({ kind: "rect" as const, rect: row.slot! })), ...inner.map((cut) => cut.shape)];
  const obstacles: Rect[] = [...slots.map((row) => row.slot!), ...openingCuts.map((cut) => cut.box)];

  // Labels.
  const center = rectCenter(boundsOf(boardOutline)!);
  const hidden = new Set(setup.hidden);
  const labelRows: LabelRow[] = [];
  const rowGeometry = board.rows
    .map((row, i) => ({ row, plateRow: rows[i] }))
    .filter(({ plateRow }) => plateRow.slot !== null)
    .map(({ row, plateRow }) => rowFrame(row, plateRow, turn, center));
  for (const geometry of rowGeometry) {
    const columns = geometry.lines.map((line) =>
      line
        .filter((pin) => !hidden.has(pin.key) && labelText(pin, setup) !== "")
        .map((pin): LabelPin => {
          const text = labelText(pin, setup);
          return { key: pin.key, text, metrics: font.measure(text), a: geometry.u.x !== 0 ? pin.x : pin.y };
        }),
    );
    if (columns.every((column) => column.length === 0)) {
      continue;
    }
    labelRows.push({
      id: geometry.id,
      u: geometry.u,
      v: geometry.v,
      edge: geometry.edge,
      reach: (a: number) => reachTo(geometry, rowGeometry, a),
      columns,
      double: geometry.lines.length === 2,
    });
  }
  const measure = (text: string) => font.measure(text);

  // Title first, so labels keep clear of it.
  let title: Plate["title"] = null;
  const titleLines = [setup.title.trim(), setup.subtitle.trim()].filter((line) => line !== "");
  if (titleLines.length > 0) {
    // Keep the title clear of the labels as they would be without it, so the title does not make them smaller.
    const withoutTitle = layoutLabels({ rows: labelRows, outline: mainOutline, obstacles, manualSize: setup.text_size_mm, measure });
    const labelZones = withoutTitle.placements.map((p) => growRect(p.box, 1.5));
    for (const p of withoutTitle.placements) {
      if (p.line !== null) {
        labelZones.push(growRect(boundsOf([p.line.from, p.line.to])!, 0.5));
      }
    }
    const automatic = placeTitle(titleLines, font, mainOutline, [...obstacles.map((r) => growRect(r, TITLE_MARGIN_MM)), ...labelZones], center);
    if (setup.title_position !== null) {
      // Moved by the user: same size as it would get automatically, at the chosen place.
      const at = turnPoint(setup.title_position, turn);
      const size = automatic?.size ?? MOVED_TITLE_MM;
      const block = titleBlock(titleLines, font, size, at);
      const problem =
        !rectInsidePolygon(block.box, mainOutline, EDGE_MARGIN_MM) || obstacles.some((r) => rectsOverlap(block.box, growRect(r, OPENING_MARGIN_MM)));
      title = { ...block, size, center: at, moved: true, problem };
      if (problem) {
        warnings.push({ message: "The title overlaps an opening, a slot or the plate edge. Drag it somewhere free." });
      }
    } else {
      title = automatic;
      if (title === null) {
        warnings.push({ message: "The title does not fit in the free space on the plate. Try a shorter title or subtitle, or drag it into place." });
      }
    }
  }

  const layout = layoutLabels({
    rows: labelRows,
    outline: mainOutline,
    obstacles: title === null ? obstacles : [...obstacles, title.box],
    manualSize: setup.text_size_mm,
    measure,
  });
  const labels: PlateLabel[] = layout.placements.map((p) => ({
    ...p,
    path: font.pathData(p.text, { origin: p.origin, along: p.along, up: p.up, capHeight: layout.size }),
  }));
  const lines: string[] = [];
  for (const label of labels) {
    if (label.line !== null) {
      lines.push(linePath(label.line.from, label.line.to), polygonPath(circlePolygon(label.line.from, DOT_RADIUS, 20)));
    }
    if (label.problem === "label") {
      warnings.push({ key: label.key, message: `"${label.text}" touches another label.` });
    } else if (label.problem !== null) {
      const fits = label.fitsCharacters ?? 0;
      const hint = fits > 0 ? ` About ${fits} characters fit, for example "${label.text.slice(0, fits)}".` : "";
      warnings.push({ key: label.key, message: `"${label.text}" is too long for its space.${hint}` });
    }
  }
  if (layout.size < MIN_TEXT_MM - 1e-9) {
    warnings.push({ message: `Text is ${layout.size} mm high. Below ${MIN_TEXT_MM} mm it may not engrave clearly.` });
  }

  return {
    turn,
    boardOutline,
    outline,
    bounds,
    rows,
    openings,
    innerCuts,
    labels,
    lines,
    title,
    textSize: layout.size,
    usedLines: layout.usedLines,
    warnings,
  };
}

function slotRect(lines: Pin[][], pitch: number, kind: RowKind): Rect {
  const pins = lines.flat();
  const box = boundsOf(pins)!;
  const line = lines[0];
  const first = line[0];
  const last = line[line.length - 1];
  const vertical = Math.abs(last.y - first.y) >= Math.abs(last.x - first.x);
  const across = kind === "sockets" ? SOCKET_SLOT_MM / 2 : PIN_SLOT_MM / 2;
  const along = kind === "sockets" ? pitch / 2 : PIN_SLOT_MM / 2;
  return vertical
    ? { left: box.left - across, right: box.right + across, top: box.top - along, bottom: box.bottom + along }
    : { left: box.left - along, right: box.right + along, top: box.top - across, bottom: box.bottom + across };
}

interface RowFrame {
  id: string;
  u: Point;
  v: Point;
  edge: number;
  slot: Rect;
  pitch: number;
  lines: Pin[][];
}

function rowFrame(row: PinRow, plateRow: PlateRow, turn: Turn, center: Point): RowFrame {
  const lines = row.lines.map((line) => line.map((pin) => ({ ...pin, ...turnPoint(pin, turn) })));
  const first = lines[0][0];
  const last = lines[0][lines[0].length - 1];
  const vertical = Math.abs(last.y - first.y) >= Math.abs(last.x - first.x);
  const slot = plateRow.slot!;
  const slotCenter = rectCenter(slot);
  let u: Point;
  let v: Point;
  let edge: number;
  if (vertical) {
    u = { x: 0, y: 1 };
    v = slotCenter.x < center.x ? { x: 1, y: 0 } : { x: -1, y: 0 };
    edge = v.x > 0 ? slot.right : slot.left;
  } else {
    u = { x: 1, y: 0 };
    v = slotCenter.y < center.y ? { x: 0, y: 1 } : { x: 0, y: -1 };
    edge = v.y > 0 ? slot.bottom : slot.top;
  }
  // In a double row, the line nearer the labels comes first.
  const vOf = (pin: Pin) => pin.x * v.x + pin.y * v.y;
  lines.sort((p, q) => vOf(q[0]) - vOf(p[0]));
  return { id: row.id, u, v, edge, slot, pitch: row.pitch, lines };
}

// How far labels of `row` may reach before the middle between it and the row facing it.
function reachTo(row: RowFrame, all: RowFrame[], a: number): number {
  let reach = Infinity;
  const vSign = row.v.x + row.v.y;
  for (const other of all) {
    if (other === row || other.v.x !== -row.v.x || other.v.y !== -row.v.y) {
      continue;
    }
    const start = row.u.x !== 0 ? other.slot.left : other.slot.top;
    const end = row.u.x !== 0 ? other.slot.right : other.slot.bottom;
    if (a < start - other.pitch || a > end + other.pitch) {
      continue;
    }
    const gap = (other.edge - row.edge) * vSign;
    if (gap > 0) {
      reach = Math.min(reach, gap / 2 - 0.4);
    }
  }
  return reach;
}

// Pushes the outline out on any side where a slot is closer than EDGE_WOOD_MM to the edge.
function growForSlots(outline: Polygon, slots: Rect[]): Polygon {
  const box = boundsOf(outline)!;
  const extra = { left: 0, top: 0, right: 0, bottom: 0 };
  for (const slot of slots) {
    extra.left = Math.max(extra.left, EDGE_WOOD_MM - (slot.left - box.left));
    extra.top = Math.max(extra.top, EDGE_WOOD_MM - (slot.top - box.top));
    extra.right = Math.max(extra.right, EDGE_WOOD_MM - (box.right - slot.right));
    extra.bottom = Math.max(extra.bottom, EDGE_WOOD_MM - (box.bottom - slot.bottom));
  }
  if (Object.values(extra).every((value) => value <= 1e-6)) {
    return outline;
  }
  return outline.map((p) => ({
    x: p.x <= box.left + EDGE_ZONE_MM + 1e-6 ? p.x - Math.max(0, extra.left) : p.x >= box.right - EDGE_ZONE_MM - 1e-6 ? p.x + Math.max(0, extra.right) : p.x,
    y: p.y <= box.top + EDGE_ZONE_MM + 1e-6 ? p.y - Math.max(0, extra.top) : p.y >= box.bottom - EDGE_ZONE_MM - 1e-6 ? p.y + Math.max(0, extra.bottom) : p.y,
  }));
}

// Title and optional subtitle as one block, centred on `center`. The subtitle is smaller and sits under the title.
function titleBlock(lines: string[], font: LabelFont, size: number, center: Point): { path: string; box: Rect } {
  const along = { x: 1, y: 0 };
  const up = { x: 0, y: -1 };
  const scales = lines.map((_, i) => (i === 0 ? 1 : SUBTITLE_SCALE));
  // Baselines relative to the top of the block (the top of the first line's capitals).
  const baselines: number[] = [];
  let y = 0;
  scales.forEach((scale, i) => {
    y += (i === 0 ? 0 : size * LINE_GAP) + size * scale;
    baselines.push(y);
  });
  const top = center.y - y / 2;
  const placed = lines.map((line, i) => {
    const metrics = font.measure(line);
    const capHeight = size * scales[i];
    const width = metrics.width * capHeight;
    const origin = { x: center.x - width / 2, y: top + baselines[i] };
    const box = { left: origin.x, right: origin.x + width, top: origin.y + metrics.top * capHeight, bottom: origin.y + metrics.bottom * capHeight };
    return { line, origin, box, capHeight };
  });
  return {
    path: placed.map((p) => font.pathData(p.line, { origin: p.origin, along, up, capHeight: p.capHeight })).join(""),
    box: boundsOf(placed.flatMap((p) => rectCorners(p.box)))!,
  };
}

// The biggest title that fits near the middle of the plate, clear of everything in `keepClear`.
function placeTitle(lines: string[], font: LabelFont, outline: Polygon, keepClear: Rect[], center: Point): NonNullable<Plate["title"]> | null {
  const bounds = boundsOf(outline)!;
  for (let size = TITLE_MAX_MM; size >= TITLE_MIN_MM - 1e-9; size -= 0.25) {
    for (let step = 0; step * 0.5 <= (bounds.bottom - bounds.top) / 2; step++) {
      const offset = (step % 2 === 0 ? 1 : -1) * Math.ceil(step / 2) * 0.5;
      const at = { x: center.x, y: center.y + offset };
      const block = titleBlock(lines, font, size, at);
      if (rectInsidePolygon(block.box, outline, TITLE_MARGIN_MM) && !keepClear.some((r) => rectsOverlap(block.box, r))) {
        return { ...block, size, center: at, moved: false, problem: false };
      }
    }
  }
  return null;
}

function shapeFor(shape: OpeningShape, box: Rect): CutShape {
  if (shape === "circle") {
    const c = rectCenter(box);
    return { kind: "circle", center: c, radius: Math.min(box.right - box.left, box.bottom - box.top) / 2 };
  }
  return { kind: "rect", rect: box };
}

function cutPolygon(shape: CutShape): Polygon {
  if (shape.kind === "rect") return rectCorners(shape.rect);
  if (shape.kind === "circle") return circlePolygon(shape.center, shape.radius);
  return shape.rings[0];
}

// Counter-clockwise on screen is not needed by SVG, but a fixed winding keeps clipping results stable.
function orient(poly: Polygon): Polygon {
  return polygonArea(poly) < 0 ? [...poly].reverse() : poly;
}

function toRing(poly: Polygon): [number, number][] {
  const ring = poly.map((p): [number, number] => [p.x, p.y]);
  ring.push(ring[0]);
  return ring;
}

function fromRing(ring: [number, number][]): Polygon {
  const points = ring.map(([x, y]) => ({ x, y }));
  if (points.length > 1) {
    const a = points[0];
    const b = points[points.length - 1];
    if (a.x === b.x && a.y === b.y) points.pop();
  }
  return points;
}

function linePath(from: Point, to: Point): string {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  const nx = (-dy / length) * (LINE_WIDTH / 2);
  const ny = (dx / length) * (LINE_WIDTH / 2);
  return polygonPath([
    { x: from.x + nx, y: from.y + ny },
    { x: to.x + nx, y: to.y + ny },
    { x: to.x - nx, y: to.y - ny },
    { x: from.x - nx, y: from.y - ny },
  ]);
}

export function polygonPath(points: Point[]): string {
  return `M${points.map((p) => `${r3(p.x)} ${r3(p.y)}`).join("L")}Z`;
}

function r3(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}
