// A saved project: one .zip file with the setup, the KiCad files of a custom board, and the plate SVG.

import JSZip from "jszip";
import { BoardError, type KicadFile } from "./kicad";
import { FILE_BOARD, type Setup, setupFromJson } from "./setup";
import { slugify } from "./svg";

export const PROJECT_FILE = "pinout-plate-project.json";
const BOARD_FOLDER = "board/";
const FORMAT_VERSION = 1;

export interface Project {
  setup: Setup;
  // The board files, for a board loaded from KiCad files. Null for a built-in board.
  files: KicadFile[] | null;
}

export async function projectZip(project: Project, svg: { name: string; text: string }): Promise<Uint8Array> {
  const zip = new JSZip();
  const files = project.setup.board === FILE_BOARD ? (project.files ?? []) : [];
  const description = {
    app: "pins-to-laser",
    version: FORMAT_VERSION,
    setup: project.setup,
    board_files: files.map((file) => BOARD_FOLDER + file.name),
  };
  zip.file(PROJECT_FILE, JSON.stringify(description, null, 2));
  for (const file of files) {
    zip.file(BOARD_FOLDER + file.name, file.text);
  }
  zip.file(svg.name, svg.text);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}

export function isProject(zip: JSZip): boolean {
  return Object.keys(zip.files).some((path) => path.replace(/^.*\//, "") === PROJECT_FILE);
}

// Reads a project out of an open zip. Throws BoardError when the project file is broken or a board file is missing.
export async function readProject(zipName: string, zip: JSZip): Promise<Project> {
  const path = Object.keys(zip.files).find((name) => name.replace(/^.*\//, "") === PROJECT_FILE)!;
  const folder = path.slice(0, path.length - PROJECT_FILE.length);
  let description: { setup?: unknown; board_files?: unknown };
  try {
    description = JSON.parse(await zip.files[path].async("string"));
  } catch {
    throw new BoardError(`The project file in ${zipName} is broken.`);
  }
  const setup = setupFromJson(JSON.stringify(description.setup ?? null));
  if (setup === null) {
    throw new BoardError(`The project file in ${zipName} has no board setup.`);
  }
  if (setup.board !== FILE_BOARD) {
    return { setup, files: null };
  }
  const names = Array.isArray(description.board_files) ? description.board_files.filter((name): name is string => typeof name === "string") : [];
  const files: KicadFile[] = [];
  for (const name of names) {
    const entry = zip.files[folder + name];
    if (entry === undefined) {
      throw new BoardError(`${zipName} is missing the board file ${name}.`);
    }
    files.push({ name: name.replace(/^.*\//, ""), text: await entry.async("string") });
  }
  if (files.length === 0) {
    throw new BoardError(`${zipName} was saved with a KiCad board, but the board files are not in it.`);
  }
  return { setup, files };
}

// "arduino-uno-r3-plant-watering-balcony-2026-pinout-plate": board, title and subtitle.
export function defaultPlateName(boardName: string, setup: Setup): string {
  const parts = [boardName, setup.title, setup.subtitle].map(slugify).filter((part) => part !== "");
  return [...parts, "pinout-plate"].join("-");
}

// Name for the saved files (the .svg and the project .zip): the user's project name, with only the characters
// that file names cannot hold replaced, or else the default name.
export function plateFileBase(boardName: string, setup: Setup): string {
  const chosen = setup.project_name
    .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "-")
    .replace(/\.(zip|svg)$/i, "")
    .trim();
  return chosen || defaultPlateName(boardName, setup);
}
