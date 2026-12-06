// Takes the KiCad files out of a .zip file, the way open source boards are often shared.

import JSZip from "jszip";
import { BoardError, type KicadFile } from "./kicad";

const KICAD_FILE = /\.kicad_(pcb|mod|sym)$/i;

function isJunk(path: string): boolean {
  // macOS extra files, and the backup folders KiCad makes next to a project.
  return path.startsWith("__MACOSX/") || /(^|\/)\._/.test(path) || /-backups\//i.test(path);
}

function depth(path: string): number {
  return path.split("/").length;
}

export async function openZip(zipName: string, bytes: ArrayBuffer | Uint8Array): Promise<JSZip> {
  try {
    return await JSZip.loadAsync(bytes);
  } catch {
    throw new BoardError(`Could not open ${zipName}. Is it a .zip file?`);
  }
}

// Picks the files to use: the board design if there is one, otherwise a footprint and every symbol file.
export async function kicadFilesFromZip(zipName: string, source: JSZip | ArrayBuffer | Uint8Array): Promise<KicadFile[]> {
  const zip = source instanceof JSZip ? source : await openZip(zipName, source);
  const entries = Object.values(zip.files).filter((entry) => !entry.dir && !isJunk(entry.name) && KICAD_FILE.test(entry.name));
  const read = async (entry: JSZip.JSZipObject): Promise<KicadFile> => ({ name: entry.name.replace(/^.*\//, ""), text: await entry.async("string") });
  const ofKind = (kind: string) => entries.filter((entry) => entry.name.toLowerCase().endsWith(`.kicad_${kind}`));

  const boards = ofKind("pcb");
  if (boards.length > 0) {
    // With several boards, take the one nearest the top of the zip, then the biggest.
    const sized = await Promise.all(boards.map(async (entry) => ({ entry, file: await read(entry) })));
    sized.sort((a, b) => depth(a.entry.name) - depth(b.entry.name) || b.file.text.length - a.file.text.length);
    return [sized[0].file];
  }
  const footprints = ofKind("mod");
  if (footprints.length === 1) {
    return Promise.all([footprints[0], ...ofKind("sym")].map(read));
  }
  if (footprints.length > 1) {
    const names = footprints.slice(0, 5).map((entry) => entry.name.replace(/^.*\//, ""));
    const more = footprints.length > 5 ? `, and ${footprints.length - 5} more` : "";
    throw new BoardError(
      `${zipName} has ${footprints.length} footprints (${names.join(", ")}${more}). Unzip it and drop the footprint of your board, with its symbol file.`,
    );
  }
  throw new BoardError(`${zipName} has no KiCad board (.kicad_pcb) or footprint (.kicad_mod) inside.`);
}
