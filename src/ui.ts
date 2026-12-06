// Connects the page to the board reader, the plate builder and the preview.

import type { Board, RowKind } from "./board";
import { BUILTIN_BOARDS, type BuiltinBoard, applyBuiltin, builtinSetup, findBuiltin } from "./builtinBoards";
import { FONT_FILE, type LabelFont, fontFromBytes } from "./font";
import { type Rect, boundsOf, rectCorners, turnRect, unturnPoint, rectCenter } from "./geometry";
import { BoardError, type KicadFile, boardFromKicad } from "./kicad";
import { DEFAULT_TEXT_MM } from "./layout";
import { type Plate, autoQuarterTurns, boardOpenings, buildPlate, rowKind } from "./plate";
import { type Corner, type SnapGuides, previewContent, previewViewBox } from "./preview";
import { FILE_BOARD, type Setup, defaultSetup, setupFromHash, setupFromJson, setupToHash, setupToJson } from "./setup";
import { plateSvg } from "./svg";
import { type Project, defaultPlateName, isProject, plateFileBase, projectZip, readProject } from "./project";
import { kicadFilesFromZip, openZip } from "./zipFiles";

const SETUP_KEY = "pinout-plate-setup";
const FILES_KEY = "pinout-plate-files";
const DEFAULT_BOARD = "uno-r3";

const ROW_KIND_NAMES: Record<RowKind, string> = {
  pins: "Narrow slot (pins)",
  sockets: "Wide slot (sockets)",
  opening: "Cut out",
  off: "Off",
};

interface State {
  setup: Setup;
  board: Board | null;
  def: BuiltinBoard | null;
  files: KicadFile[] | null;
  font: LabelFont | null;
  plate: Plate | null;
  selected: string | null;
}

function $(id: string): HTMLElement {
  return document.getElementById(id)!;
}

function input(id: string): HTMLInputElement {
  return document.getElementById(id) as HTMLInputElement;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, children: (Node | string)[] = []): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  Object.assign(node, props);
  for (const child of children) {
    node.append(child);
  }
  return node;
}

const state: State = {
  setup: defaultSetup(DEFAULT_BOARD),
  board: null,
  def: null,
  files: null,
  font: null,
  plate: null,
  selected: null,
};

const boardCache = new Map<string, Board>();
let renderQueued = false;
// Shown while the title is dragged and snapped to a centre line of the board.
let snapGuides: SnapGuides | null = null;

export async function startApp(): Promise<void> {
  buildBoardChoices();
  wireControls();
  wirePreview();
  try {
    state.font = fontFromBytes(await fetchBytes(FONT_FILE));
  } catch {
    setStatus("Could not load the font. Check your connection and reload the page.", true);
    return;
  }
  const fromLink = setupFromHash(location.hash);
  const stored = loadStored(SETUP_KEY, setupFromJson);
  const setup = fromLink ?? stored ?? builtinSetup(findBuiltin(DEFAULT_BOARD)!);
  await openBoard(setup);
}

// ----- loading boards -----

async function fetchText(path: string): Promise<string> {
  const response = await fetch(`${import.meta.env.BASE_URL}${path}`);
  if (!response.ok) {
    throw new Error(`${path}: ${response.status}`);
  }
  return response.text();
}

async function fetchBytes(path: string): Promise<ArrayBuffer> {
  const response = await fetch(`${import.meta.env.BASE_URL}${path}`);
  if (!response.ok) {
    throw new Error(`${path}: ${response.status}`);
  }
  return response.arrayBuffer();
}

async function loadBuiltinBoard(def: BuiltinBoard): Promise<Board> {
  const cached = boardCache.get(def.id);
  if (cached !== undefined) {
    return cached;
  }
  const files = await Promise.all(def.files.map(async (name) => ({ name, text: await fetchText(name) })));
  const board = applyBuiltin(boardFromKicad(files), def);
  boardCache.set(def.id, board);
  return board;
}

// Counts board loads, so a slow load that finishes after a newer one does not replace it.
let loadCount = 0;

async function openBoard(setup: Setup): Promise<void> {
  const load = ++loadCount;
  setStatus("Loading the board…");
  setBoardMessage("");
  try {
    if (setup.board === FILE_BOARD) {
      const files = state.files ?? loadStored(FILES_KEY, filesFromJson);
      if (files === null) {
        setBoardMessage("This setup was made with a KiCad file that is not in this browser. Load the file again.", true);
        await openBoard(builtinSetup(findBuiltin(DEFAULT_BOARD)!));
        return;
      }
      state.board = boardFromKicad(files);
      state.files = files;
      state.def = null;
    } else {
      const def = findBuiltin(setup.board) ?? findBuiltin(DEFAULT_BOARD)!;
      if (def.id !== setup.board) {
        setup = builtinSetup(def);
      }
      const board = await loadBuiltinBoard(def);
      if (load !== loadCount) {
        return;
      }
      state.board = board;
      state.def = def;
    }
  } catch (error) {
    setStatus("");
    setBoardMessage(error instanceof BoardError ? error.message : `Could not load the board: ${String(error)}`, true);
    return;
  }
  state.setup = setup;
  state.selected = null;
  renderBoardInfo();
  renderRows();
  renderOpenings();
  renderOptions();
  renderLabelTable();
  update();
}

async function openFiles(fileList: FileList | File[]): Promise<void> {
  const files: KicadFile[] = [];
  let board: Board;
  try {
    for (const file of Array.from(fileList)) {
      if (await isZipFile(file)) {
        const zip = await openZip(file.name, await file.arrayBuffer());
        if (isProject(zip)) {
          await openProject(await readProject(file.name, zip), file.name);
          return;
        }
        files.push(...(await kicadFilesFromZip(file.name, zip)));
      } else {
        files.push({ name: file.name, text: await file.text() });
      }
    }
    if (files.length === 0) {
      return;
    }
    board = boardFromKicad(files);
  } catch (error) {
    setBoardMessage(error instanceof BoardError ? error.message : `Could not read the file: ${String(error)}`, true);
    return;
  }
  state.files = files;
  try {
    localStorage.setItem(FILES_KEY, JSON.stringify(files));
  } catch {
    setBoardMessage("The file is too big to keep in this browser. Your setup works now, but load the file again next time.");
  }
  const setup = keepOptions(defaultSetup(FILE_BOARD));
  await openBoard(setup);
  if (board.rows.length > 0) {
    setBoardMessage(`Loaded ${files.map((f) => f.name).join(", ")}: ${board.rows.length} pin rows found.`);
  }
}

// A zip file starts with "PK". Checking the bytes also works for zips with another name.
async function isZipFile(file: File): Promise<boolean> {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  return head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
}

// ----- projects -----

async function openProject(project: Project, fileName: string): Promise<void> {
  if (project.files !== null) {
    // Check the board files before replacing anything.
    boardFromKicad(project.files);
    state.files = project.files;
    try {
      localStorage.setItem(FILES_KEY, JSON.stringify(project.files));
    } catch {
      // Too big to keep: the project still opens now.
    }
  }
  await openBoard(project.setup);
  setBoardMessage(`Opened the project ${fileName}.`);
}

async function saveProject(): Promise<void> {
  if (state.plate === null || state.board === null) return;
  const base = plateFileBase(state.board.name, state.setup);
  const svg = { name: `${base}.svg`, text: plateSvg(state.plate, state.board.name) };
  const bytes = await projectZip({ setup: state.setup, files: state.files }, svg);
  const blob = new Blob([bytes as BlobPart], { type: "application/zip" });
  downloadBlob(blob, `${base}.zip`);
}

function downloadBlob(blob: Blob, name: string): void {
  const link = el("a", { href: URL.createObjectURL(blob), download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function filesFromJson(text: string): KicadFile[] | null {
  try {
    const value = JSON.parse(text);
    if (Array.isArray(value) && value.every((f) => typeof f?.name === "string" && typeof f?.text === "string")) {
      return value;
    }
  } catch {
    return null;
  }
  return null;
}

function loadStored<T>(key: string, parse: (text: string) => T | null): T | null {
  try {
    const text = localStorage.getItem(key);
    return text === null ? null : parse(text);
  } catch {
    return null;
  }
}

// Options carry over when the user picks another board.
function keepOptions(next: Setup): Setup {
  const { text_size_mm, tolerance_mm, grow_plate, title, subtitle } = state.setup;
  return { ...next, text_size_mm, tolerance_mm, grow_plate, title, subtitle };
}

// ----- building the plate -----

function update(): void {
  // Save at once, so a reload right after a change keeps it. Drawing waits for the next frame.
  if (state.board !== null) {
    remember();
  }
  if (renderQueued) {
    return;
  }
  renderQueued = true;
  requestAnimationFrame(() => {
    renderQueued = false;
    renderPlate();
  });
}

function renderPlate(): void {
  if (state.board === null || state.font === null) {
    return;
  }
  const plate = buildPlate(state.board, state.setup, state.font);
  state.plate = plate;
  const svg = $("preview") as unknown as SVGSVGElement;
  svg.setAttribute("viewBox", previewViewBox(plate));
  svg.innerHTML = previewContent(plate, state.selected, new Set(state.setup.hidden), snapGuides);

  const width = plate.bounds.right - plate.bounds.left;
  const height = plate.bounds.bottom - plate.bounds.top;
  const sizeText = `text ${plate.textSize.toFixed(2)} mm${state.setup.text_size_mm === null ? " (automatic)" : ""}`;
  const shown = plate.labels.length;
  setStatus(`${state.board.name}: plate ${width.toFixed(1)} × ${height.toFixed(1)} mm, ${shown} ${shown === 1 ? "label" : "labels"}, ${sizeText}${plate.usedLines ? ", some with lines to their pins" : ""}.`);
  if (state.setup.text_size_mm === null) {
    input("text-size").value = plate.textSize.toFixed(2);
  }

  const list = $("warnings");
  list.replaceChildren(...[...new Set(plate.warnings.map((w) => w.message))].map((message) => el("li", { textContent: message })));
  updateLabelWarnings(plate);
  ($("download-button") as HTMLButtonElement).disabled = false;
  input("project-name").placeholder = defaultPlateName(state.board.name, state.setup);
}

function remember(): void {
  try {
    localStorage.setItem(SETUP_KEY, setupToJson(state.setup));
  } catch {
    // Storage may be full or turned off. The page address still holds the setup.
  }
  history.replaceState(null, "", setupToHash(state.setup));
}

function setStatus(text: string, isError = false): void {
  const status = $("status");
  status.textContent = text;
  status.classList.toggle("error", isError);
}

function setBoardMessage(text: string, isError = false): void {
  const message = $("board-message");
  message.textContent = text;
  message.classList.toggle("error", isError);
}

// ----- board choice -----

function buildBoardChoices(): void {
  const choices = $("board-choices");
  for (const def of BUILTIN_BOARDS) {
    const radio = el("input", { type: "radio", name: "board", value: def.id });
    radio.addEventListener("change", () => {
      if (radio.checked) {
        void openBoard(keepOptions(builtinSetup(def)));
      }
    });
    choices.append(el("label", { className: "board-choice" }, [radio, def.title]));
  }
}

function renderBoardInfo(): void {
  for (const radio of document.querySelectorAll<HTMLInputElement>("input[name=board]")) {
    radio.checked = radio.value === state.setup.board;
  }
  const info = $("board-info");
  info.replaceChildren();
  if (state.def === null && state.files !== null) {
    info.append(el("p", { textContent: `Your file: ${state.files.map((f) => f.name).join(", ")}` }));
  }
}

// ----- pin rows and openings -----

// "J4 10 pins (D8 … SCL)" tells the user which row is which.
function rowName(row: Board["rows"][number]): string {
  const pins = row.lines[0];
  const first = pins[0].name;
  const last = pins[pins.length - 1].name;
  return `${row.title} (${first} … ${last})`;
}

function renderRows(): void {
  const board = state.board!;
  const list = $("row-list");
  list.replaceChildren();
  for (const row of board.rows) {
    const select = el("select", { title: `Slot type for ${row.title}` });
    for (const kind of Object.keys(ROW_KIND_NAMES) as RowKind[]) {
      select.append(el("option", { value: kind, textContent: ROW_KIND_NAMES[kind] }));
    }
    select.value = rowKind(row, state.setup);
    select.addEventListener("change", () => {
      const kind = select.value as RowKind;
      if (kind === row.defaultKind) {
        delete state.setup.rows[row.id];
      } else {
        state.setup.rows[row.id] = kind;
      }
      renderLabelTable();
      update();
    });
    list.append(el("div", { className: "item" }, [el("span", { className: "item-title", textContent: rowName(row), title: rowName(row) }), select]));
  }
}

function renderOpenings(): void {
  const board = state.board!;
  const list = $("opening-list");
  list.replaceChildren();
  const openings = boardOpenings(board, state.setup);
  if (openings.length === 0) {
    list.append(el("p", { className: "note", textContent: "No openings yet. Add one for each tall part (plugs, buttons, LEDs)." }));
  }
  for (const opening of openings) {
    const check = el("input", { type: "checkbox", checked: opening.on });
    check.addEventListener("change", () => {
      setOpeningChange(opening.id, { on: check.checked });
      update();
    });
    const title = el("span", { className: "item-title", textContent: opening.title });
    title.dataset.openingTitle = opening.id;
    const label = el("label", {}, [check, title]);
    const item = el("div", { className: `item${opening.id === state.selected ? " selected" : ""}` }, [label]);
    const selectButton = el("button", { type: "button", className: "small", textContent: "Edit", title: "Rename, move or resize this opening" });
    selectButton.addEventListener("click", () => selectOpening(opening.id));
    const buttons = el("span", { className: "button-row" }, [selectButton]);
    if (opening.added) {
      const remove = el("button", { type: "button", className: "small", textContent: "Remove" });
      remove.addEventListener("click", () => {
        state.setup.added_openings = state.setup.added_openings.filter((o) => o.id !== opening.id);
        delete state.setup.openings[opening.id];
        if (state.selected === opening.id) state.selected = null;
        renderOpenings();
        update();
      });
      buttons.append(remove);
    }
    item.append(buttons);
    list.append(item);
  }
  renderOpeningEditor();
}

function setOpeningChange(id: string, change: { on?: boolean; box?: Rect; name?: string }): void {
  const next = { ...state.setup.openings[id], ...change };
  if (next.name === undefined) delete next.name;
  state.setup.openings[id] = next;
}

function selectOpening(id: string | null): void {
  state.selected = id;
  renderOpenings();
  update();
}

// The editor shows the selected opening in page coordinates: from the top left of the board, as in the preview.
function renderOpeningEditor(): void {
  const editor = $("opening-editor");
  const opening = boardOpenings(state.board!, state.setup).find((o) => o.id === state.selected);
  if (opening === undefined || state.plate === null) {
    editor.hidden = true;
    return;
  }
  editor.hidden = false;
  const turn = currentTurn();
  const origin = boundsOf(state.board!.outline.map((p) => p))!;
  const turnedOrigin = turnRect(origin, turn);
  const box = turnRect(opening.box, turn);
  const values = {
    x: box.left - turnedOrigin.left,
    y: box.top - turnedOrigin.top,
    width: box.right - box.left,
    height: box.bottom - box.top,
  };
  const name = el("input", { type: "text", value: opening.title === opening.defaultTitle ? "" : opening.title, placeholder: opening.defaultTitle, maxLength: 40 });
  name.addEventListener("input", () => {
    const value = name.value.trim();
    setOpeningChange(opening.id, { name: value === "" ? undefined : value });
    // Rename in the list without rebuilding it, so typing is not interrupted.
    const title = document.querySelector<HTMLElement>(`#opening-list [data-opening-title="${CSS.escape(opening.id)}"]`);
    if (title !== null) title.textContent = value === "" ? opening.defaultTitle : value;
    update();
  });
  editor.replaceChildren(el("label", { className: "text-line editor-name" }, ["Name ", name]));
  for (const [key, label] of [
    ["x", "Left"],
    ["y", "Top"],
    ["width", "Width"],
    ["height", "Height"],
  ] as const) {
    const field = el("input", { type: "number", step: "0.1", value: values[key].toFixed(2) });
    if (key === "width" || key === "height") field.min = "0.5";
    field.addEventListener("change", () => {
      const value = Number(field.value);
      if (!Number.isFinite(value)) return;
      values[key] = key === "width" || key === "height" ? Math.max(0.5, value) : value;
      const left = turnedOrigin.left + values.x;
      const top = turnedOrigin.top + values.y;
      setOpeningBox(opening.id, { left, top, right: left + values.width, bottom: top + values.height });
      update();
    });
    editor.append(el("label", { className: "number-line" }, [`${label} `, field, " mm"]));
  }
}

function currentTurn() {
  return { quarterTurns: state.setup.quarter_turns ?? autoQuarterTurns(state.board!), mirror: state.setup.mirror };
}

// Takes a rectangle on the page and stores it in board-file coordinates.
function setOpeningBox(id: string, pageRect: Rect): void {
  const turn = currentTurn();
  const box = boundsOf(rectCorners(pageRect).map((p) => unturnPoint(p, turn)))!;
  setOpeningChange(id, { box });
}

// ----- labels -----

const warningCells = new Map<string, HTMLTableCellElement>();

function renderLabelTable(): void {
  const board = state.board!;
  const table = el("table");
  warningCells.clear();
  const hidden = new Set(state.setup.hidden);
  for (const row of board.rows) {
    const kind = rowKind(row, state.setup);
    if (kind === "opening" || kind === "off") {
      continue;
    }
    table.append(el("tr", {}, [el("th", { colSpan: 3, textContent: rowName(row) })]));
    for (const pin of row.lines.flat()) {
      const tr = el("tr");
      const check = el("input", { type: "checkbox", checked: !hidden.has(pin.key), title: "Engrave this label" });
      const custom = state.setup.labels[pin.key];
      const name = el("input", { type: "text", value: custom ?? pin.name, placeholder: pin.name, maxLength: 40 });
      const refresh = () => {
        tr.classList.toggle("off", !check.checked);
        tr.classList.toggle("custom", state.setup.labels[pin.key] !== undefined);
      };
      check.addEventListener("change", () => {
        const set = new Set(state.setup.hidden);
        if (check.checked) set.delete(pin.key);
        else set.add(pin.key);
        state.setup.hidden = [...set];
        refresh();
        update();
      });
      name.addEventListener("input", () => {
        if (name.value === pin.name) delete state.setup.labels[pin.key];
        else state.setup.labels[pin.key] = name.value;
        refresh();
        update();
      });
      refresh();
      tr.append(el("td", {}, [check]), el("td", { className: "pin-number", textContent: pin.number, title: `Pin ${pin.number}` }), el("td", { className: "name" }, [name]));
      table.append(tr);
      const warningRow = el("tr");
      const cell = el("td", { className: "row-warning", colSpan: 3 });
      warningRow.append(cell);
      warningRow.hidden = true;
      table.append(warningRow);
      warningCells.set(pin.key, cell);
    }
  }
  $("label-table").replaceChildren(table);
}

function updateLabelWarnings(plate: Plate): void {
  const byKey = new Map<string, string>();
  for (const warning of plate.warnings) {
    if (warning.key !== undefined) byKey.set(warning.key, warning.message);
  }
  for (const [key, cell] of warningCells) {
    const message = byKey.get(key) ?? "";
    cell.textContent = message;
    (cell.parentElement as HTMLTableRowElement).hidden = message === "";
  }
}

// ----- options and buttons -----

// "Place automatically" is only shown after the user moved the title.
function renderTitlePlacement(): void {
  $("title-placement").hidden = state.setup.title_position === null;
}

function renderOptions(): void {
  const setup = state.setup;
  input("auto-size").checked = setup.text_size_mm === null;
  input("text-size").disabled = setup.text_size_mm === null;
  input("text-size").value = (setup.text_size_mm ?? DEFAULT_TEXT_MM).toFixed(2);
  input("tolerance").value = String(setup.tolerance_mm);
  input("title").value = setup.title;
  input("subtitle").value = setup.subtitle;
  input("project-name").value = setup.project_name;
  renderTitlePlacement();
  input("grow-plate").checked = setup.grow_plate;
}

function wireControls(): void {
  const drop = $("file-drop");
  input("file-input").addEventListener("change", () => {
    const files = input("file-input").files;
    if (files !== null) void openFiles(files);
    input("file-input").value = "";
  });
  for (const target of [drop, document.body]) {
    target.addEventListener("dragover", (event) => {
      event.preventDefault();
      drop.classList.add("dragging");
    });
    target.addEventListener("dragleave", () => drop.classList.remove("dragging"));
    target.addEventListener("drop", (event) => {
      event.preventDefault();
      event.stopPropagation();
      drop.classList.remove("dragging");
      const files = (event as DragEvent).dataTransfer?.files;
      if (files !== undefined && files.length > 0) void openFiles(files);
    });
  }

  $("rotate-button").addEventListener("click", () => {
    if (state.board === null) return;
    state.setup.quarter_turns = (currentTurn().quarterTurns + 1) % 4;
    renderOpeningEditor();
    update();
  });
  $("mirror-button").addEventListener("click", () => {
    if (state.board === null) return;
    state.setup.mirror = !state.setup.mirror;
    renderOpeningEditor();
    update();
  });

  $("add-opening-button").addEventListener("click", () => {
    if (state.board === null || state.plate === null) return;
    const b = state.plate.bounds;
    const cx = (b.left + b.right) / 2;
    const cy = (b.top + b.bottom) / 2;
    const id = `added-${Date.now().toString(36)}`;
    const turn = currentTurn();
    const box = boundsOf(rectCorners({ left: cx - 4, top: cy - 3, right: cx + 4, bottom: cy + 3 }).map((p) => unturnPoint(p, turn)))!;
    state.setup.added_openings.push({ id, shape: "rect", box });
    state.selected = id;
    renderOpenings();
    update();
  });

  input("auto-size").addEventListener("change", () => {
    const auto = input("auto-size").checked;
    state.setup.text_size_mm = auto ? null : Number(input("text-size").value) || DEFAULT_TEXT_MM;
    input("text-size").disabled = auto;
    update();
  });
  input("text-size").addEventListener("input", () => {
    const value = Number(input("text-size").value);
    if (Number.isFinite(value) && value >= 0.5 && value <= 10) {
      state.setup.text_size_mm = value;
      update();
    }
  });
  input("tolerance").addEventListener("input", () => {
    const value = Number(input("tolerance").value);
    if (Number.isFinite(value) && value >= 0 && value <= 2) {
      state.setup.tolerance_mm = value;
      update();
    }
  });
  input("title").addEventListener("input", () => {
    state.setup.title = input("title").value;
    update();
  });
  $("auto-title-button").addEventListener("click", () => {
    state.setup.title_position = null;
    renderTitlePlacement();
    update();
  });
  input("subtitle").addEventListener("input", () => {
    state.setup.subtitle = input("subtitle").value;
    update();
  });
  wireInfoButton("row-help-button", "row-help");
  $("save-project-button").addEventListener("click", () => void saveProject());
  input("project-name").addEventListener("input", () => {
    state.setup.project_name = input("project-name").value;
    update();
  });
  $("load-project-button").addEventListener("click", () => input("project-input").click());
  input("project-input").addEventListener("change", () => {
    const files = input("project-input").files;
    if (files !== null && files.length > 0) void openFiles(files);
    input("project-input").value = "";
  });
  wireInfoButton("reset-help-button", "reset-help");
  input("grow-plate").addEventListener("change", () => {
    state.setup.grow_plate = input("grow-plate").checked;
    update();
  });

  $("show-all-button").addEventListener("click", () => {
    state.setup.hidden = [];
    renderLabelTable();
    update();
  });
  $("hide-all-button").addEventListener("click", () => {
    state.setup.hidden = state.board === null ? [] : state.board.rows.flatMap((row) => row.lines.flat().map((pin) => pin.key));
    renderLabelTable();
    update();
  });
  $("reset-names-button").addEventListener("click", () => {
    state.setup.labels = {};
    renderLabelTable();
    update();
  });

  $("reset-rows-button").addEventListener("click", () => {
    if (state.board === null) return;
    state.setup.rows = {};
    renderRows();
    renderLabelTable();
    update();
  });

  $("reset-button").addEventListener("click", () => {
    if (state.board === null) return;
    if (!confirm("Set rows, openings, labels and options back to the defaults for this board?")) return;
    void openBoard(state.def !== null ? builtinSetup(state.def) : defaultSetup(FILE_BOARD));
  });

  $("download-button").addEventListener("click", () => {
    if (state.plate === null || state.board === null) return;
    const blob = new Blob([plateSvg(state.plate, state.board.name)], { type: "image/svg+xml" });
    downloadBlob(blob, `${plateFileBase(state.board.name, state.setup)}.svg`);
  });
}

// An (i) button opens and closes its help on click. Hovering only shows the same help as a tooltip.
function wireInfoButton(buttonId: string, helpId: string): void {
  const button = $(buttonId);
  const help = $(helpId);
  button.title = (help.innerText || help.textContent || "").replace(/\s+/g, " ").trim();
  button.addEventListener("click", (event) => {
    // The pin rows button sits in a <summary>: do not fold the panel.
    event.preventDefault();
    help.hidden = !help.hidden;
    button.setAttribute("aria-expanded", String(!help.hidden));
  });
}

// ----- dragging openings in the preview -----

function wirePreview(): void {
  const svg = $("preview") as unknown as SVGSVGElement;
  let drag: { id: string; corner: Corner | null; start: DOMPoint; box: Rect } | null = null;
  let titleDrag: { start: DOMPoint; center: { x: number; y: number } } | null = null;
  const SNAP_PX = 8;

  const toPlate = (event: PointerEvent): DOMPoint => {
    const matrix = svg.getScreenCTM();
    const point = new DOMPoint(event.clientX, event.clientY);
    return matrix === null ? point : point.matrixTransform(matrix.inverse());
  };

  svg.addEventListener("pointerdown", (event) => {
    const target = event.target as Element;
    if (target.hasAttribute("data-title") && state.plate?.title) {
      titleDrag = { start: toPlate(event), center: { ...state.plate.title.center } };
      svg.setPointerCapture(event.pointerId);
      event.preventDefault();
      return;
    }
    const corner = target.getAttribute("data-corner") as Corner | null;
    const id = corner !== null ? state.selected : target.getAttribute("data-opening");
    if (id === null || state.plate === null) {
      if (state.selected !== null && corner === null) selectOpening(null);
      return;
    }
    const opening = state.plate.openings.find((o) => o.id === id);
    if (opening === undefined) return;
    if (state.selected !== id) selectOpening(id);
    drag = { id, corner, start: toPlate(event), box: { ...opening.box } };
    svg.setPointerCapture(event.pointerId);
    event.preventDefault();
  });

  svg.addEventListener("pointermove", (event) => {
    if (titleDrag !== null) {
      const point = toPlate(event);
      const round = (v: number) => Math.round(v * 10) / 10;
      const center = { x: round(titleDrag.center.x + point.x - titleDrag.start.x), y: round(titleDrag.center.y + point.y - titleDrag.start.y) };
      // Snap the middle of the title to the board's centre lines. Alt turns snapping off.
      snapGuides = { x: null, y: null };
      if (!event.altKey && state.plate !== null) {
        const middle = rectCenter(boundsOf(state.plate.boardOutline)!);
        const reach = SNAP_PX / (svg.getScreenCTM()?.a ?? 1);
        if (Math.abs(center.x - middle.x) <= reach) center.x = snapGuides.x = middle.x;
        if (Math.abs(center.y - middle.y) <= reach) center.y = snapGuides.y = middle.y;
      }
      state.setup.title_position = unturnPoint(center, currentTurn());
      renderTitlePlacement();
      update();
      return;
    }
    if (drag === null) return;
    const point = toPlate(event);
    const dx = point.x - drag.start.x;
    const dy = point.y - drag.start.y;
    const b = drag.box;
    let box: Rect;
    if (drag.corner === null) {
      box = { left: b.left + dx, right: b.right + dx, top: b.top + dy, bottom: b.bottom + dy };
    } else {
      box = { ...b };
      if (drag.corner.includes("w")) box.left = Math.min(b.left + dx, b.right - 0.5);
      if (drag.corner.includes("e")) box.right = Math.max(b.right + dx, b.left + 0.5);
      if (drag.corner.includes("n")) box.top = Math.min(b.top + dy, b.bottom - 0.5);
      if (drag.corner.includes("s")) box.bottom = Math.max(b.bottom + dy, b.top + 0.5);
    }
    const round = (v: number) => Math.round(v * 10) / 10;
    setOpeningBox(drag.id, { left: round(box.left), top: round(box.top), right: round(box.right), bottom: round(box.bottom) });
    update();
  });

  const endDrag = () => {
    if (titleDrag !== null) {
      titleDrag = null;
      snapGuides = null;
      update();
    }
    if (drag !== null) {
      drag = null;
      renderOpeningEditor();
    }
  };
  svg.addEventListener("pointerup", endDrag);
  svg.addEventListener("pointercancel", endDrag);
}
