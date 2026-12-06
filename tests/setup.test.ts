import { describe, expect, it } from "vitest";
import { defaultSetup, setupFromHash, setupFromJson, setupToHash } from "../src/setup";

describe("setup", () => {
  it("survives the page address", () => {
    const setup = { ...defaultSetup("uno-r3"), title: "Plant wätering", hidden: ["J4:1"], labels: { "J4:2": "LED" }, quarter_turns: 2 };
    setup.rows["J4-1"] = "pins";
    setup.openings["usb-b"] = { on: false, box: { left: 1, top: 2, right: 3, bottom: 4 }, name: "USB" };
    expect(setupFromHash(setupToHash(setup))).toEqual(setup);
  });

  it("ignores broken or strange values", () => {
    expect(setupFromJson("not json")).toBeNull();
    expect(setupFromJson('{"no": "board"}')).toBeNull();
    const loaded = setupFromJson('{"board": "uno-r3", "tolerance_mm": 99, "rows": {"a": "laser"}, "hidden": [1, "x"], "text_size_mm": "big"}')!;
    expect(loaded.tolerance_mm).toBe(2);
    expect(loaded.rows).toEqual({});
    expect(loaded.hidden).toEqual(["x"]);
    expect(loaded.text_size_mm).toBeNull();
  });
});
