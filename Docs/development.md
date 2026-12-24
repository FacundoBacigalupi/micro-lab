# Development

Requires Node.js 22 or later.

```bash
npm start         # install, build if needed, serve and open (what users run)
npm install
npm run dev       # dev server
npm test          # Vitest (says up front when arduino-cli or a core is missing and the compiling tests are skipped)
npm run build     # type check and build to dist/
npm run preview   # serve the build
```

## Starting it for other people

`scripts/start.mjs` is behind `npm start`, `start.bat`, `start.sh` and `start.command`. It installs the dependencies if `node_modules` is missing, offers `arduino-cli` (`winget` on Windows, `brew` on macOS, the official `install.sh` into `~/.local/bin` elsewhere) and the `arduino:avr` core with the libraries when they are missing (asking first, saying where it goes, and never when there is no terminal to answer), builds when `src/`, `public/`, `index.html` or the config are newer than `dist/`, and serves it with `vite preview`, which also answers `/api/compile`. A "no" is remembered in `.micro-lab-no-compiler`. The shell launchers keep LF endings through `.gitattributes`.

## Tests

`tests/editor.test.ts` covers the editor's text helpers (finding, indenting, reading compiler errors). `tests/engine.test.ts` covers the adder and ALU over all inputs, the memories, the counter, oscillation, state kept across rebuilds and the router going around a part. The editor has no automated tests: try interface changes in a browser.

## Adding a gate

1. Add its name to `GateType` in `types.ts` and its function to `GATES` in `parts.ts`.
2. Add its shape to `gateShape` and its type to `BUILTINS` in `draw.ts`.

## Adding a part

A part that only listens to its pins (a screen, a servo, a motor) is a class in `src/engine/` with `step(inputs, time)`, which the simulator calls with the level of each input pin whenever the circuit settles. One with outputs of its own (a shift register, a sensor that answers) also has `levels(time)`, the level of each output pin, and may have `nextChange(time)`, the time of its next change when it does something by itself (a pulse that ends): the simulator puts those levels on the pins, and stops there while it advances time. Then:

1. Add the type to `BuiltinType` (`types.ts`), its pin names to `pinsOf` (`parts.ts`) and the class to `DEVICES` (and to `Device`) in `simulator.ts`. An input that nothing is wired to reads low; if the part needs it high, say so in `stepDevices`.
   A part you press (an encoder, a keypad) takes `press(mask)` and, if it turns, a method of its own, both reached through `Simulator.press` and `Simulator.turn`; its input pins are read as levels, and a column that must be known to be driven low and not merely low goes through `released` in `stepDevices`, as the keypad does.
2. In `draw.ts` add it to `BUILTINS`, and draw it: an integrated circuit with named pins only needs its name in `IC_TITLES`; anything else needs a size, the pin positions and a branch in `drawPart`. What the drawing shows besides the pins (an angle, a text) goes through `Extra` and `extraOf` in `main.ts`.
3. Put its name in both languages in `i18n.ts`, and the type in the list of parts of an extension in `src/ui/extensions.ts` (the peripherals one, usually).
4. Add an example (see below, with a sketch for the Uno in `sketches/` and `npm run sketches -- name`), a test in `tests/parts.test.ts` for the class and for the example, and a paragraph in [usage](usage.md).

## Adding a microcontroller

See «Adding a microcontroller» in [architecture](architecture.md). `src/engine/attiny.ts` is a short worked case: the model, an emulator on top of `avr8js` with its own port and timer addresses, and hand-assembled programs. Check a new chip with such programs first (a test in `tests/engine.test.ts` per behaviour), and say in the [TODO](../TODO.md) what a real compiler has not confirmed. If compiling for it needs another `arduino-cli` core, add it to `scripts/install-core.mjs`, which (`scripts/cores.mjs`) must show what it downloads and ask first; the page asks the same through `/api/core` when compiling finds the core missing.

## The Pico fast path

`tests/pico-io.test.ts` runs two chips on the same random accesses (the SIO, pin control, pads, UART, timer, aliases, odd offsets, pin inputs, clock ticks), one through the library and one through the lean models in `pico-io.ts`, and compares every read, register, interrupt and pin callback with its time; to extend a model, add its addresses there and break it on purpose to see the test fail. The quiet accesses are tested there too: they must call no listener and touch no clock, and one that refuses must have changed nothing. `tests/pico-fast.test.ts` compares the full decoder, the tables and the compiled blocks on random programs cut into random slices, with flash writes, self-modifying code and timer interrupts, on a loop made of short chained blocks with an alarm every few microseconds, and on slices that end one cycle after the last so that the end falls on every instruction of a chain; `tests/engine.test.ts` compares pin-change times of the Thumb blink and the compiled examples. `npm run` has no script for the benchmark: `node scripts/bench-pico.mjs [--baseline <other checkout>] [--rounds N] [--only compute|digitalWrite|uart|"thumb blink"]` compiles three sketches (cached in the temp folder; needs `arduino-cli` with the Pico core), bundles each checkout with `vite build` (the dev loader makes the loop slower) (after a warm-up of 1.5 s of CPU: the engine optimises the code while it runs, and the steady state can be twice as fast as the first second) and prints the median (and the best) speed of interleaved rounds as multiples of real time (x1 is real time) and the ratio new over old. The pico-fast tests also cover peripheral accesses in the middle of a chain, interrupts after a peripheral write, critical sections (CPSID/CPSIE, MSR) and code that lives in and is patched in the RAM. To measure speed otherwise, compare simulated time with CPU time (`process.cpuUsage`) over several interleaved runs and take the median: on a loaded machine single runs vary by half.

## Adding an example

In `examples.ts`, list each part with what feeds its inputs; the layout is automatic. Use `place` to position the parts by hand, add the chip to `EXAMPLES`, its name in both languages to `i18n.ts` and a test. Every example also explains itself: add its lines, in both languages, to `NOTES` in `src/engine/notes.ts` (one line per note, about 100 characters at most); they are placed above the circuit and a test fails if an example has none. Beside the parts, `CALLOUTS` and `GROUPS` in `src/engine/annotations.ts` hold the short notes that point at a part (`id`) or a pin (`id:PIN`, by the name the part draws) or several pins at once (`id:D11,D12`: a bracket is drawn beside them and the arrow ends on it; they should be next to each other and on the same side), and the frames around groups of parts; they carry no position, since `annotate` in `src/ui/annotate.ts` spreads the example out and puts each note on the closest free spot that keeps off the wires and other arrows (the arrow leaves from the edge of the note nearest to its target), and `tests/annotations.test.ts` checks that nothing overlaps and every target exists. An example should open at 50 % or more of zoom in a 1400 × 900 window (the board is 1149 × 798 px, and the zoom is the smaller of 1069 / width and 718 / height of the whole drawing, notes and callouts included): the big ones stay under that size by putting repeated blocks in chips (`ex-mux-8` reads a bit of the program memory in `ex-cpu-ram`, `ex-cpu-pc`, `ex-cpu-control` and `ex-cpu-operands` hold its counter, control and adder inputs) and by carrying few callouts.

Some sketches include libraries (U8g2, Adafruit GFX and SSD1327, Servo, LiquidCrystal, and DHT sensor library with Adafruit Unified Sensor for the DHT11): to recompile them with `npm run sketches` install them first with `arduino-cli lib install`; the compiled hex in `sketches.json` is enough to run the examples.

## Checking the editor in a browser

`npm run check:editor` (with `npm run dev` running) opens the page in headless Edge, places a gate and a note, points the note at a pin, frames the selection, resizes the frame with its grip removes the arrow, copies, pastes, duplicates and cuts parts, makes a circuit from the selection, and walks the side panel with the arrow keys. It then starts again with nothing saved and tries every item of the File, Edit, View, Simulation and Help menus (including the submenus and the settings they store), the keyboard shortcuts, opening an example chip from the panel and entering a chip on the board, and touch (dragging a part, pulling a wire, tapping a switch, tapping the bare board, a long press for the menu and a two-finger pinch). Then come the menu of a wire (insert a gate, delete) and of the tabs, the pulses of a clock (moving without the board being drawn, also in the second pane), dragging a chip from the panel onto the board, the code editor (typing, colours, indentation, line numbers, Shift+Tab, find and replace, error lines marked, compiling with faked answers so that the page asking before it installs a missing core is tried, and with the real `arduino-cli` when there is one), the serial monitor of an example (baud rate, pause, save, line ending), Enter on an entry of the panel and the selection kept by each tab. It prints PASS or FAIL for each step, and SKIP (counted in a line at the end) for a step that needs `arduino-cli` or a core that is not installed. Set `EDGE` to the browser's path if it is not in the usual place; `CHECK_URL` to test another copy of the page (for example a `vite preview` of a build, which does not reload when someone edits a file); and `CHECK_SLOW` (2 by default) to stretch every pause on a busy machine. It covers only those steps.
