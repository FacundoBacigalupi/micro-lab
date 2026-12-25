# Making your own extensions

An extension is a pack that adds a list to the «Examples» of the side panel. Today it carries **circuits**: the chips you built, ready for someone else to place or open. It is a plain `.json` file with no code in it, so installing one cannot run anything on your machine.

That is the kind of extension you can share as a file. The panels designed on a keypad (a piano, a game pad) go in it with the circuits that use them. New kinds of parts, another microcontroller or another compiler need code: everyone runs this app on their own machine, so you add them to your own copy, as described in [Extensions with code](#extensions-with-code-for-your-own-copy) at the end. The hosted preview on GitHub Pages has no server and no compiler, so those extensions only exist on a machine that runs the app.

## Make one in five steps

1. **Build and save your circuits.** Each circuit you save lands in «My circuits» and can use the others as chips. Put them in folders: **each folder becomes a list** inside your extension. Circuits outside any folder go in a list named like the extension.
2. **Check them.** Place each one in an empty board and try it, because the chips are shared as they are.
3. **Export.** «File → Export my circuits as an extension…», write a name (for example «Memory pack») and save the file, which is called `memory-pack.micro-lab-extension.json`.
4. **Try it as someone else would.** Open «View → Extensions» (Ctrl+Shift+X), then «Add from a file…» and pick the file. It shows up as «From a file», with its lists in «Examples». Turn it off or remove it from the same window.
5. **Share it.** Send the file. Whoever receives it follows step 4.

Every circuit you have saved goes into the file, so before exporting move out of «My circuits» what you do not want to share, or export from a clean browser profile.

## What happens when it is installed

- Its circuits get a name of their own, `ex-x.<extension id>.<original id>`, so they never mix with yours; the circuits inside them that use each other are rewired to the new names.
- Installing a file with the same id again **replaces** the earlier version, so you can send updates.
- Removing the extension takes its circuits out of the panel. A circuit that was already placed in a board of yours stays there but shows as «deleted chip», so keep a copy first (open it, then «Save as…») if you want it.

## The file

```json
{
  "format": "micro-lab-extension",
  "version": 1,
  "id": "memory-pack",
  "name": "Memory pack",
  "description": "Latches and registers.",
  "groups": [
    {
      "title": "Latches",
      "chips": [
        { "id": "latch", "name": "My latch", "circuit": { "parts": [], "wires": [] } }
      ]
    }
  ]
}
```

- `id`: lower case letters, digits and dashes, up to 40.
- `name` and `description`: shown as they are (they are not translated).
- `groups[].title`: the title of a list. `groups[].chips[]`: a chip is the same thing the library exports, with its own `id` inside the file, a `name`, a `circuit` and, if it needs a fixed pin order, `ports`.
- A circuit can use another chip of the same file as `"chip:<its id>"` and any built-in part or example.

You can write one by hand, but exporting is easier: it is the same format.

## Keeping them somewhere

Installed extensions live in the browser, like the rest of what you save (key `micro-lab.user-extensions`). Another browser or another machine needs the file again.

## Extensions with code, for your own copy

Nobody installs code from a file: you change your own copy of the app (a clone or a fork), and you share your changes as a branch, a fork or a patch. The app is plain TypeScript and Vite, with no framework: `npm run dev` shows what you change at once and `npm test` and `npm run build` check it. Read [architecture](architecture.md) and [development](development.md) first. The three things you may want to add, from the smallest to the largest, are a part, a microcontroller and a way to compile for it.

### 1. A new part

A part is «something with pins». The simplest ones only listen to their input pins and show something, as the buzzer does. Follow `buzzer` through the code:

1. **The model** (`src/engine/buzzer.ts`): a class with `step(inputs: number[], time: number)`, called whenever the pins it listens to change (`time` is simulated time in ms), and any method the drawing needs (`pitch(now)`). It must not use the DOM or browser timers: anything that changes by itself is computed from `time`, because time is simulated and moves only through `Simulator.advance`.
2. **Its pins** (`src/engine/parts.ts`): add a `case` to the function that lists the inputs and outputs of each type (`{ inputs: ['SIG'], outputs: [] }`). Inputs are wired from a signal into the part and outputs go the other way. Wires store the **index** of the pin, so once circuits use your part never reorder or remove its pins; new ones go at the end.
3. **Its type** (`src/engine/types.ts`, `BuiltinType`) and the list `BUILTINS` in `src/ui/draw.ts`.
4. **The simulator** (`src/engine/simulator.ts`): add the class to `DEVICES`, to the `Device` type and to the list of types handled in `build`. From then on the simulator creates one for each part, calls `step` and keeps it alive when the circuit is edited.
5. **The drawing** (`src/ui/draw.ts`): its size, where each pin sits (on multiples of 10 px, the router needs it), and its SVG. A part that shows its state asks for it in `main.ts` (search for `part.type === 'buzzer'`).
6. **Names and extension**: the name of the type in both languages in `src/ui/i18n.ts` (the key is the type), and its type in the `parts` list of an extension in `src/ui/extensions.ts` (or a new entry, with its own name and description in `i18n.ts`), so that the person can turn it on or off.
7. **An example and a test**: see «Adding an example» in [development](development.md). The test builds a `Simulator` with your part and checks what it did.

Parts that **talk on a bus** (I²C, SPI) do not read their pins: the microcontroller emulator delivers the bytes. Implement `I2cDevice` (`src/engine/i2c.ts`) or `SpiDevice` (`src/engine/spi.ts`) and look at `thermo.ts` (I²C) and `eeprom.ts` (SPI), and at `attachBuses` in the simulator, which hands the devices wired to the bus pins of a chip to its emulator.

### 2. A new microcontroller

A chip is an emulator plus a description (`McuModel` in `src/engine/mcu.ts`). The emulator can be anything that runs a program in steps: this app uses `avr8js` for the AVR chips and `rp2040js` for the Pico. A third runtime dependency has to be justified (the project keeps them to two); if the emulator you want is not on npm, put it under `src/engine/` instead.

1. **The emulator**, an object that follows `Mcu`: `run(until)` advances to a simulated instant, `drive(pin, external)` says what level the chip puts on a pin given what the circuit puts on it, `setAnalog`, `send` and `serial`, and `onChange` is called when a pin moves so that the circuit follows it at that instant. `src/engine/attiny.ts` is the shortest complete case.
2. **The model**: its digital and analog pins, where each is drawn (`place`) and its name, its bus pins (`i2c`, `spi`), its built-in programs and a default sketch. The lists of pins are what the saved wires point to by index: choose them carefully and never change them afterwards.
3. Add the model to `MODELS` in `src/engine/models.ts`, its type to `BuiltinType`, `BUILTINS` and `extensions.ts`, and its drawing as for any part.
4. **Tests**: first with small hand-assembled programs (see `ATTINY_PROGRAMS`), one test for each behaviour, and then with a compiled sketch, if you have a compiler.

### 3. A compiler for it

Compiling is the only thing that needs a server: `server/compile.ts` answers `POST /api/compile` and `POST /api/core` on the machine that runs the app (it listens only on this machine, because compiling runs other people's code through gcc: keep it that way. The server also checks the address of the connection, not only the headers).

**Sketches from other people are a risk.** gcc opens any file a sketch names (`#include`, `#line`, `__has_include`, `#pragma GCC dependency`, `#embed`) and the assembler any file `.incbin` or `.include` names. On Windows a network path such as `//host/share/x.h` makes the machine open a connection to that host and send its credentials (NTLM), so a sketch can leak a hash or read a file just by being compiled. `server/source-filter.ts` tries to prevent it, and it is a **best-effort filter, not a guarantee**: it reads the sketch like the preprocessor does (spliced lines, comments, literals, digraphs, a BOM) and allows `#include` only with a written-out plain name (`<Wire.h>`, `"local.h"`, `<avr/pgmspace.h>`: no drive, root, `//`, `..` or `:`), refuses `#include_next`, `#embed`, `#line` with a file, `__has_include` with anything else, `.incbin`/`.include`/assembler macros in any string (so a string that merely contains the word `incbin` is refused too), `asm` whose template is not written out as literals, and `##`. Macros and stringizing can still build text it does not follow, and gcc has no option that stops it reading outside the sketch, core and library folders (`-nostdinc` would break the cores), so no robust second layer exists. **Read a sketch before compiling it** when it comes from someone you do not trust; do not compile sketches from strangers on a Windows machine whose credentials matter. Add a test to `tests/source-filter.test.ts` for each form you find that gets through. A sketch may be up to 100,000 bytes (the body of the request may be four times that: JSON escapes make it longer); a longer one is answered with 413. The page sends the source and the type of the chip, the server looks the type up in `BOARDS` (in `scripts/cores.mjs`: title, `fqbn` and image kind of each chip; it is kept in step with `MODELS` by hand, because `vite.config.ts` imports the server and must not pull in `src/engine`, and `tests/boards.test.ts` fails when they differ) and returns `{ hex }` (Intel hex, `image: 'hex'`) or `{ bin }` (a flash image in base64, `image: 'bin'`) or `{ error }`.

- **A chip that `arduino-cli` can build.** Set its `fqbn` in the model **and** add the same `title`, `fqbn` and `image` to `BOARDS` in `scripts/cores.mjs`: the server reads `BOARDS` and `tests/boards.test.ts` fails when the two differ (`arduino-cli board listall` shows the fqbn of a board). If it needs a board package that is not part of Arduino's own list, add it to `CORES` in `scripts/cores.mjs`: the title, the core (`vendor:arch`), the address of its package index, a note saying who publishes it and a size. The page then asks before installing it, saying what it is, the address it adds and the folder it goes to, and the server installs it only after the person says yes (`/api/core`); `npm run core -- <type>` does the same from a terminal. Never install anything without that question.
- **Libraries** a sketch needs are installed with `arduino-cli lib install <name>`; add them to the step in `scripts/start.mjs` that offers them.
- **Another compiler** (a C toolchain, `cc65`, a Rust target, `platformio`…). Add a branch to `compile` in `server/compile.ts` that runs it on the source in a temporary folder (as the function does for `arduino-cli`: write the file, run with a timeout, read the output, remove the folder) and returns the same `{ hex }`, `{ bin }` or `{ error }`; send it only to the models that ask for it (a new field in `McuModel` such as `compiler: 'cc65'`). The error text must be the compiler's own, with the temporary paths taken out, as the existing code does. If the program is not installed, answer with a message that says what to install and how, and add an offer like `CORES` has, so that the page can ask. `start.mjs` should offer it the same way and remember a «no».
- **No compiler at all.** A chip can run only programs that come with the app (built-in programs, `.hex` files the person loads, or sketches compiled beforehand with `npm run sketches`, which write `src/engine/sketches.json`): the examples then work with no server, as they do on the hosted preview.

### 4. Connecting it all

The order that keeps every step testable: part or chip first (with tests and an example that uses a program that needs no compiler), then the compiler. Before sharing it:

1. `npm test` and `npm run build` pass, and you tried the change in a browser (`npm run dev`; `npm run check:editor` drives the editor in headless Edge).
2. Every text is in both languages, the example explains itself (`NOTES`, `CALLOUTS`) and the docs say what it does and what it does not ([limitations](limitations.md)).
3. Circuits saved by other people still load: do not reorder pins or rename types.
4. Share it as a branch or a fork of the repository, or as a patch (`git format-patch`). Whoever wants it pulls the changes into their own copy, runs `npm start` and finds the part or chip under «View → Extensions».
