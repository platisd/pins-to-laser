// Turns net and pin names from KiCad into short labels.

const SHORT_NAMES: Record<string, string> = {
  "+3V3": "3V3",
  "+3.3V": "3V3",
  "3.3V": "3V3",
  "+5V": "5V",
  "+5V0": "5V",
  "+12V": "12V",
  "+VIN": "VIN",
  VIN: "VIN",
  "+1V8": "1V8",
  "+3V": "3V",
  VBUS: "VBUS",
};

const LONG_NAME = 8;
const SHORT_ENOUGH = 6;

export function cleanName(raw: string): string {
  let name = raw.trim().replace(/\{slash\}/g, "/");
  if (name === "") {
    return "";
  }
  if (/^unconnected-/i.test(name) || /^no_connect/i.test(name)) {
    return "NC";
  }
  if (/^Net-\(/.test(name)) {
    return "";
  }
  // Hierarchical names: keep the last part ("/Power/+5V" becomes "+5V").
  if (name.startsWith("/")) {
    const parts = name.split("/").filter((part) => part !== "");
    name = parts[parts.length - 1] ?? "";
  }
  // Overbar marks: "~{RESET}" becomes "RESET".
  name = name.replace(/~\{([^}]*)\}/g, "$1").replace(/^~/, "");
  if (SHORT_NAMES[name] !== undefined) {
    return SHORT_NAMES[name];
  }
  name = name.replace(/^\+(\d)/, "$1");
  // Chip names joined with underscores ("PB09_A7_D7_RX"): drop the chip port ("PB09"), and if that is still
  // long, keep the Arduino pin number and what follows it ("D7/RX").
  if (/^[A-Za-z0-9]+(_[A-Za-z0-9]+){2,}$/.test(name)) {
    let parts = name.split("_").filter((part) => !/^P[A-Z]\d+$/.test(part));
    const pin = parts.findIndex((part) => /^D\d+$/.test(part));
    if (parts.join("/").length > SHORT_ENOUGH && pin > 0) {
      parts = parts.slice(pin);
    }
    if (parts.length > 0) {
      name = parts.join("/");
    }
  }
  // Names that list several functions ("SENSOR_VP/GPIO36/ADC1_CH0"): keep the GPIO part.
  if (name.length > LONG_NAME && name.includes("/")) {
    const gpio = name.split("/").find((part) => /^GPIO\d+$/i.test(part));
    if (gpio !== undefined) {
      return gpio.toUpperCase();
    }
  }
  return name;
}

// Generic pin names from KiCad symbols ("Pin_1", "~", "1") say nothing about the pin.
export function isGenericPinName(name: string): boolean {
  return name === "" || name === "~" || /^Pin_?\d+$/i.test(name) || /^\d+$/.test(name);
}

