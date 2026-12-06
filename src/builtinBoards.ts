// Boards that work with no file to load. Each one is a KiCad file kept in public/boards, plus a few
// corrections that the file alone cannot give (names as printed on the board, openings for the original plugs).

import type { Board, Opening, RowKind } from "./board";
import { rect } from "./geometry";
import { type Setup, defaultSetup } from "./setup";

export interface BuiltinBoard {
  id: string;
  title: string;
  files: string[];
  // Kind for rows not listed in rowKinds.
  singleRowKind: RowKind;
  rowKinds: Record<string, RowKind>;
  names: Record<string, string>;
  // Labels hidden when the board is picked. The user can show them again.
  hidden: string[];
  removeOpenings: string[];
  addOpenings: Opening[];
}

function names(ref: string, list: string[]): Record<string, string> {
  return Object.fromEntries(list.map((name, i) => [`${ref}:${i + 1}`, name]));
}

function opening(id: string, title: string, left: number, top: number, right: number, bottom: number, defaultOn = true): Opening {
  return { id, title, shape: "rect", box: rect(left, top, right, bottom), defaultOn };
}

// ICSP header pins 1 to 6.
const ICSP = ["MISO", "5V", "SCK", "MOSI", "RESET", "GND"];

// The sabogalc files use USB-C. These openings fit the original USB-B and power plugs and the reset button,
// taken from the official Arduino board files (UNO-TH_Rev3e, MEGA2560_Rev3e) and moved into the KiCad file's
// coordinates: x = left edge + x, y = bottom edge - y.
function arduinoPlugs(left: number, bottom: number): Opening[] {
  return [
    opening("usb-b", "USB-B plug", left - 6.34, bottom - 44.0, left + 9.41, bottom - 32.2),
    opening("power-jack", "Power plug", left - 1.8, bottom - 12.29, left + 11.68, bottom - 3.3),
  ];
}

const UNO_LEFT = 114.2111;
const UNO_BOTTOM = 131.6736;
const MEGA_LEFT = 97.7;
const MEGA_BOTTOM = 131.67;

export const BUILTIN_BOARDS: BuiltinBoard[] = [
  {
    id: "uno-r3",
    title: "Arduino Uno R3",
    files: ["boards/arduino/arduino-uno-r3.kicad_pcb"],
    singleRowKind: "sockets",
    rowKinds: { "J2-1": "off" },
    names: {
      ...names("J4", ["D8", "D9", "D10", "D11", "D12", "D13", "GND", "AREF", "SDA", "SCL"]),
      ...names("J5", ["D0/RX", "D1/TX", "D2", "D3", "D4", "D5", "D6", "D7"]),
      ...names("J6", ["A0", "A1", "A2", "A3", "A4", "A5"]),
      ...names("J7", ["NC", "IOREF", "RESET", "3V3", "5V", "GND", "GND", "VIN"]),
      ...names("J3", ICSP),
      ...names("J1", ICSP),
    },
    // SDA and SCL are the same pins as A4 and A5, and the USB chip's ICSP header leaves no room next to them.
    hidden: ["J4:9", "J4:10"],
    removeOpenings: ["part-J8", "part-J9", "part-S1"],
    addOpenings: [
      ...arduinoPlugs(UNO_LEFT, UNO_BOTTOM),
      opening("reset", "Reset button", UNO_LEFT + 3.25, UNO_BOTTOM - 51.6, UNO_LEFT + 9.2, UNO_BOTTOM - 47.2),
    ],
  },
  {
    id: "mega-2560",
    title: "Arduino Mega 2560",
    files: ["boards/arduino/arduino-mega-2560.kicad_pcb"],
    singleRowKind: "sockets",
    rowKinds: { "J3-1": "off" },
    names: {
      ...names("J6", ["SCL", "SDA", "AREF", "GND", "D13", "D12", "D11", "D10", "D9", "D8"]),
      ...names("J7", ["D7", "D6", "D5", "D4", "D3", "D2", "D1/TX0", "D0/RX0"]),
      ...names("J8", ["D14/TX3", "D15/RX3", "D16/TX2", "D17/RX2", "D18/TX1", "D19/RX1", "D20/SDA", "D21/SCL"]),
      ...names("J11", ["VIN", "GND", "GND", "5V", "3V3", "RESET", "IOREF", "NC"]),
      ...names("J10", ["A7", "A6", "A5", "A4", "A3", "A2", "A1", "A0"]),
      ...names("J9", ["A15", "A14", "A13", "A12", "A11", "A10", "A9", "A8"]),
      ...names("J5", ["5V", "5V", ...Array.from({ length: 32 }, (_, i) => `D${22 + i}`), "GND", "GND"]),
      ...names("J12", ICSP),
      ...names("J2", ICSP),
    },
    // Same pins as D20 and D21, with no room next to them; extra 5V and GND pins at the corners.
    hidden: ["J6:1", "J6:2", "J5:1", "J5:2", "J5:35", "J5:36"],
    removeOpenings: ["part-J1", "part-J4", "part-S1"],
    addOpenings: [
      ...arduinoPlugs(MEGA_LEFT, MEGA_BOTTOM),
      opening("reset", "Reset button", MEGA_LEFT + 3.12, MEGA_BOTTOM - 51.77, MEGA_LEFT + 9.22, MEGA_BOTTOM - 45.77),
    ],
  },
  {
    id: "esp32-devkitc",
    title: "ESP32-DevKitC",
    files: ["boards/espressif/ESP32-DevKitC.kicad_mod", "boards/espressif/ESP32-DevKitC.kicad_sym"],
    singleRowKind: "pins",
    rowKinds: {},
    names: {
      "P:2": "EN",
      "P:16": "SD2",
      "P:17": "SD3",
      "P:18": "CMD",
      "P:20": "CLK",
      "P:21": "SD0",
      "P:22": "SD1",
    },
    // These pins go to the flash memory chip and are not for general use.
    hidden: ["P:16", "P:17", "P:18", "P:20", "P:21", "P:22"],
    removeOpenings: [],
    // Positions from Espressif's ESP32-DevKitC V4 dimension drawing (board 27.94 x 48.26 mm, pin 1 at 0,0).
    addOpenings: [
      opening("usb", "Micro-USB plug", 8.7, 41.2, 16.7, 47.8),
      opening("button-en", "EN button", 4.75, 40.25, 8.25, 46.25),
      opening("button-boot", "BOOT button", 19.35, 40.25, 22.85, 46.25),
      // The antenna sticks out 6 mm past the board, so the plate does not cover most of it. An opening for the
      // rest leaves no room for the 3V3 and GND labels, so it starts switched off.
      opening("antenna", "Antenna area", 3.7, -7.6, 21.7, 1.0, false),
      opening("module", "Module shield", 3.7, 1.0, 21.7, 18.2, false),
    ],
  },
];

export function findBuiltin(id: string): BuiltinBoard | null {
  return BUILTIN_BOARDS.find((b) => b.id === id) ?? null;
}

export function applyBuiltin(board: Board, def: BuiltinBoard): Board {
  return {
    name: def.title,
    outline: board.outline,
    rows: board.rows.map((row) => ({
      ...row,
      defaultKind: def.rowKinds[row.id] ?? (row.defaultKind === "opening" ? "opening" : def.singleRowKind),
      lines: row.lines.map((line) => line.map((pin) => ({ ...pin, name: def.names[pin.key] ?? pin.name }))),
    })),
    openings: [...board.openings.filter((o) => !def.removeOpenings.includes(o.id)), ...def.addOpenings],
  };
}

export function builtinSetup(def: BuiltinBoard): Setup {
  return { ...defaultSetup(def.id), hidden: [...def.hidden] };
}
