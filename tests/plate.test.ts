import { describe, expect, it } from "vitest";
import { type BuiltinBoard, BUILTIN_BOARDS, builtinSetup, findBuiltin } from "../src/builtinBoards";
import { pointInPolygon, rectCenter, rectInsidePolygon } from "../src/geometry";
import { MAX_TEXT_MM, MIN_TEXT_MM } from "../src/layout";
import { EDGE_WOOD_MM, buildPlate } from "../src/plate";
import { defaultSetup } from "../src/setup";
import { CUT_COLOR, ENGRAVE_COLOR, INNER_CUT_COLOR, plateSvg } from "../src/svg";
import { loadBuiltin, loadFiles, loadFont } from "./boards";

function svgSize(svg: string): { width: number; height: number; viewWidth: number; viewHeight: number } {
  const width = Number(svg.match(/width="([\d.]+)mm"/)![1]);
  const height = Number(svg.match(/height="([\d.]+)mm"/)![1]);
  const [, , viewWidth, viewHeight] = svg.match(/viewBox="([^"]+)"/)![1].split(" ").map(Number);
  return { width, height, viewWidth, viewHeight };
}

function groups(svg: string): { innerCut: string; outlineCut: string; engrave: string } {
  return {
    innerCut: svg.match(/<g id="cut-inner"[^>]*>([\s\S]*?)<\/g>/)![1],
    outlineCut: svg.match(/<g id="cut-outline"[^>]*>([\s\S]*?)<\/g>/)![1],
    engrave: svg.match(/<g id="engrave"[^>]*>([\s\S]*?)<\/g>/)![1],
  };
}

describe("SVG file", () => {
  const cases: [string, () => ReturnType<typeof loadBuiltin>, ReturnType<typeof defaultSetup>][] = [
    ...BUILTIN_BOARDS.map((def: BuiltinBoard): [string, () => ReturnType<typeof loadBuiltin>, ReturnType<typeof defaultSetup>] => [def.title, () => loadBuiltin(def.id), builtinSetup(def)]),
    ["Arduino Nano file", () => loadFiles("tests/files/arduino-nano.kicad_pcb"), defaultSetup("file")],
    ["ESP32-S3 footprint", () => loadFiles("tests/files/ESP32-S3-DevKitC.kicad_mod", "tests/files/ESP32-S3-DevKitC.kicad_sym"), defaultSetup("file")],
  ];

  for (const [name, load, setup] of cases) {
    it(`has the real size and all layers: ${name}`, () => {
      const board = load();
      const plate = buildPlate(board, setup, loadFont());
      const svg = plateSvg(plate, board.name);
      const size = svgSize(svg);
      // 1 user unit = 1 mm, starting at 0,0.
      expect(svg).toMatch(/viewBox="0 0 /);
      expect(size.width).toBeCloseTo(size.viewWidth, 3);
      expect(size.height).toBeCloseTo(size.viewHeight, 3);
      const xs = board.outline.map((p) => p.x);
      const ys = board.outline.map((p) => p.y);
      const boardSides = [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)].sort((a, b) => a - b);
      const plateSides = [plate.bounds.right - plate.bounds.left, plate.bounds.bottom - plate.bounds.top].sort((a, b) => a - b);
      // Same as the board, or a little bigger where slots needed more wood at the edge or plugs stick out.
      expect(plateSides[0]).toBeGreaterThanOrEqual(boardSides[0] - 0.01);
      expect(plateSides[0]).toBeLessThan(boardSides[0] + 2 * EDGE_WOOD_MM);

      const { innerCut, outlineCut, engrave } = groups(svg);
      expect(svg).toContain(`stroke="${CUT_COLOR}"`);
      expect(svg).toContain(`stroke="${INNER_CUT_COLOR}"`);
      expect(svg).toContain(`fill="${ENGRAVE_COLOR}"`);
      expect(svg.match(/<g /g)).toHaveLength(3);
      // Engrave, then the inner cuts, then the outline: once the outline is cut the plate can move.
      expect(svg.indexOf('id="engrave"')).toBeLessThan(svg.indexOf('id="cut-inner"'));
      expect(svg.indexOf('id="cut-inner"')).toBeLessThan(svg.indexOf('id="cut-outline"'));
      expect(innerCut).toMatch(/<(rect|path|circle) /);
      expect(innerCut.match(/<(rect|path|circle) /g)).toHaveLength(plate.innerCuts.length);
      expect(outlineCut).toMatch(/<path d="M/);
      expect(outlineCut.match(/<path /g)).toHaveLength(plate.outline.length);
      expect(engrave).toMatch(/<path d="M/);
      expect(engrave).not.toMatch(/<text/);
      expect(plate.labels.length).toBeGreaterThan(10);
      // Everything lies inside the page.
      const numbers = [...svg.matchAll(/\s(?:d|x|y|cx|cy)="([^"]+)"/g)].flatMap((m) => (m[1].match(/-?\d+(\.\d+)?/g) ?? []).map(Number));
      expect(Math.min(...numbers)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...numbers)).toBeLessThanOrEqual(Math.max(size.width, size.height));
    });
  }

  it("keeps enough wood between slots and the plate edge", () => {
    const board = loadBuiltin("uno-r3");
    const plate = buildPlate(board, builtinSetup(findBuiltin("uno-r3")!), loadFont());
    expect(plate.warnings.filter((w) => w.rowId !== undefined)).toEqual([]);
    const off = buildPlate(board, { ...builtinSetup(findBuiltin("uno-r3")!), grow_plate: false }, loadFont());
    expect(off.warnings.some((w) => w.message.includes("wood"))).toBe(true);
  });

  it("cuts plugs that stick out as notches in the outline", () => {
    const board = loadBuiltin("uno-r3");
    const plate = buildPlate(board, builtinSetup(findBuiltin("uno-r3")!), loadFont());
    const usb = plate.openings.find((o) => o.id === "usb-b")!;
    expect(rectInsidePolygon(usb.box, plate.outline[0][0], 0)).toBe(false);
    // The middle of the plug is just inside the board edge: there must be no wood there.
    const middle = rectCenter(usb.box);
    expect(pointInPolygon(middle, plate.boardOutline)).toBe(true);
    expect(pointInPolygon(middle, plate.outline[0][0])).toBe(false);
  });
});

describe("labels", () => {
  const board = loadBuiltin("uno-r3");
  const base = () => builtinSetup(findBuiltin("uno-r3")!);

  it("uses custom names and leaves hidden labels out", () => {
    const setup = base();
    setup.labels["J4:6"] = "LED";
    setup.hidden.push("J4:1");
    const plate = buildPlate(board, setup, loadFont());
    expect(plate.labels.map((l) => l.text)).toContain("LED");
    expect(plate.labels.map((l) => l.text)).not.toContain("D13");
    expect(plate.labels.find((l) => l.key === "J4:1")).toBeUndefined();
    // The slot stays the same.
    expect(plate.rows.find((r) => r.id === "J4-1")!.slot).toEqual(buildPlate(board, base(), loadFont()).rows.find((r) => r.id === "J4-1")!.slot);
  });

  it("makes labels bigger when only a few are shown, all at one size", () => {
    const all = buildPlate(board, base(), loadFont());
    const setup = base();
    const keep = ["J4:6", "J5:3", "J6:1", "J7:5"];
    setup.hidden = board.rows.flatMap((r) => r.lines.flat().map((p) => p.key)).filter((k) => !keep.includes(k));
    const few = buildPlate(board, setup, loadFont());
    expect(few.labels).toHaveLength(4);
    expect(few.textSize).toBeGreaterThan(all.textSize);
    expect(few.textSize).toBeLessThanOrEqual(MAX_TEXT_MM);
    expect(all.textSize).toBeGreaterThanOrEqual(MIN_TEXT_MM);
  });

  it("uses lines when neighbouring pins would keep the text small", () => {
    const setup = base();
    // Two neighbours shown in a row with free space around them.
    const keep = ["J5:4", "J5:5"];
    setup.hidden = board.rows.flatMap((r) => r.lines.flat().map((p) => p.key)).filter((k) => !keep.includes(k));
    const plate = buildPlate(board, setup, loadFont());
    expect(plate.usedLines).toBe(true);
    expect(plate.lines.length).toBe(4);
    expect(plate.textSize).toBeGreaterThan(2.6);
    expect(plate.warnings).toEqual([]);
  });

  it("warns about labels that are too long", () => {
    const setup = base();
    setup.labels["J4:6"] = "A VERY LONG NAME FOR THIS PIN";
    const plate = buildPlate(board, setup, loadFont());
    const warning = plate.warnings.find((w) => w.key === "J4:6");
    expect(warning?.message).toMatch(/too long/);
    expect(plate.textSize).toBeGreaterThanOrEqual(1.9);
  });

  it("keeps the text small when most labels cannot fit at any size", () => {
    const setup = base();
    // An opening over the whole middle of the board leaves no room for any label.
    setup.added_openings.push({ id: "big", shape: "rect", box: { left: 118, top: 82, right: 178, bottom: 128 } });
    const plate = buildPlate(board, setup, loadFont());
    expect(plate.textSize).toBe(MIN_TEXT_MM);
    expect(plate.warnings.length).toBeGreaterThan(15);
  });

  it("uses a size set by hand and warns when it is too small", () => {
    const setup = { ...base(), text_size_mm: 1.2 };
    const plate = buildPlate(board, setup, loadFont());
    expect(plate.textSize).toBe(1.2);
    expect(plate.warnings.some((w) => w.message.includes("may not engrave clearly"))).toBe(true);
  });

  it("places a title in the free space", () => {
    const plate = buildPlate(board, { ...base(), title: "Weather station" }, loadFont());
    expect(plate.title).not.toBeNull();
    expect(plate.warnings).toEqual([]);
  });

  it("places a smaller subtitle under the title", () => {
    const titleOnly = buildPlate(board, { ...base(), title: "Weather station" }, loadFont());
    const both = buildPlate(board, { ...base(), title: "Weather station", subtitle: "garden shed, 2026" }, loadFont());
    expect(both.title).not.toBeNull();
    expect(both.title!.box.bottom - both.title!.box.top).toBeGreaterThan(titleOnly.title!.box.bottom - titleOnly.title!.box.top);
    expect(both.warnings).toEqual([]);
  });

  it("lets the user move the title, and flags it on an opening", () => {
    const auto = buildPlate(board, { ...base(), title: "Weather station" }, loadFont());
    // Middle of the board, in the KiCad file's coordinates: free space.
    const free = buildPlate(board, { ...base(), title: "Weather station", title_position: { x: 148.5, y: 106 } }, loadFont());
    expect(free.title!.moved).toBe(true);
    expect(free.title!.problem).toBe(false);
    expect(free.title!.size).toBe(auto.title!.size);
    expect(free.warnings).toEqual([]);
    // On the USB plug.
    const onUsb = buildPlate(board, { ...base(), title: "Weather station", title_position: { x: 115.7, y: 93.5 } }, loadFont());
    expect(onUsb.title!.problem).toBe(true);
    expect(onUsb.warnings.some((w) => w.message.includes("title overlaps"))).toBe(true);
    // The place is kept on the board when the board is turned.
    const turned = buildPlate(board, { ...base(), title: "Weather station", title_position: { x: 115.7, y: 93.5 }, quarter_turns: 0 }, loadFont());
    expect(turned.title!.problem).toBe(true);
  });

  it("turns and mirrors the board", () => {
    const turned = buildPlate(board, { ...base(), quarter_turns: 0 }, loadFont());
    const width = turned.bounds.right - turned.bounds.left;
    expect(width).toBeGreaterThan(turned.bounds.bottom - turned.bounds.top);
    const mirrored = buildPlate(board, { ...base(), mirror: true }, loadFont());
    expect(mirrored.labels.length).toBe(turned.labels.length);
  });
});
