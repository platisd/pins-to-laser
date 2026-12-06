// Everything the user chose for a plate. It is kept in the page address and in browser storage.

import { ROW_KINDS, type RowKind } from "./board";
import type { Rect } from "./geometry";

export interface OpeningChange {
  on?: boolean;
  box?: Rect;
  // A name the user gave the opening, shown instead of the one from the board file.
  name?: string;
}

export interface AddedOpening {
  id: string;
  shape: "rect" | "circle";
  box: Rect;
}

export interface Setup {
  board: string;
  quarter_turns: number | null;
  mirror: boolean;
  rows: Record<string, RowKind>;
  openings: Record<string, OpeningChange>;
  added_openings: AddedOpening[];
  labels: Record<string, string>;
  hidden: string[];
  text_size_mm: number | null;
  tolerance_mm: number;
  title: string;
  subtitle: string;
  // Middle of the title block in board-file coordinates, when the user moved it. Null: placed automatically.
  title_position: { x: number; y: number } | null;
  // File name for Save project. Empty: made from the board name, title and subtitle.
  project_name: string;
  grow_plate: boolean;
}

export const FILE_BOARD = "file";
export const DEFAULT_TOLERANCE_MM = 0.2;

export function defaultSetup(board: string): Setup {
  return {
    board,
    quarter_turns: null,
    mirror: false,
    rows: {},
    openings: {},
    added_openings: [],
    labels: {},
    hidden: [],
    text_size_mm: null,
    tolerance_mm: DEFAULT_TOLERANCE_MM,
    title: "",
    subtitle: "",
    title_position: null,
    project_name: "",
    grow_plate: true,
  };
}

function isRect(value: unknown): value is Rect {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const r = value as Record<string, unknown>;
  return ["left", "top", "right", "bottom"].every((k) => typeof r[k] === "number" && Number.isFinite(r[k]));
}

function numberOr(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

// Reads a setup from untrusted JSON and fills in anything missing or wrong.
export function setupFromJson(text: string): Setup | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || typeof (raw as Record<string, unknown>).board !== "string") {
    return null;
  }
  const r = raw as Record<string, unknown>;
  const setup = defaultSetup(r.board as string);
  if (typeof r.quarter_turns === "number" && Number.isInteger(r.quarter_turns)) {
    setup.quarter_turns = ((r.quarter_turns % 4) + 4) % 4;
  }
  setup.mirror = r.mirror === true;
  if (typeof r.rows === "object" && r.rows !== null) {
    for (const [id, kind] of Object.entries(r.rows)) {
      if (ROW_KINDS.includes(kind as RowKind)) {
        setup.rows[id] = kind as RowKind;
      }
    }
  }
  if (typeof r.openings === "object" && r.openings !== null) {
    for (const [id, change] of Object.entries(r.openings as Record<string, unknown>)) {
      if (typeof change !== "object" || change === null) continue;
      const c = change as Record<string, unknown>;
      const clean: OpeningChange = {};
      if (typeof c.on === "boolean") clean.on = c.on;
      if (isRect(c.box)) clean.box = c.box;
      if (typeof c.name === "string" && c.name.trim() !== "") clean.name = c.name.slice(0, 40);
      setup.openings[id] = clean;
    }
  }
  if (Array.isArray(r.added_openings)) {
    for (const item of r.added_openings) {
      if (typeof item === "object" && item !== null && typeof item.id === "string" && isRect(item.box)) {
        setup.added_openings.push({ id: item.id, shape: item.shape === "circle" ? "circle" : "rect", box: item.box });
      }
    }
  }
  if (typeof r.labels === "object" && r.labels !== null) {
    for (const [key, value] of Object.entries(r.labels)) {
      if (typeof value === "string") setup.labels[key] = value.slice(0, 40);
    }
  }
  if (Array.isArray(r.hidden)) {
    setup.hidden = r.hidden.filter((key): key is string => typeof key === "string");
  }
  if (typeof r.text_size_mm === "number") {
    setup.text_size_mm = numberOr(r.text_size_mm, 1.8, 0.5, 10);
  }
  setup.tolerance_mm = numberOr(r.tolerance_mm, DEFAULT_TOLERANCE_MM, 0, 2);
  setup.title = typeof r.title === "string" ? r.title.slice(0, 60) : "";
  setup.subtitle = typeof r.subtitle === "string" ? r.subtitle.slice(0, 80) : "";
  setup.project_name = typeof r.project_name === "string" ? r.project_name.slice(0, 100) : "";
  const position = r.title_position as Record<string, unknown> | null | undefined;
  if (typeof position === "object" && position !== null && Number.isFinite(position.x) && Number.isFinite(position.y)) {
    setup.title_position = { x: position.x as number, y: position.y as number };
  }
  setup.grow_plate = r.grow_plate !== false;
  return setup;
}

export function setupToJson(setup: Setup): string {
  return JSON.stringify(setup);
}

// The page address keeps the setup after "#setup=", as URL-safe base64 of the JSON.
export function setupToHash(setup: Setup): string {
  const bytes = new TextEncoder().encode(setupToJson(setup));
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return `#setup=${btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")}`;
}

export function setupFromHash(hash: string): Setup | null {
  const match = hash.match(/setup=([A-Za-z0-9_-]+)/);
  if (match === null) {
    return null;
  }
  try {
    const binary = atob(match[1].replace(/-/g, "+").replace(/_/g, "/"));
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    return setupFromJson(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}
