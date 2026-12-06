// Picks one text size for all labels on a plate and places each label next to its pin.
// Step 1 keeps every label in line with its pin. Step 2 moves labels of neighbouring pins apart
// and joins each one to its pin with a thin line, when that allows bigger text.

import type { TextMetrics } from "./font";
import {
  type Point,
  type Polygon,
  type Rect,
  growRect,
  rectInsidePolygon,
  rectsOverlap,
  segmentDistance,
  segmentHitsRect,
} from "./geometry";

export const MIN_TEXT_MM = 1.5;
export const MAX_TEXT_MM = 4.0;
export const DEFAULT_TEXT_MM = 1.8;
const SIZE_STEP = 0.05;
const COARSE_STEP = 0.25;
const GAP_TO_SLOT = 0.6;
const GAP_BETWEEN_LABELS = 0.3;
const COLUMN_GAP = 1.2;
const EDGE_MARGIN = 0.8;
const OBSTACLE_MARGIN = 0.5;
export const LINE_WIDTH = 0.3;
export const DOT_RADIUS = 0.4;
const DOT_OFFSET = 0.75;
const LINE_CLEARANCE = 0.35;
// A label moved by less than this still reads as being in line with its pin, so it needs no line.
const NUDGE_MM = 0.4;
const SHIFT_STEP = 0.25;
const MIN_LINE_RUN = 1.4;
// A run of labels may move this many pin pitches away from its pins.
const MAX_RUN_SHIFT = 3;

// A row of labels. Coordinates use two directions: `u` runs along the pins and `v` points from the slot
// towards where the labels go. Both are unit vectors along the x or y axis.
export interface LabelRow {
  id: string;
  u: Point;
  v: Point;
  // Position of the slot edge on the label side, measured along v.
  edge: number;
  // How far labels may reach along v, measured from the edge (the middle of the plate).
  reach: (a: number) => number;
  // Pins of one line (column 0) or two lines of a double row (column 0 = the line nearer the labels).
  columns: LabelPin[][];
  double: boolean;
}

export interface LabelPin {
  key: string;
  text: string;
  metrics: TextMetrics;
  // Pin position along u, and its position along v (for the dot).
  a: number;
}

export interface Placement {
  key: string;
  text: string;
  rowId: string;
  box: Rect;
  origin: Point;
  along: Point;
  up: Point;
  line: { from: Point; to: Point } | null;
  problem: "middle" | "edge" | "opening" | "label" | null;
  // For a label that is too long: how many of its first characters would fit.
  fitsCharacters: number | null;
}

export interface LayoutInput {
  rows: LabelRow[];
  outline: Polygon;
  obstacles: Rect[];
  manualSize: number | null;
  measure: (text: string) => TextMetrics;
}

export interface LayoutResult {
  size: number;
  usedLines: boolean;
  placements: Placement[];
}

interface Spot {
  pin: LabelPin;
  row: LabelRow;
  // Label position along u (the pin position, unless moved) and distance from the slot edge along v.
  a: number;
  b: number;
  line: boolean;
}

export function layoutLabels(input: LayoutInput): LayoutResult {
  const obstacles = input.obstacles.map((r) => growRect(r, OBSTACLE_MARGIN));
  const pins = input.rows.flatMap((row) => row.columns.flat());
  if (pins.length === 0) {
    return { size: input.manualSize ?? DEFAULT_TEXT_MM, usedLines: false, placements: [] };
  }
  const ctx: Context = { outline: input.outline, obstacles, measure: input.measure };

  if (input.manualSize !== null) {
    const size = input.manualSize;
    const plain = evaluate(ctx, inPlaceSpots(input.rows, size), size);
    const moved = evaluate(ctx, movedSpots(ctx, input.rows, size), size);
    return finish(ctx, moved.ok && moved.failures < plain.failures ? moved : plain, size);
  }

  const sizes: number[] = [];
  for (let s = MAX_TEXT_MM; s >= MIN_TEXT_MM - 1e-9; s -= SIZE_STEP) {
    sizes.push(Math.round(s * 100) / 100);
  }

  // Step 1: every label next to its own pin. Take the biggest size with the fewest labels that do not fit.
  // A name that is too long at every size counts against every size alike, so it does not make the
  // other labels small; and when many labels are blocked, the text stays small instead of growing.
  // When most labels cannot fit at any size, the plate is crowded: keep the text at the smallest size.
  const counts = sizes.map((size) => failing(ctx, inPlaceSpots(input.rows, size), size).size);
  const fewest = Math.min(...counts);
  const crowded = fewest > pins.length / 2;
  const inPlaceSize = crowded ? MIN_TEXT_MM : sizes[counts.indexOf(fewest)];
  let best = evaluate(ctx, inPlaceSpots(input.rows, inPlaceSize), inPlaceSize);

  // Step 2: move labels into free space along their row, with a line to the pin, if that gives bigger text
  // or fewer labels that do not fit. Sizes are tried in big steps first, then the best one is refined.
  const better = (result: Evaluation): boolean => {
    const moved = result.spots.some((spot) => spot.line || spot.a !== spot.pin.a);
    if (!result.ok || !moved || result.failures > best.failures) {
      return false;
    }
    // On a crowded plate, bigger text alone is no gain: only fitting more labels is.
    return result.failures < best.failures || (!crowded && result.size > best.size + 1e-9);
  };
  const tryStep2 = (size: number): Evaluation => evaluate(ctx, movedSpots(ctx, input.rows, size), size);
  let found: Evaluation | null = null;
  for (let size = MAX_TEXT_MM; size >= inPlaceSize - 1e-9; size -= COARSE_STEP) {
    const result = tryStep2(round2(size));
    if (better(result)) {
      found = result;
      break;
    }
  }
  if (found !== null) {
    for (let size = found.size + SIZE_STEP; size < found.size + COARSE_STEP - 1e-9 && size <= MAX_TEXT_MM + 1e-9; size += SIZE_STEP) {
      const result = tryStep2(round2(size));
      if (!better(result) || result.failures > found.failures) {
        break;
      }
      found = result;
    }
    best = found;
  }
  // Last try for labels that still do not fit: shift a run of neighbouring labels together.
  const rescued = shiftRuns(ctx, best.spots.map((spot) => ({ ...spot })), best.size);
  const after = evaluate(ctx, rescued, best.size);
  if (after.ok && after.failures < best.failures) {
    best = after;
  }
  return finish(ctx, best, best.size);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

interface Context {
  outline: Polygon;
  obstacles: Rect[];
  measure: (text: string) => TextMetrics;
}

interface Evaluation {
  spots: Spot[];
  size: number;
  failures: number;
  ok: boolean;
}

function evaluate(ctx: Context, spots: Spot[], size: number): Evaluation {
  return { spots, size, failures: failing(ctx, spots, size).size, ok: linesClear(ctx, spots, size) };
}

function inPlaceSpots(rows: LabelRow[], size: number): Spot[] {
  const spots: Spot[] = [];
  for (const row of rows) {
    let b = GAP_TO_SLOT;
    for (const column of row.columns) {
      for (const pin of column) {
        spots.push({ pin, row, a: pin.a, b, line: false });
      }
      const widest = Math.max(0, ...column.map((pin) => pin.metrics.width * size));
      b += widest + COLUMN_GAP;
    }
  }
  return spots;
}

function lineRun(shift: number): number {
  return GAP_TO_SLOT + DOT_OFFSET + Math.max(MIN_LINE_RUN, Math.abs(shift) * 0.6);
}

// Step 2. In single rows: labels that are too close together are spread apart, and labels that hit something
// are moved along the row to the nearest free place. Moved labels sit further from the slot and get a line.
function movedSpots(ctx: Context, rows: LabelRow[], size: number): Spot[] {
  const spots: Spot[] = [];
  const singles: { row: LabelRow; spots: Spot[] }[] = [];
  for (const row of rows) {
    if (row.double) {
      spots.push(...inPlaceSpots([row], size));
      continue;
    }
    const pins = [...row.columns[0]].sort((p, q) => p.a - q.a);
    const step = labelStep(pins, size);
    const positions = spread(
      pins.map((pin) => pin.a),
      step,
    );
    const rowSpots: Spot[] = [];
    for (const group of groupsOf(pins.map((pin) => pin.a), positions, step)) {
      const shifts = group.map((i) => positions[i] - pins[i].a);
      const needsLines = group.length > 1 && shifts.some((shift) => Math.abs(shift) > NUDGE_MM);
      const run = lineRun(Math.max(...shifts.map(Math.abs)));
      for (const i of group) {
        rowSpots.push({ pin: pins[i], row, a: positions[i], b: needsLines ? run : GAP_TO_SLOT, line: needsLines });
      }
    }
    spots.push(...rowSpots);
    singles.push({ row, spots: rowSpots });
  }

  // Labels that still hit something: look for a free place nearby, between their neighbours.
  for (const { row, spots: rowSpots } of singles) {
    const step = labelStep(rowSpots.map((spot) => spot.pin), size);
    for (let i = 0; i < rowSpots.length; i++) {
      const spot = rowSpots[i];
      const others = () => spots.filter((other) => other !== spot).map((other) => placeSpot(other, size).box);
      if (spotFits(ctx, spot, size, others())) {
        continue;
      }
      const low = i > 0 ? rowSpots[i - 1].a + step : -Infinity;
      const high = i < rowSpots.length - 1 ? rowSpots[i + 1].a - step : Infinity;
      const boxes = others();
      const maxShift = 4 * Math.max(row.columns[0].length > 1 ? Math.abs(row.columns[0][1].a - row.columns[0][0].a) : 2.54, 2.54);
      for (let k = 1; k * 0.1 <= maxShift; k++) {
        const found = [1, -1]
          .map((sign) => spot.pin.a + sign * k * 0.1)
          .filter((a) => a >= low - 1e-9 && a <= high + 1e-9)
          .map((a): Spot => {
            const nudge = Math.abs(a - spot.pin.a) <= NUDGE_MM + 1e-9;
            return { ...spot, a, b: nudge ? GAP_TO_SLOT : lineRun(a - spot.pin.a), line: !nudge };
          })
          .find((trial) => spotFits(ctx, trial, size, boxes) && (!trial.line || lineFits(ctx, trial, size, boxes)));
        if (found !== undefined) {
          Object.assign(spot, found);
          break;
        }
      }
    }
  }
  return spots;
}

// Moves a label that does not fit along its row, pushing its neighbours along when they are in the way.
// All moved labels get a line to their pin. Labels keep their order, so lines never cross.
function shiftRuns(ctx: Context, spots: Spot[], size: number): Spot[] {
  const bad = failing(ctx, spots, size);
  for (const start of spots) {
    if (start.row.double || !bad.has(start.pin.key)) {
      continue;
    }
    const rowSpots = spots.filter((spot) => spot.row === start.row).sort((p, q) => p.a - q.a);
    const index = rowSpots.indexOf(start);
    const step = labelStep(rowSpots.map((spot) => spot.pin), size);
    const pitch = rowSpots.length > 1 ? Math.abs(rowSpots[1].pin.a - rowSpots[0].pin.a) : 2.54;
    let done = false;
    for (let k = 1; !done && k * SHIFT_STEP <= MAX_RUN_SHIFT * Math.max(pitch, 2.54); k++) {
      for (const dir of [-1, 1]) {
        const positions = rowSpots.map((spot) => spot.a);
        positions[index] += dir * k * SHIFT_STEP;
        for (let m = index + dir; m >= 0 && m < rowSpots.length; m += dir) {
          const need = dir > 0 ? Math.max(positions[m], positions[m - 1] + step) : Math.min(positions[m], positions[m + 1] - step);
          if (need === positions[m]) break;
          positions[m] = need;
        }
        const block = rowSpots.map((_, i) => i).filter((i) => positions[i] !== rowSpots[i].a);
        const trials = block.map((i): Spot => {
          const spot = rowSpots[i];
          const line = Math.abs(positions[i] - spot.pin.a) > NUDGE_MM;
          return { ...spot, a: positions[i], b: line ? lineRun(positions[i] - spot.pin.a) : GAP_TO_SLOT, line };
        });
        const blockSpots = new Set(block.map((i) => rowSpots[i]));
        const rest = spots.filter((spot) => !blockSpots.has(spot));
        const restBoxes = rest.map((spot) => placeSpot(spot, size).box);
        const trialBoxes = trials.map((spot) => placeSpot(spot, size).box);
        const fits = trials.every(
          (trial, t) =>
            spotFits(ctx, trial, size, [...restBoxes, ...trialBoxes.filter((_, u) => u !== t)]) &&
            (!trial.line || lineFits(ctx, trial, size, [...restBoxes, ...trialBoxes.filter((_, u) => u !== t)])),
        );
        if (fits && linesClear(ctx, [...rest, ...trials], size)) {
          block.forEach((i, t) => Object.assign(rowSpots[i], trials[t]));
          done = true;
          break;
        }
      }
    }
  }
  return spots;
}

function labelStep(pins: LabelPin[], size: number): number {
  const height = Math.max(size, ...pins.map((pin) => (pin.metrics.bottom - pin.metrics.top) * size));
  return height + GAP_BETWEEN_LABELS;
}

function spotFits(ctx: Context, spot: Spot, size: number, others: Rect[]): boolean {
  if (staticProblem(ctx, spot, size) !== null) {
    return false;
  }
  const { box } = placeSpot(spot, size);
  return !others.some((other) => rectsOverlap(box, other, GAP_BETWEEN_LABELS - 1e-6));
}

function lineFits(ctx: Context, spot: Spot, size: number, others: Rect[]): boolean {
  const line = linePoints(spot, placeSpot(spot, size).box);
  return lineClear(ctx, line) && !others.some((other) => segmentHitsRect(line.from, line.to, growRect(other, LINE_CLEARANCE)));
}

// Moves sorted values apart so that neighbours are at least `step` apart, keeping each group centred on
// the average of its wanted positions.
export function spread(wanted: number[], step: number): number[] {
  let groups = wanted.map((value, index) => ({ start: index, end: index, center: value }));
  let changed = true;
  while (changed) {
    changed = false;
    const merged: typeof groups = [];
    for (const group of groups) {
      const last = merged[merged.length - 1];
      if (last !== undefined) {
        const lastTop = last.center + ((last.end - last.start) * step) / 2;
        const bottom = group.center - ((group.end - group.start) * step) / 2;
        if (bottom - lastTop < step - 1e-9) {
          const start = last.start;
          const end = group.end;
          let sum = 0;
          for (let i = start; i <= end; i++) {
            sum += wanted[i] - (i - start) * step;
          }
          const first = sum / (end - start + 1);
          merged[merged.length - 1] = { start, end, center: first + ((end - start) * step) / 2 };
          changed = true;
          continue;
        }
      }
      merged.push(group);
    }
    groups = merged;
  }
  const result: number[] = [];
  for (const group of groups) {
    const first = group.center - ((group.end - group.start) * step) / 2;
    for (let i = group.start; i <= group.end; i++) {
      result.push(first + (i - group.start) * step);
    }
  }
  return result;
}

function groupsOf(wanted: number[], placed: number[], step: number): number[][] {
  const groups: number[][] = [];
  for (let i = 0; i < placed.length; i++) {
    const last = groups[groups.length - 1];
    const touching = last !== undefined && placed[i] - placed[i - 1] < step + 1e-6 && (moved(i) || moved(i - 1));
    if (touching) {
      last.push(i);
    } else {
      groups.push([i]);
    }
  }
  return groups;

  function moved(i: number): boolean {
    return Math.abs(placed[i] - wanted[i]) > 0.01;
  }
}

// ----- placing one label -----

function textDirections(row: LabelRow): { along: Point; up: Point } {
  // Rows that run up and down get normal text. Rows that run across get text that reads upwards.
  if (row.u.x === 0) {
    return { along: { x: 1, y: 0 }, up: { x: 0, y: -1 } };
  }
  return { along: { x: 0, y: -1 }, up: { x: -1, y: 0 } };
}

export function placeSpot(spot: Spot, size: number): { box: Rect; origin: Point; along: Point; up: Point } {
  const { row, pin } = spot;
  const { along, up } = textDirections(row);
  const width = pin.metrics.width * size;
  const vSign = row.v.x + row.v.y;
  const nearV = row.edge + vSign * spot.b;
  const farV = row.edge + vSign * (spot.b + width);
  // Text starts at the slot when it reads in the same direction as v, otherwise it ends there.
  const readsWithV = along.x * row.v.x + along.y * row.v.y > 0;
  const startV = readsWithV ? nearV : farV;
  // "Up" always points to smaller x or y, so the baseline sits half a cap height past the label position.
  const baselineU = spot.a + size / 2;
  const origin = row.v.x !== 0 ? { x: startV, y: baselineU } : { x: baselineU, y: startV };
  // Corners of the text box, from the font metrics.
  const pts = [
    [0, pin.metrics.top],
    [pin.metrics.width, pin.metrics.top],
    [0, pin.metrics.bottom],
    [pin.metrics.width, pin.metrics.bottom],
  ].map(([gx, gy]) => ({
    x: origin.x + size * (gx * along.x - gy * up.x),
    y: origin.y + size * (gx * along.y - gy * up.y),
  }));
  const box = {
    left: Math.min(...pts.map((p) => p.x)),
    top: Math.min(...pts.map((p) => p.y)),
    right: Math.max(...pts.map((p) => p.x)),
    bottom: Math.max(...pts.map((p) => p.y)),
  };
  return { box, origin, along, up };
}

function linePoints(spot: Spot, box: Rect): { from: Point; to: Point } {
  const { row } = spot;
  const vSign = row.v.x + row.v.y;
  const dotV = row.edge + vSign * DOT_OFFSET;
  const endV = row.edge + vSign * (spot.b - 0.35);
  const centerU = row.u.x !== 0 ? (box.left + box.right) / 2 : (box.top + box.bottom) / 2;
  const toPoint = (v: number, u: number): Point => (row.v.x !== 0 ? { x: v, y: u } : { x: u, y: v });
  return { from: toPoint(dotV, spot.pin.a), to: toPoint(endV, centerU) };
}

// ----- checks -----

type StaticProblem = "middle" | "edge" | "opening";

function staticProblem(ctx: Context, spot: Spot, size: number): StaticProblem | null {
  const { box } = placeSpot(spot, size);
  const reach = spot.row.reach(spot.a);
  const used = spot.b + spot.pin.metrics.width * size;
  if (used > reach + 1e-6) {
    return "middle";
  }
  if (!rectInsidePolygon(box, ctx.outline, EDGE_MARGIN)) {
    return "edge";
  }
  if (ctx.obstacles.some((r) => rectsOverlap(box, r))) {
    return "opening";
  }
  return null;
}

// Keys of labels that hit something or another label.
function failing(ctx: Context, spots: Spot[], size: number): Set<string> {
  const boxes = spots.map((spot) => placeSpot(spot, size).box);
  const bad = new Set<string>();
  for (let i = 0; i < spots.length; i++) {
    if (staticProblem(ctx, spots[i], size) !== null) {
      bad.add(spots[i].pin.key);
    }
    for (let j = i + 1; j < spots.length; j++) {
      if (rectsOverlap(boxes[i], boxes[j], GAP_BETWEEN_LABELS - 1e-6)) {
        bad.add(spots[i].pin.key);
        bad.add(spots[j].pin.key);
      }
    }
  }
  return bad;
}

function lineClear(ctx: Context, line: { from: Point; to: Point }): boolean {
  const lineBox = {
    left: Math.min(line.from.x, line.to.x),
    top: Math.min(line.from.y, line.to.y),
    right: Math.max(line.from.x, line.to.x),
    bottom: Math.max(line.from.y, line.to.y),
  };
  return rectInsidePolygon(lineBox, ctx.outline, EDGE_MARGIN) && !ctx.obstacles.some((r) => segmentHitsRect(line.from, line.to, r));
}

// Lines do not cross each other, labels or openings.
function linesClear(ctx: Context, spots: Spot[], size: number): boolean {
  const boxes = spots.map((spot) => placeSpot(spot, size).box);
  const lines = spots.map((spot, i) => (spot.line ? linePoints(spot, boxes[i]) : null));
  for (let i = 0; i < spots.length; i++) {
    const line = lines[i];
    if (line === null) {
      continue;
    }
    if (!lineClear(ctx, line)) {
      return false;
    }
    for (let j = 0; j < spots.length; j++) {
      if (j === i) {
        continue;
      }
      if (segmentHitsRect(line.from, line.to, growRect(boxes[j], LINE_CLEARANCE))) {
        return false;
      }
      const other = lines[j];
      if (other !== null && j > i && segmentDistance(line.from, line.to, other.from, other.to) < LINE_WIDTH + LINE_CLEARANCE) {
        return false;
      }
    }
  }
  return true;
}

function finish(ctx: Context, evaluation: Evaluation, size: number): LayoutResult {
  const { spots } = evaluation;
  const usedLines = spots.some((spot) => spot.line);
  const placed = spots.map((spot) => ({ spot, ...placeSpot(spot, size) }));
  const placements: Placement[] = placed.map(({ spot, box, origin, along, up }, i) => {
    let problem: Placement["problem"] = staticProblem(ctx, spot, size);
    let fitsCharacters: number | null = null;
    if (problem !== null) {
      fitsCharacters = 0;
      for (let count = spot.pin.text.length - 1; count > 0; count--) {
        const shorter = spot.pin.text.slice(0, count);
        const trial = { ...spot, pin: { ...spot.pin, text: shorter, metrics: ctx.measure(shorter) } };
        if (staticProblem(ctx, trial, size) === null) {
          fitsCharacters = count;
          break;
        }
      }
    } else if (placed.some((other, j) => j !== i && rectsOverlap(box, other.box, GAP_BETWEEN_LABELS - 1e-6))) {
      problem = "label";
    }
    return {
      key: spot.pin.key,
      text: spot.pin.text,
      rowId: spot.row.id,
      box,
      origin,
      along,
      up,
      line: spot.line ? linePoints(spot, box) : null,
      problem,
      fitsCharacters,
    };
  });
  return { size, usedLines, placements };
}
