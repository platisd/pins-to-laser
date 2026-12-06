import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import JSZip from "jszip";

test("makes a plate for a built-in board and downloads it", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("#status")).toContainText("Arduino Uno R3: plate");
  await expect(page.locator("#preview .engrave path").first()).toBeVisible();

  const download = page.waitForEvent("download");
  await page.click("#download-button");
  const file = await download;
  expect(file.suggestedFilename()).toBe("arduino-uno-r3-pinout-plate.svg");
  const svg = readFileSync((await file.path())!, "utf8");
  expect(svg).toMatch(/width="[\d.]+mm"/);
  expect(svg).toContain('<g id="cut-inner"');
  expect(svg).toContain('<g id="cut-outline"');
  expect(svg).toContain('<g id="engrave"');
});

test("custom names and hidden labels change the preview, and the setup is kept in the address", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("#status")).toContainText("30 labels");
  const firstName = page.locator("#label-table input[type=text]").first();
  await firstName.fill("LED");
  await expect(page).toHaveURL(/#setup=/);
  await page.click("#hide-all-button");
  await expect(page.locator("#status")).toContainText("0 labels");
  await page.locator("#label-table input[type=checkbox]").first().check();
  await expect(page.locator("#status")).toContainText("1 label,");
  await expect(page.locator("#status")).toContainText("text 4.00 mm");

  await page.reload();
  await expect(page.locator("#status")).toContainText("1 label,");
  await expect(page.locator("#label-table input[type=text]").first()).toHaveValue("LED");
});

test("loads a KiCad file dropped by the user", async ({ page }) => {
  await page.goto("./");
  await page.setInputFiles("#file-input", "tests/files/arduino-nano.kicad_pcb");
  await expect(page.locator("#status")).toContainText("arduino-nano: plate");
  await expect(page.locator("#board-message")).toContainText("pin rows found");
});

test("loads a KiCad project from a zip file", async ({ page }) => {
  const zip = new JSZip();
  zip.file("nano/arduino-nano.kicad_pcb", readFileSync("tests/files/arduino-nano.kicad_pcb", "utf8"));
  zip.file("nano/arduino-nano.kicad_sch", "(kicad_sch)");
  const buffer = Buffer.from(await zip.generateAsync({ type: "uint8array" }));
  await page.goto("./");
  await page.setInputFiles("#file-input", { name: "nano.zip", mimeType: "application/zip", buffer });
  await expect(page.locator("#status")).toContainText("arduino-nano: plate");
});

test("explains a file that cannot be used", async ({ page }) => {
  await page.goto("./");
  await page.setInputFiles("#file-input", { name: "broken.kicad_pcb", mimeType: "text/plain", buffer: Buffer.from("(kicad_pcb (version 20240108))") });
  await expect(page.locator("#board-message")).toContainText("no outline");
});

test("resets the setup to the defaults of the board", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("#status")).toContainText("30 labels");
  await page.locator("#label-table input[type=text]").first().fill("LED");
  await page.fill("#title", "Test");
  await page.click("#hide-all-button");
  await expect(page.locator("#status")).toContainText("0 labels");
  page.once("dialog", (dialog) => dialog.accept());
  await page.click("#reset-button");
  await expect(page.locator("#status")).toContainText("30 labels");
  await expect(page.locator("#label-table input[type=text]").first()).toHaveValue("D8");
  await expect(page.locator("#title")).toHaveValue("");
});

test("resets the pin rows to their default slot types", async ({ page }) => {
  await page.goto("./");
  const first = page.locator("#row-list select").first();
  await expect(first).toHaveValue("sockets");
  await first.selectOption("off");
  await expect(page.locator("#status")).toContainText("22 labels");
  await page.click("#reset-rows-button");
  await expect(first).toHaveValue("sockets");
  await expect(page.locator("#status")).toContainText("30 labels");
});

test("renames an opening", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("#status")).toContainText("Arduino Uno R3: plate");
  const item = page.locator("#opening-list .item", { hasText: "USB-B plug" });
  await item.getByRole("button", { name: "Edit" }).click();
  const name = page.locator("#opening-editor input[type=text]");
  await expect(name).toHaveAttribute("placeholder", "USB-B plug");
  await name.fill("Programming port");
  await expect(page.locator("#opening-list")).toContainText("Programming port");
  await page.reload();
  await expect(page.locator("#opening-list")).toContainText("Programming port");
});

test("explains the reset button", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("#reset-help")).toBeHidden();
  await page.click("#reset-help-button");
  await expect(page.locator("#reset-help")).toBeVisible();
});

test("info buttons open their help on click only, and show it as a tooltip on hover", async ({ page }) => {
  await page.goto("./");
  for (const [button, help] of [
    ["#row-help-button", "#row-help"],
    ["#reset-help-button", "#reset-help"],
  ]) {
    await expect(page.locator(button)).toHaveAttribute("title", /.{40,}/);
    await page.hover(button);
    await expect(page.locator(help)).toBeHidden();
    await page.click(button);
    await page.mouse.move(0, 0);
    await expect(page.locator(help)).toBeVisible();
    await page.click(button);
    await expect(page.locator(help)).toBeHidden();
  }
  await expect(page.locator("#rows-panel")).toHaveAttribute("open", "");
});

test("saves a project with a custom board and opens it again", async ({ page, browser }) => {
  await page.goto("./");
  await page.setInputFiles("#file-input", "tests/files/arduino-nano.kicad_pcb");
  await expect(page.locator("#status")).toContainText("arduino-nano: plate");
  await page.fill("#title", "Rover");
  await page.locator("#label-table input[type=text]").first().fill("MOTOR");
  const download = page.waitForEvent("download");
  await page.click("#save-project-button");
  const file = await download;
  expect(file.suggestedFilename()).toBe("arduino-nano-rover-pinout-plate.zip");
  const path = (await file.path())!;

  // A fresh browser, with nothing remembered.
  const fresh = await (await browser.newContext()).newPage();
  await fresh.goto("./");
  await expect(fresh.locator("#status")).toContainText("Arduino Uno R3: plate");
  await fresh.locator("#project-input").setInputFiles(path);
  await expect(fresh.locator("#status")).toContainText("arduino-nano: plate");
  await expect(fresh.locator("#title")).toHaveValue("Rover");
  await expect(fresh.locator("#label-table input[type=text]").first()).toHaveValue("MOTOR");
  await expect(fresh.locator("#board-message")).toContainText("Opened the project");
});

test("drags the title, shows a problem on an opening, and puts it back", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("#status")).toContainText("Arduino Uno R3: plate");
  await page.fill("#title", "Plant watering");
  const handle = page.locator("#preview [data-title]");
  await expect(handle).toBeVisible();
  await expect(page.locator("#title-placement")).toBeHidden();
  const from = (await handle.boundingBox())!;
  const usb = (await page.locator('#preview [data-opening="usb-b"]').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(usb.x + usb.width / 2, usb.y + usb.height, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator("#warnings")).toContainText("title overlaps");
  await expect(page.locator("#preview .problem")).toHaveCount(1);
  await page.click("#auto-title-button");
  await expect(page.locator("#warnings")).not.toContainText("title overlaps");
  await expect(page.locator("#title-placement")).toBeHidden();
});

test("snaps the title to the middle of the board, unless Alt is held", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("#status")).toContainText("Arduino Uno R3: plate");
  await page.fill("#title", "Plant watering");
  const handle = page.locator("#preview [data-title]");
  // Wait for the preview with the title, so the board outline is not measured while it is redrawn.
  await expect(handle).toBeVisible();
  const board = (await page.locator("#preview .board-outline").boundingBox())!;
  const middleX = board.x + board.width / 2;
  const centerX = async () => {
    const box = (await handle.boundingBox())!;
    return box.x + box.width / 2;
  };

  const start = (await handle.boundingBox())!;
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  // 5 px off the middle, and well away from the horizontal centre line.
  await page.mouse.move(start.x + start.width / 2 + 5, start.y + start.height / 2 + 120, { steps: 6 });
  await expect(page.locator("#preview .snap-guide")).toHaveCount(1);
  await page.mouse.up();
  await expect(page.locator("#preview .snap-guide")).toHaveCount(0);
  expect(Math.abs((await centerX()) - middleX)).toBeLessThan(1);

  const now = (await handle.boundingBox())!;
  await page.keyboard.down("Alt");
  await page.mouse.move(now.x + now.width / 2, now.y + now.height / 2);
  await page.mouse.down();
  await page.mouse.move(now.x + now.width / 2 + 5, now.y + now.height / 2 + 10, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  expect(Math.abs((await centerX()) - middleX)).toBeGreaterThan(3);
});

test("saves a project under a name the user chose", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("#status")).toContainText("Arduino Uno R3: plate");
  await page.fill("#title", "Plant watering");
  await expect(page.locator("#project-name")).toHaveAttribute("placeholder", "arduino-uno-r3-plant-watering-pinout-plate");
  await page.fill("#project-name", "balcony garden");
  const download = page.waitForEvent("download");
  await page.click("#save-project-button");
  const project = await download;
  expect(project.suggestedFilename()).toBe("balcony garden.zip");
  // The SVG inside the zip has the same name.
  const zip = await JSZip.loadAsync(readFileSync((await project.path())!));
  expect(Object.keys(zip.files)).toContain("balcony garden.svg");
  // And so does the SVG downloaded on its own.
  const svg = page.waitForEvent("download");
  await page.click("#download-button");
  expect((await svg).suggestedFilename()).toBe("balcony garden.svg");
});
