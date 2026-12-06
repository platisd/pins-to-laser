import { describe, expect, it } from "vitest";
import { cleanName } from "../src/names";

describe("name clean-up", () => {
  it("shortens and tidies KiCad names", () => {
    expect(cleanName("+3V3")).toBe("3V3");
    expect(cleanName("+3.3V")).toBe("3V3");
    expect(cleanName("+5V")).toBe("5V");
    expect(cleanName("/Power/VIN")).toBe("VIN");
    expect(cleanName("/SDA")).toBe("SDA");
    expect(cleanName("AD4{slash}SDA")).toBe("AD4/SDA");
    expect(cleanName("~{RESET}")).toBe("RESET");
    expect(cleanName("unconnected-(J7-Pin_1-Pad1)")).toBe("NC");
    expect(cleanName("Net-(D1-A)")).toBe("");
    expect(cleanName("SENSOR_VP/GPIO36/ADC1_CH0")).toBe("GPIO36");
    expect(cleanName("GPIO1/TX")).toBe("GPIO1/TX");
    expect(cleanName("PB09_A7_D7_RX")).toBe("D7/RX");
    expect(cleanName("PA02_A0_D0")).toBe("A0/D0");
    expect(cleanName("PA6_A10_D10_MOSI")).toBe("D10/MOSI");
    expect(cleanName("LED_BUILTIN")).toBe("LED_BUILTIN");
  });
});
