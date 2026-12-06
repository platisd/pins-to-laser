// Writes the plate as an SVG file in millimetres, with three layers in the order they should run:
// engrave, cut the inner shapes, cut the outline. Each layer has its own colour, because laser software
// often sorts layers by colour. Once the outline is cut the plate can move, so everything else comes first.

import { fmt } from "./font";
import type { Point, Polygon } from "./geometry";
import type { CutShape, Plate } from "./plate";

export const CUT_COLOR = "#ff0000";
export const INNER_CUT_COLOR = "#0000ff";
export const ENGRAVE_COLOR = "#000000";
export const CUT_LINE_MM = 0.1;
const PAGE_MARGIN_MM = 1;

export function ringPath(ring: Polygon): string {
  return `M${ring.map((p: Point) => `${fmt(p.x)} ${fmt(p.y)}`).join("L")}Z`;
}

export function cutShapeSvg(shape: CutShape): string {
  if (shape.kind === "rect") {
    const r = shape.rect;
    return `<rect x="${fmt(r.left)}" y="${fmt(r.top)}" width="${fmt(r.right - r.left)}" height="${fmt(r.bottom - r.top)}"/>`;
  }
  if (shape.kind === "circle") {
    return `<circle cx="${fmt(shape.center.x)}" cy="${fmt(shape.center.y)}" r="${fmt(shape.radius)}"/>`;
  }
  return `<path d="${shape.rings.map(ringPath).join("")}"/>`;
}

export interface SvgParts {
  width: number;
  height: number;
  innerCut: string;
  outlineCut: string;
  engrave: string;
}

// Moves every "x y" pair of an SVG path. All paths written by this tool use absolute commands.
export function shiftPath(d: string, dx: number, dy: number): string {
  return d.replace(/(-?\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)/g, (_, x: string, y: string) => `${fmt(Number(x) + dx)} ${fmt(Number(y) + dy)}`);
}

function shiftShape(shape: CutShape, dx: number, dy: number): CutShape {
  if (shape.kind === "rect") {
    const r = shape.rect;
    return { kind: "rect", rect: { left: r.left + dx, top: r.top + dy, right: r.right + dx, bottom: r.bottom + dy } };
  }
  if (shape.kind === "circle") {
    return { ...shape, center: { x: shape.center.x + dx, y: shape.center.y + dy } };
  }
  return { kind: "polygon", rings: shape.rings.map((ring) => ring.map((p) => ({ x: p.x + dx, y: p.y + dy }))) };
}

// The file starts at 0,0 with a small margin, because some laser software does not like a shifted viewBox.
export function svgParts(plate: Plate): SvgParts {
  const b = plate.bounds;
  const dx = PAGE_MARGIN_MM - b.left;
  const dy = PAGE_MARGIN_MM - b.top;
  const width = b.right - b.left + 2 * PAGE_MARGIN_MM;
  const height = b.bottom - b.top + 2 * PAGE_MARGIN_MM;
  const move = (ring: Polygon) => ring.map((p) => ({ x: p.x + dx, y: p.y + dy }));
  const innerCut = plate.innerCuts.map((shape) => cutShapeSvg(shiftShape(shape, dx, dy))).join("\n    ");
  const outlineCut = plate.outline.map((poly) => `<path d="${poly.map((ring) => ringPath(move(ring))).join("")}"/>`).join("\n    ");
  const engrave = [
    ...plate.labels.map((label) => label.path),
    ...plate.lines,
    ...(plate.title === null ? [] : [plate.title.path]),
  ]
    .map((d) => `<path d="${shiftPath(d, dx, dy)}"/>`)
    .join("\n    ");
  return { width, height, innerCut, outlineCut, engrave };
}

export function plateSvg(plate: Plate, name: string): string {
  const parts = svgParts(plate);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="${fmt(parts.width)}mm" height="${fmt(parts.height)}mm" viewBox="0 0 ${fmt(parts.width)} ${fmt(parts.height)}">
  <title>${escapeXml(name)} pinout plate</title>
  <g id="engrave" inkscape:label="1 Engrave" inkscape:groupmode="layer" fill="${ENGRAVE_COLOR}" stroke="none">
    ${parts.engrave}
  </g>
  <g id="cut-inner" inkscape:label="2 Cut inner" inkscape:groupmode="layer" fill="none" stroke="${INNER_CUT_COLOR}" stroke-width="${CUT_LINE_MM}">
    ${parts.innerCut}
  </g>
  <g id="cut-outline" inkscape:label="3 Cut outline" inkscape:groupmode="layer" fill="none" stroke="${CUT_COLOR}" stroke-width="${CUT_LINE_MM}">
    ${parts.outlineCut}
  </g>
</svg>
`;
}

export function escapeXml(text: string): string {
  return text.replace(/[<>&"']/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[ch]!);
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

