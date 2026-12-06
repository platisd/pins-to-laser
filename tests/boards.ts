// Loads boards and the font from disk, for the tests.
import { readFileSync } from "node:fs";
import type { Board } from "../src/board";
import { applyBuiltin, findBuiltin } from "../src/builtinBoards";
import { type LabelFont, FONT_FILE, fontFromBytes } from "../src/font";
import { boardFromKicad } from "../src/kicad";

export function readPublic(path: string): string {
  return readFileSync(`public/${path}`, "utf8");
}

export function loadBuiltin(id: string): Board {
  const def = findBuiltin(id)!;
  const board = boardFromKicad(def.files.map((name) => ({ name, text: readPublic(name) })));
  return applyBuiltin(board, def);
}

export function loadFiles(...paths: string[]): Board {
  return boardFromKicad(paths.map((path) => ({ name: path, text: readFileSync(path, "utf8") })));
}

let font: LabelFont | null = null;

export function loadFont(): LabelFont {
  if (font === null) {
    const bytes = readFileSync(`public/${FONT_FILE}`);
    font = fontFromBytes(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  }
  return font;
}
