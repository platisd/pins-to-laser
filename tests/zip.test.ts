import { readFileSync } from "node:fs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { allPins } from "../src/board";
import { BoardError, boardFromKicad } from "../src/kicad";
import { kicadFilesFromZip } from "../src/zipFiles";

async function zipOf(files: Record<string, string>): Promise<Uint8Array> {
  const zip = new JSZip();
  for (const [name, text] of Object.entries(files)) zip.file(name, text);
  return zip.generateAsync({ type: "uint8array" });
}

const nano = readFileSync("tests/files/arduino-nano.kicad_pcb", "utf8");
const s3Footprint = readFileSync("tests/files/ESP32-S3-DevKitC.kicad_mod", "utf8");
const s3Symbol = readFileSync("tests/files/ESP32-S3-DevKitC.kicad_sym", "utf8");

describe("zip files", () => {
  it("takes the board design out of a KiCad project zip", async () => {
    const bytes = await zipOf({
      "project/nano.kicad_pcb": nano,
      "project/nano.kicad_sch": "(kicad_sch)",
      "project/nano.kicad_pro": "{}",
      "project/other-eagle-import.kicad_sym": "(kicad_symbol_lib)",
      "project/nano-backups/old.kicad_pcb": "(kicad_pcb)",
      "__MACOSX/project/._nano.kicad_pcb": "junk",
    });
    const files = await kicadFilesFromZip("nano.zip", bytes);
    expect(files.map((f) => f.name)).toEqual(["nano.kicad_pcb"]);
    expect(allPins(boardFromKicad(files)).map((p) => p.name)).toContain("D13/SCK");
  });

  it("takes a footprint and its symbol", async () => {
    const files = await kicadFilesFromZip("s3.zip", await zipOf({ "lib/a.kicad_mod": s3Footprint, "lib/b.kicad_sym": s3Symbol }));
    expect(allPins(boardFromKicad(files)).map((p) => p.name)).toContain("GPIO48");
  });

  it("explains a zip it cannot use", async () => {
    await expect(kicadFilesFromZip("x.zip", new TextEncoder().encode("not a zip"))).rejects.toThrow(BoardError);
    await expect(kicadFilesFromZip("x.zip", await zipOf({ "readme.txt": "hi" }))).rejects.toThrow(/no KiCad board/);
    const many = await zipOf({ "a.pretty/one.kicad_mod": s3Footprint, "a.pretty/two.kicad_mod": s3Footprint });
    await expect(kicadFilesFromZip("lib.zip", many)).rejects.toThrow(/2 footprints/);
  });
});

describe("castellated boards", () => {
  // Real pins (0.95 mm holes, end pads 0.1 mm off the line) plus a line of small holes on the same nets.
  const pad = (n: number, x: number, y: number, drill: number, net: string) =>
    `(pad "${n}" thru_hole circle (at ${x} ${y}) (size 1.5 1.5) (drill ${drill}) (layers "*.Cu") (net ${n} "${net}"))`;
  const nets = ["D0", "D1", "D2", "D3", "D4"];
  const pads = [
    ...nets.map((net, i) => pad(i + 1, i === 0 || i === 4 ? -0.1 : 0, i * 2.54, 0.95, net)),
    ...nets.map((net, i) => pad(i + 11, -1.27, i * 2.54, 0.7, net)),
  ];
  const text = `(kicad_pcb (version 20240108)
    (gr_rect (start -5 -3) (end 15 14) (layer "Edge.Cuts"))
    (footprint "Lib:HALF-HOLE" (layer "F.Cu") (at 0 0) (property "Reference" "J1") ${pads.join(" ")}))`;

  it("keeps one row per pin line, with the real pins", () => {
    const board = boardFromKicad([{ name: "x.kicad_pcb", text }]);
    expect(board.rows).toHaveLength(1);
    expect(board.rows[0].lines[0].map((p) => p.number)).toEqual(["1", "2", "3", "4", "5"]);
  });
});
