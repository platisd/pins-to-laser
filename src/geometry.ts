// Plain 2D helpers. All values are millimetres, with y pointing down (as in KiCad and SVG).

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type Polygon = Point[];

export const EPS = 1e-6;

export function rect(left: number, top: number, right: number, bottom: number): Rect {
  return {
    left: Math.min(left, right),
    top: Math.min(top, bottom),
    right: Math.max(left, right),
    bottom: Math.max(top, bottom),
  };
}

export function rectWidth(r: Rect): number {
  return r.right - r.left;
}

export function rectHeight(r: Rect): number {
  return r.bottom - r.top;
}

export function rectCenter(r: Rect): Point {
  return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 };
}

export function growRect(r: Rect, by: number): Rect {
  return { left: r.left - by, top: r.top - by, right: r.right + by, bottom: r.bottom + by };
}

export function rectsOverlap(a: Rect, b: Rect, gap = 0): boolean {
  return a.left < b.right + gap && b.left < a.right + gap && a.top < b.bottom + gap && b.top < a.bottom + gap;
}

export function rectContainsPoint(r: Rect, p: Point): boolean {
  return p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom;
}

export function boundsOf(points: Point[]): Rect | null {
  if (points.length === 0) {
    return null;
  }
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const p of points) {
    box.left = Math.min(box.left, p.x);
    box.top = Math.min(box.top, p.y);
    box.right = Math.max(box.right, p.x);
    box.bottom = Math.max(box.bottom, p.y);
  }
  return box;
}

export function unionRect(a: Rect, b: Rect): Rect {
  return {
    left: Math.min(a.left, b.left),
    top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom),
  };
}

export function rectCorners(r: Rect): Point[] {
  return [
    { x: r.left, y: r.top },
    { x: r.right, y: r.top },
    { x: r.right, y: r.bottom },
    { x: r.left, y: r.bottom },
  ];
}

export function polygonArea(poly: Polygon): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

export function pointInPolygon(p: Point, poly: Polygon): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  let t = lengthSq === 0 ? 0 : ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function segmentsIntersect(a: Point, b: Point, c: Point, d: Point): boolean {
  const cross = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

export function segmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  if (segmentsIntersect(a, b, c, d)) {
    return 0;
  }
  return Math.min(distanceToSegment(a, c, d), distanceToSegment(b, c, d), distanceToSegment(c, a, b), distanceToSegment(d, a, b));
}

export function segmentHitsRect(a: Point, b: Point, r: Rect): boolean {
  if (rectContainsPoint(r, a) || rectContainsPoint(r, b)) {
    return true;
  }
  const corners = rectCorners(r);
  for (let i = 0; i < 4; i++) {
    if (segmentsIntersect(a, b, corners[i], corners[(i + 1) % 4])) {
      return true;
    }
  }
  return false;
}

// True when the rectangle lies inside the polygon and stays at least `margin` away from its edges.
export function rectInsidePolygon(r: Rect, poly: Polygon, margin: number): boolean {
  for (const corner of rectCorners(r)) {
    if (!pointInPolygon(corner, poly)) {
      return false;
    }
  }
  const grown = growRect(r, margin);
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    if (segmentHitsRect(a, b, grown)) {
      return false;
    }
  }
  return true;
}

export function distanceRectToPolygonEdge(r: Rect, poly: Polygon): number {
  const corners = rectCorners(r);
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    for (let k = 0; k < 4; k++) {
      best = Math.min(best, segmentDistance(a, b, corners[k], corners[(k + 1) % 4]));
    }
  }
  return best;
}

// Circle through three points. Returns null for points on one line.
export function circleThrough(a: Point, b: Point, c: Point): { center: Point; radius: number } | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < EPS) {
    return null;
  }
  const aa = a.x * a.x + a.y * a.y;
  const bb = b.x * b.x + b.y * b.y;
  const cc = c.x * c.x + c.y * c.y;
  const center = {
    x: (aa * (b.y - c.y) + bb * (c.y - a.y) + cc * (a.y - b.y)) / d,
    y: (aa * (c.x - b.x) + bb * (a.x - c.x) + cc * (b.x - a.x)) / d,
  };
  return { center, radius: Math.hypot(a.x - center.x, a.y - center.y) };
}

// Points along an arc from start through mid to end, start and end included.
export function arcPoints(start: Point, mid: Point, end: Point, maxStepDeg = 10): Point[] {
  const circle = circleThrough(start, mid, end);
  if (circle === null) {
    return [start, end];
  }
  const { center, radius } = circle;
  const angle = (p: Point) => Math.atan2(p.y - center.y, p.x - center.x);
  const a0 = angle(start);
  let a1 = angle(mid);
  let a2 = angle(end);
  const norm = (value: number) => {
    let v = value;
    while (v < a0) v += 2 * Math.PI;
    while (v >= a0 + 2 * Math.PI) v -= 2 * Math.PI;
    return v;
  };
  a1 = norm(a1);
  a2 = norm(a2);
  let sweep = a2 - a0;
  if (a1 > a2) {
    sweep -= 2 * Math.PI;
  }
  const steps = Math.max(2, Math.ceil(Math.abs(sweep) / ((maxStepDeg * Math.PI) / 180)));
  const points: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = a0 + (sweep * i) / steps;
    points.push({ x: center.x + radius * Math.cos(t), y: center.y + radius * Math.sin(t) });
  }
  points[0] = start;
  points[points.length - 1] = end;
  return points;
}

export function circlePolygon(center: Point, radius: number, steps = 48): Polygon {
  const points: Polygon = [];
  for (let i = 0; i < steps; i++) {
    const t = (2 * Math.PI * i) / steps;
    points.push({ x: center.x + radius * Math.cos(t), y: center.y + radius * Math.sin(t) });
  }
  return points;
}

export function samePoint(a: Point, b: Point, tolerance = 0.01): boolean {
  return Math.abs(a.x - b.x) <= tolerance && Math.abs(a.y - b.y) <= tolerance;
}

// Joins loose line pieces into closed loops. Pieces that do not close are dropped.
export function chainLoops(pieces: Point[][], tolerance = 0.02): Polygon[] {
  const left = pieces.filter((piece) => piece.length >= 2).map((piece) => [...piece]);
  const loops: Polygon[] = [];
  while (left.length > 0) {
    const chain = left.shift()!;
    let grew = true;
    while (grew && !samePoint(chain[0], chain[chain.length - 1], tolerance)) {
      grew = false;
      const tail = chain[chain.length - 1];
      for (let i = 0; i < left.length; i++) {
        const piece = left[i];
        if (samePoint(piece[0], tail, tolerance)) {
          chain.push(...piece.slice(1));
        } else if (samePoint(piece[piece.length - 1], tail, tolerance)) {
          chain.push(...[...piece].reverse().slice(1));
        } else {
          continue;
        }
        left.splice(i, 1);
        grew = true;
        break;
      }
    }
    if (chain.length >= 4 && samePoint(chain[0], chain[chain.length - 1], tolerance)) {
      chain.pop();
      loops.push(chain);
    }
  }
  return loops;
}

// Rotation and mirroring used to turn a board on the page. Turns are in 90 degree steps, clockwise on screen.
export interface Turn {
  quarterTurns: number;
  mirror: boolean;
}

export function turnPoint(p: Point, turn: Turn): Point {
  let x = turn.mirror ? -p.x : p.x;
  let y = p.y;
  const q = ((turn.quarterTurns % 4) + 4) % 4;
  for (let i = 0; i < q; i++) {
    const nx = -y;
    y = x;
    x = nx;
  }
  return { x: x === 0 ? 0 : x, y: y === 0 ? 0 : y };
}

export function unturnPoint(p: Point, turn: Turn): Point {
  let { x, y } = p;
  const q = ((turn.quarterTurns % 4) + 4) % 4;
  for (let i = 0; i < q; i++) {
    const nx = y;
    y = -x;
    x = nx;
  }
  return { x: turn.mirror ? -x : x, y };
}

export function turnRect(r: Rect, turn: Turn): Rect {
  return boundsOf(rectCorners(r).map((p) => turnPoint(p, turn)))!;
}

export function round(value: number, digits = 3): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
