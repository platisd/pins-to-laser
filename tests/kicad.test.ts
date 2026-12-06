import { describe, expect, it } from "vitest";
import { allPins } from "../src/board";
import { BoardError, boardFromKicad } from "../src/kicad";
import { loadBuiltin, loadFiles, readPublic } from "./boards";

describe("reading KiCad files", () => {
  it("finds the outline, pin rows and openings of the Uno", () => {
    const board = loadBuiltin("uno-r3");
    const xs = board.outline.map((p) => p.x);
    const ys = board.outline.map((p) => p.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(68.58, 1);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(53.34, 1);
    const sizes = board.rows.map((row) => row.lines.map((line) => line.length).join("x")).sort();
    expect(sizes).toEqual(["10", "2x2", "3x3", "3x3", "6", "8", "8"].sort());
    const names = allPins(board).map((pin) => pin.name);
    expect(names).toEqual(expect.arrayContaining(["D0/RX", "D13", "A5", "VIN", "IOREF", "AREF"]));
    expect(board.openings.map((o) => o.id)).toEqual(expect.arrayContaining(["usb-b", "power-jack", "reset"]));
    expect(board.openings.map((o) => o.id)).not.toContain("part-J8");
    const tall = board.openings.filter((o) => o.id === "part-U4" || o.id === "part-Y2");
    expect(tall.map((o) => o.title).sort()).toEqual(["Chip ATMEGA328P-PU (U4)", "Crystal LFXTAL003240BULK (Y2)"]);
    expect(tall.every((o) => !o.defaultOn)).toBe(true);
  });

  it("finds the double row of the Mega", () => {
    const board = loadBuiltin("mega-2560");
    const double = board.rows.find((row) => row.lines.length === 2 && row.lines[0].length === 18);
    expect(double).toBeDefined();
    expect(double!.defaultKind).toBe("sockets");
    expect(allPins(board).map((pin) => pin.name)).toEqual(expect.arrayContaining(["D22", "D53", "A15", "D21/SCL"]));
  });

  it("reads a footprint with pin names from its symbol", () => {
    const board = loadBuiltin("esp32-devkitc");
    expect(board.rows).toHaveLength(2);
    expect(board.rows.every((row) => row.lines[0].length === 19 && row.defaultKind === "pins")).toBe(true);
    const names = allPins(board).map((pin) => pin.name);
    expect(names).toEqual(expect.arrayContaining(["3V3", "EN", "GPIO36", "GPIO23", "5V", "GND"]));
  });

  it("uses pad numbers when a footprint comes without a symbol", () => {
    const board = boardFromKicad([{ name: "ESP32-DevKitC.kicad_mod", text: readPublic("boards/espressif/ESP32-DevKitC.kicad_mod") }]);
    expect(allPins(board).map((pin) => pin.name)).toEqual(expect.arrayContaining(["1", "19", "38"]));
  });

  it("loads other boards with no code changes", () => {
    const nano = loadFiles("tests/files/arduino-nano.kicad_pcb");
    expect(nano.rows.filter((row) => row.lines[0].length === 15)).toHaveLength(2);
    expect(allPins(nano).map((pin) => pin.name)).toEqual(expect.arrayContaining(["D13/SCK", "A7", "D1/TX"]));
    const s3 = loadFiles("tests/files/ESP32-S3-DevKitC.kicad_mod", "tests/files/ESP32-S3-DevKitC.kicad_sym");
    expect(s3.rows.map((row) => row.lines[0].length)).toEqual([22, 22]);
    expect(allPins(s3).map((pin) => pin.name)).toEqual(expect.arrayContaining(["GPIO48", "GPIO0", "3V3"]));
  });

  it("explains what is missing", () => {
    const fail = (name: string, text: string) => () => boardFromKicad([{ name, text }]);
    expect(fail("x.kicad_pcb", "hello")).toThrow(BoardError);
    expect(fail("x.kicad_pcb", "(kicad_pcb (version 20240108) (gr_line (start 0 0) (end 1 1)")).toThrow(/ends too early/);
    expect(fail("x.kicad_pcb", "(kicad_pcb (version 20240108))")).toThrow(/no outline/);
    expect(fail("x.kicad_sym", "(kicad_symbol_lib (version 20231120))")).toThrow(/footprint/);
    const noRows = `(kicad_pcb (version 20240108) (gr_rect (start 0 0) (end 50 30) (layer "Edge.Cuts")))`;
    expect(fail("x.kicad_pcb", noRows)).toThrow(/No pin rows found/);
    expect(fail("old.kicad_pcb", "(kicad_pcb (version 20171130))")).toThrow(/KiCad 5/);
  });
});
