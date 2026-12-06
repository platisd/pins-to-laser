# pins-to-laser

Board in. Labels on. Cut. 🪵

![pins-to-laser with an Arduino Uno R3 plate](docs/screenshot.png)

## What?

`pins-to-laser` makes a laser-ready file for a **pinout plate**: a thin wooden lid that sits on top of a development board (Arduino, ESP32 and similar) and shows the name of every pin, engraved next to it.

It runs fully in the browser: **https://platisd.github.io/pins-to-laser/**<br>
Your files never leave your computer. There is no server.

You get one SVG file, at real size in millimetres, with three layers, in the order to run them:

| Layer           | Colour | What it is                                                              |
| --------------- | ------ | ----------------------------------------------------------------------- |
| **Engrave**     | black  | Filled shapes: the pin labels, the lines from labels to pins, the title |
| **Cut inner**   | blue   | Thin lines, no fill: the slots for the pins, the openings inside        |
| **Cut outline** | red    | Thin lines, no fill: the plate outline, with any notches in it          |

The plate has one long slot per pin row, not one hole per pin (small holes burn and close up in wood):

- **Narrow slot (pins)**: on boards with pins pointing down (Nano, ESP32 dev boards on a breadboard), a narrow slot drops over the pin tops that stick up through the board. This holds the plate in place.
- **Wide slot (sockets)**: on boards with sockets on top (Arduino Uno, Mega), a wide slot fits around the socket rows, so you can still plug in wires.

Openings let tall parts through: USB and power plugs, buttons, LEDs.

## Why?

You want to see where each wire goes while wiring, or remember what is connected where on a finished project.
The names printed on a board are tiny, often hidden under the wires, and sometimes only on the bottom side.
Even worse, you start labelling your wires with tape, the glue comes off and the wires get mixed up.<br>
A plate puts big, readable names right next to the pins, and you can write your own names on it ("LED", "BTN", "PUMP").

## How?

1. Open the page.
2. Pick a board: **Arduino Uno R3**, **Arduino Mega 2560** or **ESP32-DevKitC**. Or drop your own KiCad file on the page (see below).
3. Check what was found. For each pin row choose **Narrow slot (pins)**, **Wide slot (sockets)**, **Cut out** or **Off** (the **i** button explains them). Turn openings on or off. Click an opening in the preview to move it or change its size, or add your own.
4. Edit the labels. Type your own name for any pin. Untick the pins you do not use: their labels are not engraved, and the other labels get bigger. The slots stay the same.
5. Change the options if you want: text size (automatic by default), tolerance (extra room around slots and openings, 0.2 mm per side by default), a title and a smaller subtitle under it. Drag the title in the preview to put it where you want; it snaps to the middle of the board (hold Alt to stop that), and turns red if it lands on an opening or the edge.
6. Click **Download SVG**.

The preview updates after every change. Warnings show when a label is too long for its space, or when text gets too small to engrave clearly.<br>
The page remembers your setup, and the page address holds it too, so you can bookmark or share it.
(A link only works for others with a built-in board: a KiCad file you loaded stays in your own browser.)

**Save project** downloads one `.zip` file with everything: your setup, the KiCad files of your own board, and the plate SVG.
It is named after the board, title and subtitle (e.g. `arduino-uno-r3-plant-watering-pinout-plate.zip`), unless you type your own **Project name**. The SVG gets the same name, inside the zip and when you download it on its own.
Open it again with **Load project**, or drop it on the page, on any computer.

In your laser software (e.g. Creality Falcon Design Space): set the black shapes to **engrave** ("fill" in Design Space), and the blue and red lines to **cut**.
The speed and power for your material are set there, not here.
Run the layers in the order above: engrave, then cut the blue inner shapes, then cut the red outline last.
Once the outline is cut the plate can move, and anything cut after that lands in the wrong place.

### Labels

All labels on a plate have the same size. With automatic size, the tool picks the biggest size at which every label fits next to its pin, between 1.5 mm and 4 mm high.
When you hide most labels, pins that sit side by side can still keep the text small. Then the tool moves those labels apart into free space and engraves a thin line from each label to a small dot next to its pin.

### Your own board

The tool reads KiCad 6 or newer files:

- a board design (`.kicad_pcb`), or
- a footprint (`.kicad_mod`), with its symbol file (`.kicad_sym`) for the pin names. Drop both files at once.
- a `.zip` file with the KiCad files inside, as open source boards are often shared. The tool takes the board design from it, or else the footprint and its symbol files. Schematics, project files and KiCad backups in the zip are ignored.

It finds the outline (the Edge.Cuts layer, or the footprint's outer drawing), the pin rows (through-hole pads in a straight line with equal spacing), the pin names (net names, then symbol pin names, then pad numbers) and, in a board design, openings for connectors, buttons, LEDs and antennas. Tall parts (DIP chips, HC49 crystals, electrolytic capacitors) are listed as openings too, switched off: turn one on if the plate does not sit flat over it.
If the board was drawn from the bottom side, use **Mirror**.

Where to find KiCad files for common boards:

| Boards                                                                    | Where                                                                                                                                                           |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Arduino Uno R3, Uno R4, Leonardo, Micro, Nano, Mega 2560                  | [KiCad-Arduino-Boards](https://github.com/sabogalc/KiCad-Arduino-Boards) by sabogalc (the `.kicad_pcb` file in each project folder)                             |
| Espressif dev kits (ESP32-DevKitC, ESP32-S3-DevKitC, ESP32-C3-DevKitM, …) | [Espressif KiCad libraries](https://github.com/espressif/kicad-libraries): footprint in `footprints/Espressif.pretty`, symbols in `symbols/Espressif.kicad_sym` |
| Some modules (for example the Arduino Nano)                               | The `Module` footprint library and the `MCU_Module` symbol library that come with KiCad                                                                         |
| Boards with Eagle, Altium or other files                                  | Open them in KiCad (**File > Import**) and save as a KiCad board                                                                                                |

Cheap look-alike boards can have a different size from the original. Print the SVG on paper first and hold it on your board.

### Built-in boards

| Board             | Source                                                                    | Notes                                                                                                           |
| ----------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Arduino Uno R3    | [KiCad-Arduino-Boards](https://github.com/sabogalc/KiCad-Arduino-Boards)  | Wide slots. The USB, power and reset openings fit the original plugs (the KiCad files use USB-C).               |
| Arduino Mega 2560 | [KiCad-Arduino-Boards](https://github.com/sabogalc/KiCad-Arduino-Boards)  | Same as the Uno. The double row at the end gets one wide slot, with its labels in two columns.                  |
| ESP32-DevKitC     | [Espressif KiCad libraries](https://github.com/espressif/kicad-libraries) | Narrow slots. Fits the official ESP32-DevKitC V4. Look-alike boards such as the 30-pin "DevKit V1" may not fit. |

A few labels start hidden, where they repeat other pins and have no room next to them: SDA and SCL on the Uno and Mega top row (same pins as A4/A5 and D20/D21), the extra 5V and GND pins of the Mega double row, and the six ESP32 pins that go to the flash memory chip.

### Software

- A recent desktop browser
- `pins-to-laser` code (this [repository](https://github.com/platisd/pins-to-laser))
- Libraries:
  - [opentype.js](https://github.com/opentypejs/opentype.js) to turn the label text into outlines
  - [polygon-clipping](https://github.com/mfogel/polygon-clipping) to cut openings into the plate outline
  - [JSZip](https://stuk.github.io/jszip/) to read `.zip` files

### Hardware

- A laser cutter (e.g. Creality Falcon)
- Thin plywood or card (e.g. 3 mm or 1.5 mm plywood)

## Development

```sh
npm ci
npm run dev       # page at http://127.0.0.1:5173
npm test          # checks for the KiCad reader, the plate and the SVG
npm run test:ui   # checks in a real browser (needs Chrome)
npm run build     # static site in dist/
```

Every push to `main` runs the tests and publishes the page to GitHub Pages (`.github/workflows/pages.yml`).

| Where                  | What is in it                                                                           |
| ---------------------- | --------------------------------------------------------------------------------------- |
| `src/kicad.ts`         | Reads KiCad files into a simple board description (outline, pin rows, openings)         |
| `src/builtinBoards.ts` | The built-in boards: pin names as printed on the board, openings for the original plugs |
| `src/plate.ts`         | Turns the board description and your choices into slots, openings and the outline       |
| `src/layout.ts`        | Picks the text size and places the labels                                               |
| `src/svg.ts`           | Writes the SVG file                                                                     |
| `public/boards`        | Copies of the built-in board files, so the page does not depend on other sites          |

To add a built-in board: put its KiCad files in `public/boards` and add an entry to `BUILTIN_BOARDS` in `src/builtinBoards.ts`.

## Credits

- Arduino Uno R3 and Mega 2560 board files: [KiCad-Arduino-Boards](https://github.com/sabogalc/KiCad-Arduino-Boards) by **sabogalc** (WTFPL).
- ESP32-DevKitC footprint and symbol: [Espressif KiCad libraries](https://github.com/espressif/kicad-libraries) by **Espressif** (CC-BY-SA 4.0 with the KiCad library exception, see `public/boards/espressif/LICENSE.md`). The symbol file holds only the ESP32-DevKitC symbol, cut out of `Espressif.kicad_sym`.
- Positions of the original Arduino USB-B plug, power plug and reset button: the official Arduino board files (UNO-TH_Rev3e, MEGA2560_Rev3e). Position of the ESP32-DevKitC plug and buttons: Espressif's ESP32-DevKitC V4 dimension drawing.
- Font: [Barlow Semi Condensed Bold](https://github.com/jpt/barlow) by The Barlow Project Authors (SIL Open Font License, see `public/fonts/OFL.txt`).

The code is under the MIT licence (see `LICENSE`). The board files and the font keep their own licences.
