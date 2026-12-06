import { readFileSync } from "node:fs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { BoardError } from "../src/kicad";
import { PROJECT_FILE, defaultPlateName, isProject, plateFileBase, projectZip, readProject } from "../src/project";
import { defaultSetup } from "../src/setup";

const svg = { name: "plate.svg", text: "<svg/>" };

describe("projects", () => {
  it("save and load a built-in board setup", async () => {
    const setup = { ...defaultSetup("uno-r3"), title: "Robot", hidden: ["J4:1"], labels: { "J4:2": "LED" } };
    const zip = await JSZip.loadAsync(await projectZip({ setup, files: null }, svg));
    expect(isProject(zip)).toBe(true);
    expect(Object.keys(zip.files).sort()).toEqual([PROJECT_FILE, "plate.svg"].sort());
    const project = await readProject("p.zip", zip);
    expect(project.setup).toEqual(setup);
    expect(project.files).toBeNull();
  });

  it("keep the KiCad files of a custom board", async () => {
    const files = [{ name: "arduino-nano.kicad_pcb", text: readFileSync("tests/files/arduino-nano.kicad_pcb", "utf8") }];
    const setup = { ...defaultSetup("file"), rows: { "J1-1": "sockets" as const } };
    const zip = await JSZip.loadAsync(await projectZip({ setup, files }, svg));
    expect(zip.files["board/arduino-nano.kicad_pcb"]).toBeDefined();
    const project = await readProject("p.zip", zip);
    expect(project.setup).toEqual(setup);
    expect(project.files).toEqual(files);
  });

  it("explain a broken project", async () => {
    const broken = new JSZip();
    broken.file(PROJECT_FILE, "{not json");
    await expect(readProject("p.zip", broken)).rejects.toThrow(BoardError);
    const missing = new JSZip();
    missing.file(PROJECT_FILE, JSON.stringify({ setup: defaultSetup("file"), board_files: ["board/x.kicad_pcb"] }));
    await expect(readProject("p.zip", missing)).rejects.toThrow(/missing the board file/);
    expect(isProject(new JSZip())).toBe(false);
  });
});

describe("project names", () => {
  it("are made from the board, title and subtitle", () => {
    const setup = { ...defaultSetup("uno-r3"), title: "Plant watering", subtitle: "balcony, 2026" };
    expect(defaultPlateName("Arduino Uno R3", setup)).toBe("arduino-uno-r3-plant-watering-balcony-2026-pinout-plate");
    expect(plateFileBase("Arduino Uno R3", defaultSetup("uno-r3"))).toBe("arduino-uno-r3-pinout-plate");
  });

  it("can be chosen by the user", () => {
    const setup = { ...defaultSetup("uno-r3"), project_name: "My rover: v2/final.zip" };
    expect(plateFileBase("Arduino Uno R3", setup)).toBe("My rover- v2-final");
    expect(plateFileBase("Arduino Uno R3", { ...setup, project_name: "plate.svg" })).toBe("plate");
    expect(plateFileBase("Arduino Uno R3", { ...setup, project_name: "   " })).toBe("arduino-uno-r3-pinout-plate");
  });
});
