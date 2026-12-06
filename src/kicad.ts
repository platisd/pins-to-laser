// Reads KiCad 6+ files (.kicad_pcb, .kicad_mod, .kicad_sym) into the simple board description.

import type { Board, Opening, Pin, PinRow } from "./board";
import {
  type Point,
  type Polygon,
  type Rect,
  arcPoints,
  boundsOf,
  chainLoops,
  circlePolygon,
  growRect,
  pointInPolygon,
  polygonArea,
  rect,
  rectCorners,
} from "./geometry";
import { cleanName, isGenericPinName } from "./names";
import { type SList, SExprError, atom, child, children, listName, num, parseSExpr, propertyValue } from "./sexpr";

export class BoardError extends Error {}

export interface KicadFile {
  name: string;
  text: string;
}

const MIN_PITCH = 1.2;
const MAX_PITCH = 3.1;
// Pads this close count as one line. Some footprints put their end pads 0.1 mm off the line.
const SAME_LINE = 0.15;
const SAME_PITCH = 0.06;

interface RawPad {
  number: string;
  net: string;
  drill: number;
  pinName: string;
  local: Point;
  at: Point;
}

interface Shape {
  layer: string;
  points: Point[];
  closed: boolean;
  circle: { center: Point; radius: number } | null;
}

interface RawFootprint {
  ref: string;
  lib: string;
  value: string;
  pads: RawPad[];
  shapes: Shape[];
}

// ----- entry point -----

export function boardFromKicad(files: KicadFile[]): Board {
  const parsed = files.map((file) => ({ file, root: parseFile(file) }));
  const pcb = parsed.find((p) => listName(p.root) === "kicad_pcb");
  const footprint = parsed.find((p) => listName(p.root) === "footprint" || listName(p.root) === "module");
  const symbols = parsed.filter((p) => listName(p.root) === "kicad_symbol_lib");
  if (pcb !== undefined) {
    return boardFromPcb(pcb.root, baseName(pcb.file.name));
  }
  if (footprint !== undefined) {
    return boardFromFootprint(footprint.root, symbols.map((p) => p.root), baseName(footprint.file.name));
  }
  if (symbols.length > 0) {
    throw new BoardError(
      "A symbol file (.kicad_sym) only has pin names, not pin positions. Add the footprint (.kicad_mod) or the board (.kicad_pcb) too.",
    );
  }
  throw new BoardError("This is not a KiCad board (.kicad_pcb) or footprint (.kicad_mod) file.");
}

function parseFile(file: KicadFile): SList {
  try {
    return parseSExpr(file.text);
  } catch (error) {
    const reason = error instanceof SExprError ? error.message : String(error);
    throw new BoardError(`Could not read ${file.name}: ${reason}`);
  }
}

function baseName(fileName: string): string {
  return fileName.replace(/^.*[\\/]/, "").replace(/\.kicad_(pcb|mod|sym)$/i, "");
}

// ----- board files -----

function boardFromPcb(root: SList, name: string): Board {
  const version = num(child(root, "version"), 1);
  if (version > 0 && version < 20211014) {
    throw new BoardError("This board was saved with KiCad 5 or older. Open it in KiCad 6 or newer and save it again.");
  }
  const footprints = children(root, "footprint").map(readPlacedFootprint);
  const boardShapes = [...readShapes(root, "gr_"), ...footprints.flatMap((fp) => fp.shapes.filter((s) => s.layer === "Edge.Cuts"))];
  const edges = boardShapes.filter((s) => s.layer === "Edge.Cuts");
  if (edges.length === 0) {
    throw new BoardError("The board has no outline. Draw the board edge on the Edge.Cuts layer in KiCad.");
  }
  const { outline, holes } = outlineFrom(edges);
  if (outline === null) {
    throw new BoardError("The board outline on the Edge.Cuts layer is not closed. Check it in KiCad (Inspect > Board Setup).");
  }
  const rows: PinRow[] = [];
  const openings: Opening[] = [];
  holes.forEach((hole, index) => openings.push({ ...hole, id: `hole-${index + 1}` }));
  for (const fp of footprints) {
    const fpRows = canHoldPinRows(fp) ? findRows(fp, fp.ref) : [];
    rows.push(...fpRows);
    if (fpRows.length > 0) {
      continue;
    }
    const kind = openingKind(fp);
    if (kind !== null) {
      const box = partBox(fp);
      if (box !== null) {
        const shape = kind === "Mounting hole" ? "circle" : "rect";
        // A lid needs no mounting holes, and they take room from labels: they start switched off.
        // Tall parts often do not need an opening (the plate can rest on them): they start switched off too.
        const tall = TALL_PARTS.has(kind);
        const defaultOn = kind !== "Mounting hole" && !tall;
        // Tall parts are named by their value ("Chip ATMEGA328P-PU (U4)"), so they are easy to find on the board.
        const value = fp.value.trim();
        const title = tall && value !== "" && value !== fp.ref ? `${kind} ${value} (${fp.ref})` : `${kind} ${fp.ref}`;
        openings.push({ id: `part-${fp.ref}`, title, shape, box, defaultOn });
      }
    }
  }
  return finishBoard(name, outline, rows, openings);
}

function readPlacedFootprint(list: SList): RawFootprint {
  const at = child(list, "at");
  const origin = { x: num(at, 1), y: num(at, 2) };
  const angle = (num(at, 3) * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const place = (p: Point): Point => ({
    x: origin.x + p.x * cos + p.y * sin,
    y: origin.y - p.x * sin + p.y * cos,
  });
  return readFootprint(list, place);
}

function readFootprint(list: SList, place: (p: Point) => Point): RawFootprint {
  const pads: RawPad[] = [];
  for (const pad of children(list, "pad")) {
    if (atom(pad, 2) !== "thru_hole") {
      continue;
    }
    const at = child(pad, "at");
    const local = { x: num(at, 1), y: num(at, 2) };
    const net = child(pad, "net");
    pads.push({
      number: atom(pad, 1) ?? "",
      drill: num(child(pad, "drill"), 1),
      net: atom(net, net !== null && net.length > 2 ? 2 : 1) ?? "",
      pinName: atom(child(pad, "pinfunction"), 1) ?? "",
      local,
      at: place(local),
    });
  }
  const shapes = readShapes(list, "fp_").map((shape) => ({
    ...shape,
    points: shape.points.map(place),
    circle: shape.circle === null ? null : { center: place(shape.circle.center), radius: shape.circle.radius },
  }));
  return {
    ref: propertyValue(list, "Reference") ?? "",
    lib: atom(list, 1) ?? "",
    value: propertyValue(list, "Value") ?? "",
    pads,
    shapes,
  };
}

function readShapes(list: SList, prefix: string): Shape[] {
  const shapes: Shape[] = [];
  const point = (item: SList | null): Point => ({ x: num(item, 1), y: num(item, 2) });
  for (const item of list) {
    const name = listName(item);
    if (name === null || !name.startsWith(prefix) || !Array.isArray(item)) {
      continue;
    }
    const kind = name.slice(prefix.length);
    const layer = atom(child(item, "layer"), 1) ?? "";
    const start = point(child(item, "start"));
    const end = point(child(item, "end"));
    if (kind === "line") {
      shapes.push({ layer, points: [start, end], closed: false, circle: null });
    } else if (kind === "arc") {
      const mid = child(item, "mid");
      if (mid !== null) {
        shapes.push({ layer, points: arcPoints(start, point(mid), end), closed: false, circle: null });
      }
    } else if (kind === "rect") {
      const corners = rectCorners(rect(start.x, start.y, end.x, end.y));
      shapes.push({ layer, points: [...corners, corners[0]], closed: true, circle: null });
    } else if (kind === "circle") {
      const center = point(child(item, "center"));
      const radius = Math.hypot(end.x - center.x, end.y - center.y);
      const points = circlePolygon(center, radius);
      shapes.push({ layer, points: [...points, points[0]], closed: true, circle: { center, radius } });
    } else if (kind === "poly") {
      const points = children(child(item, "pts") ?? [], "xy").map(point);
      if (points.length >= 3) {
        shapes.push({ layer, points: [...points, points[0]], closed: true, circle: null });
      }
    }
  }
  return shapes;
}

interface Hole {
  title: string;
  shape: "rect" | "circle";
  box: Rect;
  defaultOn: boolean;
}

function outlineFrom(shapes: Shape[]): { outline: Polygon | null; holes: Hole[] } {
  const loops = chainLoops(shapes.map((s) => s.points));
  if (loops.length === 0) {
    return { outline: null, holes: [] };
  }
  loops.sort((a, b) => Math.abs(polygonArea(b)) - Math.abs(polygonArea(a)));
  const outline = loops[0];
  const holes: Hole[] = [];
  for (const shape of shapes) {
    if (shape.circle !== null && pointInPolygon(shape.circle.center, outline)) {
      const { center, radius } = shape.circle;
      holes.push({
        title: `Hole ⌀${(radius * 2).toFixed(1)} mm`,
        shape: "circle",
        box: rect(center.x - radius, center.y - radius, center.x + radius, center.y + radius),
        defaultOn: false,
      });
    }
  }
  for (const loop of loops.slice(1)) {
    const isCircle = shapes.some((s) => s.circle !== null && s.points.length - 1 === loop.length);
    if (!isCircle && pointInPolygon(loop[0], outline)) {
      holes.push({ title: "Cut-out", shape: "rect", box: boundsOf(loop)!, defaultOn: true });
    }
  }
  return { outline, holes };
}

function prefixOf(ref: string): string {
  return (ref.match(/^[A-Za-z_]+/)?.[0] ?? "").toUpperCase();
}

const NO_ROW_PREFIXES = new Set(["R", "C", "L", "D", "Q", "Y", "F", "FB", "SW", "S", "BT", "TP", "LED", "RV", "K", "FID", "MH", "RN"]);
const NO_ROW_LIBS = /Package_DIP|DIP-\d|_DIP|Package_SIP|TO-\d|Crystal|Relay|Potentiometer|Button|Switch|Buzzer|Transformer|Inductor|Capacitor|Resistor|Diode|LED|Fuse|Battery|USB|Barrel|Oscillator/i;

function canHoldPinRows(fp: RawFootprint): boolean {
  return !NO_ROW_PREFIXES.has(prefixOf(fp.ref)) && !NO_ROW_LIBS.test(fp.lib);
}

// Bulky parts the plate may rest on: DIP chips, HC49 crystals, electrolytic capacitors.
const TALL_PARTS = new Set(["Chip", "Crystal", "Capacitor"]);

function openingKind(fp: RawFootprint): string | null {
  const prefix = prefixOf(fp.ref);
  const text = `${fp.lib} ${fp.value}`.toLowerCase();
  if (/jumper|fiducial|testpoint/.test(text)) return null;
  if (/mountinghole|mounting_hole/.test(text)) return "Mounting hole";
  if (/package_dip/.test(text)) return "Chip";
  if (/hc49/.test(text)) return "Crystal";
  if (/cp_radial|cp_elec/.test(text)) return "Capacitor";
  if (/usb/.test(text)) return "USB";
  if (/barrel|dc.?jack|power.?jack|powersupply/.test(text)) return "Power jack";
  if (/antenna/.test(text) || prefix === "AE" || prefix === "ANT") return "Antenna";
  if (["SW", "S", "BTN", "KEY"].includes(prefix) || /button|switch|sw_push|tact/.test(text)) return "Button";
  if (prefix === "LED" || /(^|[^a-z])led/.test(text)) return "LED";
  if (["J", "P", "CN", "X", "CON", "JP"].includes(prefix)) return "Connector";
  return null;
}

function partBox(fp: RawFootprint): Rect | null {
  for (const layers of [["F.CrtYd", "B.CrtYd"], ["F.Fab", "B.Fab"], ["F.SilkS", "B.SilkS", "F.Silkscreen", "B.Silkscreen"]]) {
    const points = fp.shapes.filter((s) => layers.includes(s.layer)).flatMap((s) => s.points);
    const box = boundsOf(points);
    if (box !== null) {
      return box;
    }
  }
  const pads = boundsOf(fp.pads.map((p) => p.at));
  return pads === null ? null : growRect(pads, 1);
}

// ----- footprint files -----

function boardFromFootprint(root: SList, symbolLibs: SList[], fileName: string): Board {
  const fp = readFootprint(root, (p) => p);
  const name = fp.lib || fileName;
  const edges = fp.shapes.filter((s) => s.layer === "Edge.Cuts");
  let outline: Polygon | null = null;
  let holes: Hole[] = [];
  if (edges.length > 0) {
    ({ outline, holes } = outlineFrom(edges));
  }
  if (outline === null) {
    outline = outerDrawing(fp.shapes);
  }
  if (outline === null) {
    throw new BoardError("The footprint has no outline. It needs a board edge, a courtyard or an outer drawing.");
  }
  if (symbolLibs.length > 0) {
    const names = pinNamesFromSymbols(symbolLibs, name, fp.pads.map((p) => p.number));
    for (const pad of fp.pads) {
      pad.pinName = names.get(pad.number) ?? pad.pinName;
    }
  }
  const rows = findRows(fp, "");
  const openings = holes.map((hole, index) => ({ ...hole, id: `hole-${index + 1}` }));
  return finishBoard(name, outline, rows, openings);
}

function outerDrawing(shapes: Shape[]): Polygon | null {
  const layers = ["F.SilkS", "F.Silkscreen", "F.Fab", "F.CrtYd", "B.SilkS", "B.Silkscreen", "B.Fab", "B.CrtYd"];
  const drawn = shapes.filter((s) => layers.includes(s.layer));
  const loops = chainLoops(drawn.map((s) => s.points));
  if (loops.length > 0) {
    loops.sort((a, b) => Math.abs(polygonArea(b)) - Math.abs(polygonArea(a)));
    return loops[0];
  }
  const box = boundsOf(drawn.flatMap((s) => s.points));
  return box === null ? null : rectCorners(box);
}

// Looks through every symbol in every symbol file for the one that belongs to this footprint.
function pinNamesFromSymbols(libs: SList[], footprintName: string, padNumbers: string[]): Map<string, string> {
  const wanted = new Set(padNumbers);
  let best: Map<string, string> = new Map();
  let bestScore = -1;
  for (const symbol of libs.flatMap((lib) => children(lib, "symbol"))) {
    const names = new Map<string, string>();
    collectPins(symbol, names);
    const footprint = propertyValue(symbol, "Footprint") ?? "";
    const matches = [...names.keys()].filter((n) => wanted.has(n)).length;
    const nameMatch = footprint === footprintName || footprint.endsWith(`:${footprintName}`);
    const score = matches + (nameMatch ? 10000 : 0);
    if (score > bestScore) {
      best = names;
      bestScore = score;
    }
  }
  return best;
}

function collectPins(list: SList, names: Map<string, string>): void {
  for (const item of list) {
    if (!Array.isArray(item)) {
      continue;
    }
    if (item[0] === "pin") {
      const number = atom(child(item, "number"), 1);
      const name = atom(child(item, "name"), 1);
      if (number !== null && name !== null && !names.has(number)) {
        names.set(number, name);
      }
    } else if (item[0] === "symbol") {
      collectPins(item, names);
    }
  }
}

// ----- pin rows -----

interface Run {
  pads: RawPad[];
  pitch: number;
  axis: "x" | "y";
  lineValue: number;
}

function findRows(fp: RawFootprint, ref: string): PinRow[] {
  const runs = withoutShadowRows(findRuns(fp.pads));
  const used = new Set<Run>();
  const rows: PinRow[] = [];
  const keys = new Set<string>();
  const makePin = (pad: RawPad): Pin => {
    let key = `${ref || "P"}:${pad.number}`;
    for (let i = 2; keys.has(key); i++) {
      key = `${ref || "P"}:${pad.number}#${i}`;
    }
    keys.add(key);
    return { key, number: pad.number, name: pinName(pad), x: pad.at.x, y: pad.at.y };
  };
  for (const run of runs) {
    if (used.has(run)) {
      continue;
    }
    used.add(run);
    const partner = runs.find((other) => !used.has(other) && isPartner(run, other));
    const lines = [run.pads.map(makePin)];
    if (partner !== undefined) {
      used.add(partner);
      lines.push(partner.pads.map(makePin));
    }
    const count = lines.reduce((sum, line) => sum + line.length, 0);
    const pins = lines.flat();
    const box = growRect(boundsOf(pins)!, run.pitch / 2);
    rows.push({
      id: `${ref || "row"}-${rows.length + 1}`,
      title: "",
      lines,
      pitch: run.pitch,
      defaultKind: lines.length === 2 && run.pads.length <= 3 ? "opening" : "pins",
      outline: box,
    });
    rows[rows.length - 1].title = `${ref ? `${ref} ` : ""}${lines.length === 2 ? `2×${run.pads.length}` : `${count}`} pins`;
  }
  return rows;
}

function pinName(pad: RawPad): string {
  const net = cleanName(pad.net);
  if (net !== "") {
    return net;
  }
  const pin = cleanName(pad.pinName);
  return pin !== "" && !isGenericPinName(pin) ? pin : pad.number;
}

// Castellated boards often have a second line of small holes right next to the real pins, on the same nets.
// Keep only the line with the bigger holes.
function withoutShadowRows(runs: Run[]): Run[] {
  const drillOf = (run: Run) => Math.max(...run.pads.map((pad) => pad.drill));
  return runs.filter((run) => {
    return !runs.some((other) => {
      if (other === run || other.axis !== run.axis || other.pads.length !== run.pads.length) return false;
      const close = Math.abs(other.lineValue - run.lineValue) < run.pitch * 0.75;
      const sameNets = run.pads.every((pad, i) => pad.net !== "" && pad.net === other.pads[i].net);
      return close && sameNets && (drillOf(other) > drillOf(run) || (drillOf(other) === drillOf(run) && runs.indexOf(other) < runs.indexOf(run)));
    });
  });
}

function isPartner(a: Run, b: Run): boolean {
  if (a.axis !== b.axis || a.pads.length !== b.pads.length || Math.abs(a.pitch - b.pitch) > SAME_PITCH) {
    return false;
  }
  const along = (pad: RawPad) => (a.axis === "x" ? pad.local.y : pad.local.x);
  return Math.abs(Math.abs(a.lineValue - b.lineValue) - a.pitch) < 0.1 && Math.abs(along(a.pads[0]) - along(b.pads[0])) < 0.1;
}

function findRuns(pads: RawPad[]): Run[] {
  const byAxis = (["x", "y"] as const).map((axis) => runsAlong(pads, axis));
  const score = (runs: Run[]) => runs.reduce((sum, run) => sum + run.pads.length ** 2, 0);
  return score(byAxis[0]) >= score(byAxis[1]) ? byAxis[0] : byAxis[1];
}

// Lines of pads that share the same local `axis` value (e.g. same x: a vertical line).
function runsAlong(pads: RawPad[], axis: "x" | "y"): Run[] {
  const lineOf = (pad: RawPad) => (axis === "x" ? pad.local.x : pad.local.y);
  const alongOf = (pad: RawPad) => (axis === "x" ? pad.local.y : pad.local.x);
  const sorted = [...pads].sort((a, b) => lineOf(a) - lineOf(b));
  const groups: RawPad[][] = [];
  for (const pad of sorted) {
    const last = groups[groups.length - 1];
    if (last !== undefined && Math.abs(lineOf(last[0]) - lineOf(pad)) <= SAME_LINE) {
      last.push(pad);
    } else {
      groups.push([pad]);
    }
  }
  const runs: Run[] = [];
  for (const group of groups) {
    group.sort((a, b) => alongOf(a) - alongOf(b));
    let current: RawPad[] = [group[0]];
    let pitch = 0;
    const finish = () => {
      if (current.length >= 2) {
        runs.push({ pads: current, pitch, axis, lineValue: lineOf(current[0]) });
      }
    };
    for (let i = 1; i < group.length; i++) {
      const gap = alongOf(group[i]) - alongOf(group[i - 1]);
      const fits = gap >= MIN_PITCH && gap <= MAX_PITCH;
      if (fits && (current.length === 1 || Math.abs(gap - pitch) <= SAME_PITCH)) {
        if (current.length === 1) {
          pitch = gap;
        }
        current.push(group[i]);
      } else {
        finish();
        current = [group[i]];
        pitch = 0;
      }
    }
    finish();
  }
  return runs;
}

// ----- final checks -----

function finishBoard(name: string, outline: Polygon, rows: PinRow[], openings: Opening[]): Board {
  if (rows.length === 0) {
    throw new BoardError(
      "No pin rows found. The tool looks for through-hole pads in a straight line with equal spacing (normally 2.54 mm).",
    );
  }
  return { name, outline, rows, openings };
}
