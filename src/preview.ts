// The live preview: the plate as it will be cut and engraved, plus handles to select and edit openings.

import { fmt } from "./font";
import type { Rect } from "./geometry";
import type { Plate } from "./plate";
import { cutShapeSvg, escapeXml, ringPath } from "./svg";

const VIEW_MARGIN_MM = 3;
const CORNER_MM = 0.9;

export type Corner = "nw" | "ne" | "sw" | "se";

export function previewViewBox(plate: Plate): string {
  const b = plate.bounds;
  return `${fmt(b.left - VIEW_MARGIN_MM)} ${fmt(b.top - VIEW_MARGIN_MM)} ${fmt(b.right - b.left + 2 * VIEW_MARGIN_MM)} ${fmt(b.bottom - b.top + 2 * VIEW_MARGIN_MM)}`;
}

// Centre lines of the board that the title is snapped to while it is dragged.
export interface SnapGuides {
  x: number | null;
  y: number | null;
}

export function previewContent(plate: Plate, selectedOpening: string | null, hidden: Set<string>, guides: SnapGuides | null = null): string {
  const parts: string[] = [];
  parts.push(`<path class="plate" fill-rule="evenodd" d="${plate.outline.map((poly) => poly.map(ringPath).join("")).join("")}"/>`);
  parts.push(`<path class="board-outline" d="${ringPath(plate.boardOutline)}"/>`);
  for (const row of plate.rows) {
    for (const pin of row.pins) {
      const cls = hidden.has(pin.key) ? "pin hidden-label" : "pin";
      parts.push(`<circle class="${cls}" cx="${fmt(pin.x)}" cy="${fmt(pin.y)}" r="0.32"><title>${escapeXml(pin.name)}</title></circle>`);
    }
  }
  parts.push(`<g class="cut">${plate.innerCuts.map(cutShapeSvg).join("")}${plate.outline.map((poly) => `<path d="${poly.map(ringPath).join("")}"/>`).join("")}</g>`);
  const engrave = [
    ...plate.labels.map((label) => `<path d="${label.path}"/>`),
    ...plate.lines.map((d) => `<path d="${d}"/>`),
    ...(plate.title === null ? [] : [`<path d="${plate.title.path}"/>`]),
  ];
  parts.push(`<g class="engrave">${engrave.join("")}</g>`);
  for (const label of plate.labels.filter((l) => l.problem !== null)) {
    parts.push(rectSvg(label.box, `class="problem"`));
  }
  for (const opening of plate.openings) {
    const classes = ["opening-handle", opening.on ? "" : "off", opening.id === selectedOpening ? "selected" : ""].filter(Boolean).join(" ");
    const attrs = `class="${classes}" data-opening="${escapeXml(opening.id)}"`;
    const title = `<title>${escapeXml(opening.title)}${opening.on ? "" : " (off)"}</title>`;
    if (opening.shape === "circle") {
      const b = opening.box;
      parts.push(
        `<circle ${attrs} cx="${fmt((b.left + b.right) / 2)}" cy="${fmt((b.top + b.bottom) / 2)}" r="${fmt((b.right - b.left) / 2)}">${title}</circle>`,
      );
    } else {
      parts.push(`<rect ${attrs} x="${fmt(opening.box.left)}" y="${fmt(opening.box.top)}" width="${fmt(opening.box.right - opening.box.left)}" height="${fmt(opening.box.bottom - opening.box.top)}">${title}</rect>`);
    }
    if (opening.id === selectedOpening) {
      const b = opening.box;
      const corners: [Corner, number, number][] = [
        ["nw", b.left, b.top],
        ["ne", b.right, b.top],
        ["sw", b.left, b.bottom],
        ["se", b.right, b.bottom],
      ];
      for (const [name, x, y] of corners) {
        parts.push(
          `<rect class="corner ${name}" data-corner="${name}" x="${fmt(x - CORNER_MM / 2)}" y="${fmt(y - CORNER_MM / 2)}" width="${CORNER_MM}" height="${CORNER_MM}"/>`,
        );
      }
    }
  }
  if (guides !== null) {
    const b = plate.bounds;
    if (guides.x !== null) {
      parts.push(`<line class="snap-guide" x1="${fmt(guides.x)}" y1="${fmt(b.top)}" x2="${fmt(guides.x)}" y2="${fmt(b.bottom)}"/>`);
    }
    if (guides.y !== null) {
      parts.push(`<line class="snap-guide" x1="${fmt(b.left)}" y1="${fmt(guides.y)}" x2="${fmt(b.right)}" y2="${fmt(guides.y)}"/>`);
    }
  }
  // The title goes on top, so it can be dragged even when it lies over an opening.
  if (plate.title !== null) {
    if (plate.title.problem) {
      parts.push(rectSvg(plate.title.box, `class="problem"`));
    }
    parts.push(rectSvg(plate.title.box, `class="title-handle" data-title="title"`).replace("/>", "><title>Drag to move the title</title></rect>"));
  }
  return parts.join("");
}

function rectSvg(r: Rect, attrs: string): string {
  return `<rect ${attrs} x="${fmt(r.left)}" y="${fmt(r.top)}" width="${fmt(r.right - r.left)}" height="${fmt(r.bottom - r.top)}"/>`;
}
