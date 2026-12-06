// Turns label text into filled outlines (SVG path data), so the laser software does not need the font.

import { type Font, type PathCommand, parse } from "opentype.js";
import type { Point } from "./geometry";

export const FONT_FILE = "fonts/BarlowSemiCondensed-Bold.ttf";

// Size of a text at a cap height (height of capital letters) of 1 mm. Values are relative to the start of the baseline,
// with y pointing down.
export interface TextMetrics {
  width: number;
  top: number;
  bottom: number;
  commands: PathCommand[];
}

export interface TextPlacement {
  origin: Point;
  // Reading direction and "up" direction of the text, as unit vectors.
  along: Point;
  up: Point;
  capHeight: number;
}

export class LabelFont {
  private readonly emPerCap: number;
  private readonly cache = new Map<string, TextMetrics>();

  constructor(private readonly font: Font) {
    const capHeight = font.tables.os2?.sCapHeight ?? font.unitsPerEm * 0.7;
    this.emPerCap = font.unitsPerEm / capHeight;
  }

  measure(text: string): TextMetrics {
    const cached = this.cache.get(text);
    if (cached !== undefined) {
      return cached;
    }
    const path = this.font.getPath(text, 0, 0, this.emPerCap);
    const box = path.getBoundingBox();
    const empty = path.commands.length === 0;
    const metrics: TextMetrics = {
      width: this.font.getAdvanceWidth(text, this.emPerCap),
      top: empty ? -1 : Math.min(box.y1, -1),
      bottom: empty ? 0 : Math.max(box.y2, 0),
      commands: path.commands,
    };
    this.cache.set(text, metrics);
    return metrics;
  }

  pathData(text: string, place: TextPlacement): string {
    const { origin, along, up, capHeight } = place;
    const map = (x: number, y: number) => {
      const px = origin.x + capHeight * (x * along.x - y * up.x);
      const py = origin.y + capHeight * (x * along.y - y * up.y);
      return `${fmt(px)} ${fmt(py)}`;
    };
    let data = "";
    for (const c of this.measure(text).commands) {
      if (c.type === "M" || c.type === "L") {
        data += `${c.type}${map(c.x!, c.y!)}`;
      } else if (c.type === "Q") {
        data += `Q${map(c.x1!, c.y1!)} ${map(c.x!, c.y!)}`;
      } else if (c.type === "C") {
        data += `C${map(c.x1!, c.y1!)} ${map(c.x2!, c.y2!)} ${map(c.x!, c.y!)}`;
      } else {
        data += "Z";
      }
    }
    return data;
  }
}

export function fontFromBytes(bytes: ArrayBuffer): LabelFont {
  return new LabelFont(parse(bytes));
}

export function fmt(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}
