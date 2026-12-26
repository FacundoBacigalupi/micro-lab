# Architecture

| File | Contents |
|---|---|
| `src/engine/types.ts` | `Circuit` (parts and wires) and `ChipDef` |
| `src/engine/parts.ts` | Gate functions, pins of each part, chip ports |
| `src/engine/simulator.ts` | Flattening and signal propagation |
| `src/engine/examples.ts` | Built-in library and its layout |
| `server/compile.ts` | `/api/compile` and `/api/core` (installing a missing core, after the page asked), on the dev server and on `vite preview`, calling `arduino-cli` (at most 3 compiles run at once and 8 more wait; past that the answer says too many sketches are compiling) |
| `server/build-cache.ts` | Prunes the build folders arduino-cli leaves, one per compile (`%LOCALAPPDATA%\arduino\sketches`, `~/Library/Caches/arduino/sketches` or `~/.cache/arduino/sketches`, and `<tmp>/arduino/sketches` for older versions): only folders named as 32 upper-case hex digits that hold arduino-cli's own markers, the newest 200 kept (`KEEP_BUILDS`), never one used in the last 15 minutes, at most once in 5 minutes and after a compile (called from `vite.config.ts`, so the tests that call `compile` do not touch the real folder) |
| `compiler/` | The recipe that builds that compiler from the sources of GCC and binutils (`build.sh`, run by `.github/workflows/compiler.yml`) and a test of the result (`try.mjs`) |
| `server/browser-compiler.ts` | Serves `.compiler` (made by `scripts/browser-compiler.mjs`, with `scripts/pico-pack.mjs` for the Pico) at `/compiler/`, on the local server only |
| `src/ui/code.ts` | Default sketch and the compile request: in the page when `/compiler/info.json` is there, otherwise (or for a missing library) to `/api/compile` |
| `src/ui/browser-compiler.ts`, `src/ui/compile-worker.ts` | The compiler inside the page: a worker that runs `cc1plus`, `avr-as`, `avr-ld` and `avr-objcopy` (or the ones for ARM, for the Pico) as WebAssembly, each in a new instance with its own files in memory; it is ended after 60 s or a fault |
| `src/ui/sketch-build.ts` | What arduino-cli does around the compiler: declaring the functions of the sketch, and measuring the program |
| `src/engine/mcu.ts` | What a microcontroller is: the `Mcu` an emulator offers and the `McuModel` that describes its pins, drawing and compiler target |
| `src/engine/models.ts` | The list of known models (`MODELS`) and `modelOf(type)` |
| `src/engine/arduino.ts` | The Arduino Uno model and its emulator, on top of avr8js |
| `src/engine/debugger.ts` | The debugger of a board: stops the program when it comes to a line of the sketch, goes on line by line and writes out the variables. It works on anything that is a `Stoppable`; `avr-fast.ts` is one (the instructions that start a line are swapped for a `Stop` while there are breakpoints, so the rest cost nothing more) and `pico-fast.ts` another (they are marked `HALT` when decoded, and no compiled block goes through them). |
| `scripts/debug-info.mjs` | Reads the DWARF information of the compiled ELF file: which instructions start each line of the `.ino` and where its variables are. It reads DWARF 2 to 4; the ARM compiler is asked for version 4 (`compileArgs` in `scripts/cores.mjs`), which does not change the program. Used by the compile server and by `npm run sketches`, which stores it with each example. |
| `src/engine/avr-fast.ts` | Runs the program of the Uno and the ATtiny85: each word of the flash is decoded once into a small number and its operands, instead of finding what it is with the chain of comparisons of avr8js every time. The peripherals, the events and the uncommon instructions are still those of avr8js, and the result is the same (registers, flags, cycles, instant of each interrupt). Measured on a loaded machine, without drawing: 1.5 to 2.7 times faster, depending on the sketch |
| `src/engine/pico-chip.ts`, `pico-fast.ts`, `pico-blocks.ts`, `pico-ops.ts`, `pico-io.ts` | The Pico on top of rp2040js. `pico-fast.ts` runs the Thumb code of the flash without the library decoder: instructions decoded once into tables, hot code compiled by `pico-blocks.ts` into JavaScript blocks (registers and flags in locals, exact cycle budget, a careful variant near alarms and interrupts). A block that ends at a known place or at a return calls the block already compiled there (with the cycles used so far, up to 48 deep, so the dispatch loop is skipped). A block goes on after an access to the SIO or a peripheral (the clock is brought up to the instruction first, by the same sum as the full decoder (the times are bit-identical when one CPU cycle is a whole number of nanoseconds, as at 125 and 200 MHz; at other clocks, such as 133 or 12 MHz, they agree to within floating-point rounding), then `pico-io.ts` does the access, and when it is one that no listener or interrupt can see (`quietRead`/`quietWrite`) nothing else is recomputed: lean models of the SIO pins, spin locks and divider, the control and pad registers of the pins, the UART data and flags and the timer counter, which change the same fields of the library's objects and call the same pin listeners in the same order, and hand everything else to the library; the interrupt check of the core is only repeated by the full decoder when something could be taken; and the block stops only if an interrupt is pending, the clock frequency changed or the program was written). Code in the RAM (as arduino-pico puts `Serial1` and its handlers) and interrupt handlers run in it too, with CPSID/CPSIE, MRS/MSR of PRIMASK and IPSR, the barriers, SEV and YIELD; a store into decoded code drops the tables. Unusual forms take the long way. `blx lr` jumps to the old LR as the hardware does (the library writes LR first and falls through, so `pico-chip.ts` mends that one instruction in the full decoder: the only place where the chip does not follow the library), an output pin reads back the level it drives (GPIO_IN reflects the pad), and an exception return clears the low bit of the program counter. The inter-core FIFO of the SIO is not modelled; the write to FIFO_ST (offset 0x50) that the runtime makes at start is ignored in `pico-chip.ts` so the library does not report it |
| `src/engine/programs.ts` | Built-in programs and the HEX reader |
| `src/engine/matrix.ts`, `lcd.ts`, `servo.ts` | Devices that only listen to their pins |
| `src/engine/shift595.ts` | The 74HC595: a device with outputs of its own (see «Adding a part» in [development](development.md)) |
| `sketches/`, `src/engine/sketches.json` | Sketches of the examples and their compiled form |
| `src/engine/analyzer.ts` | History of the probed signals |
| `src/ui/waves.ts` | SVG of the waveforms |
| `src/ui/draw.ts` | SVG of each part and pin positions |
| `src/ui/router.ts` | Wire routing |
| `src/ui/i18n.ts` | Spanish and English texts |
| `src/ui/theme.ts` | Dark and light theme |
| `src/ui/store.ts` | Library, board draft, export and import |
| `src/main.ts` | Editor state, input handling and rendering |

## Simulation

The simulator flattens the circuit, chips included, into gates and signals. Chip boundaries are aliases, so they add no delay. A part inside a chip is addressed by path, such as `partId/innerId`, which is also how the live inside view reads values.

The look of a keypad (`Part.panel`, in `src/engine/panel.ts`) is only a drawing: each key says which of the sixteen of the matrix it is, and the simulator does not know about it. `src/ui/panel.ts` is the window that edits it.

A change queues the gates that read the signal, and they are evaluated one at a time until the queue is empty. With a delay, a gate plans its change and a newer plan replaces it (a short pulse is lost), while a wire is an element that delivers every change later, in order. At start the circuit settles with no delay and in the same order whatever the delays, so memories power on in the same state. A clock with `paced` (those of the examples) takes the longest path plus 10 % as its half period when that is more than its own. Evaluating in sequence lets latches settle instead of flipping forever. A loop that never settles stops at a step limit and is reported as oscillating.

What a memory holds at power-on depends on the order of its gates. The latch examples list the inverted gate first so that Q starts at 0.

When the circuit is edited, a new simulator takes the signal values of the previous one, so memories keep their content.

## Time

`Simulator.advance(ms)` moves simulated time forward and flips the clocks at their exact instants; gates take no time. The page advances it once per animation frame, and the analyzer samples the probes after every flip.

## Arduino

A microcontroller part (today `arduino`, the Uno) keeps an emulator across circuit rebuilds while its program stays the same. `advance` runs the boards in slices of 1 ms; when an output pin changes, the circuit is propagated at that instant and the inputs of every board are updated. Each board pin is listed both as an input and as an output of the part; gates and pins are settled together until nothing changes.

The chip's own EEPROM outlives a change of program on the same board, as it does on the chip: the Uno and ATtiny85 bytes are copied to the new emulator, and the Pico's EEPROM (arduino-pico keeps it in the last 4 kB sector of the flash) is handed over the same way. Another board model or a new simulator starts it erased (FF). `Simulator.resetBoard(path)` is the explicit power-on reset: it replaces the emulator at that path with a fresh one running the same program, so the registers, RAM, serial text and timers start again, the EEPROM is back to FF and the Pico's EEPROM sector is erased; the other boards are untouched, and the buses and sensors are wired again. It returns false when no board is at the path.

## Chips

A chip is a saved circuit referenced as `chip:<id>`, not a copy. Its pins come from its switches, buttons (inputs) and lights (outputs), ordered by position; examples fix the order with `ports` so their layout can change. Wires refer to pins by index. A pin deleted from a saved chip stays in `ports` as `~<id>` (an old chip may hold `''`, an empty place with no id), so the later pins keep their number and the pin returns to the same place if it comes back (`chipSlots`, `pinOrderAfterSave`).

## Wire routing

A* over a 10 px grid. Parts are obstacles, turns and crossings cost extra, wires from the same output share their path and wires from different outputs avoid overlapping. Each wire is searched first in a window of 8 cells around its two ends and the window widens only if there is no way through (a walled-in pin, which has no way at all, used to flood the whole board: it was most of the time of `ex-cpu-jump`, 2.1 s down to about 0.45 s). The cell next to a pin is always free, even inside the margin of a neighbouring part. Results are cached until the geometry changes. Pins must therefore sit on multiples of 10.

## What the editor keeps between frames

The board is drawn again up to 20 times a second, so what does not change between two draws is kept (measured on 2026-12-24 with a forced `render()` in headless Edge, median, noisy machine: `ex-cpu-ram` 51 to 17 ms, `ex-cpu-jump` 21 to 9 ms, `ex-rom-8` 10 to 5 ms; opening `ex-cpu-ram` 950 to 770 ms; the routes of all 70 examples are byte for byte the same):

- `netJunctions` (`router.ts`): the junction dots of each net, until the routes (the `routed.paths` map) are replaced. While a part is dragged the routes come in a new map each time, so nothing stale is shown.
- `pinsFor` (`draw.ts`): the pins of each part type, and of each saved chip while it is the same object (saving a chip stores a new one, so the pins follow). `size()` and `pinPosition()` ask for them once per pin.
- `resolve` (`store.ts`): the examples by id, and the extension chips until a pack is installed or removed.
- The channels of the analyzer and the LEDs that are sampled (`watched()` in `main.ts`): looked up once per simulation and per `render()`, not on every edge; the waves redraw at most every 33 ms.
- The board (`Scene` in `src/ui/scene.ts`, used by `render()` in `main.ts` and by the second pane): each part, wire and dot keeps its markup and its element, and only the ones whose markup changed are parsed and put in the page. A wire that flips changes its name in the list, because the live wires are drawn on top. The pulse layer is painted apart, so it keeps moving.
- The width of the waves: the browser tells it when it changes (`ResizeObserver`), because asking for it on every frame made it lay out the board once more.
- The frames and notes of the examples (`annotate`; the parts themselves are spread when the page loads, by `spread`, because the distances are the delay of the wires): placed the first time an example is opened or entered, once each, and not when the page loads (placing all 70 took about 1.3 s of the start on a loaded machine; the biggest one takes about 0.2 s).
- The code panel (`paintCode`): colours, line numbers and marks are painted when the board, the text, the language or the view changed.

The router (`router.ts`) marks which entries of its search table belong to the current search instead of clearing them for each wire, and numbers the nets so that the search compares integers. It was not made cheaper by changing the search itself: the order in which equal-cost cells are taken decides the routes, and they must stay the same. What is left in a draw of `ex-cpu-ram` that changes something is about half in assigning `scene.innerHTML` (the browser parsing the board). A cheaper key for the wire routes of `wirePaths` and an index for `findPart` and `pinPoint` were tried and dropped: they gained nothing beyond the noise of the machine.

## Storage

`localStorage`: `micro-lab.library` (own chips), `micro-lab.draft` (the board), `micro-lab.language` and `micro-lab.theme`. Exported files are `{ "format": "logic-lab", "version": 1, "chips": [...] }`.

### Adding a microcontroller

The simulator, the drawing and the palette only use `McuModel` (`src/engine/mcu.ts`): the digital and analog pins, where each is drawn, their names, the `arduino-cli` board and `create`, which builds an emulator that follows `Mcu` (`run`, `drive`, `setAnalog`, `analogOutput`, `floating`, `send`, `serial`, `onChange`). `floating(pin)` says whether the program leaves a digital pin alone (an input, with or without a pull-up): `drive` gives the level a pin ends up at, which for an input is only what the circuit puts on it, so a part that senses what a board pulls low (a keypad) needs this to tell a column that is driven low from one that is let go. The part does not have to know the chip: the simulator asks the board that drives its input (`released` in `simulator.ts`). A part that shares one wire with a pin (the DHT11) has only the input DATA: `openDrains` in the simulator finds the board pin that drives it and, while the part pulls the line low (`pulling(time)`), gives that pin a low from outside, and a high (the module's pull-up) when it lets go; no wire back is needed, and circuits saved before are not affected. A new chip is a model plus its emulator, added to `MODELS` in `models.ts`, with its type added to `BuiltinType`. Wires are connected by pin index, so keep each model's pin lists stable once circuits exist.
