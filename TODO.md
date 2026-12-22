# TODO

## Analyzer

- [x] Probes inside chips are recorded (named after the chip)
- [x] Cursors to measure times and periods

## Components

- [x] 8×8 LED matrix (MAX7219) and potentiometer
- [x] 16×2 LCD screen and servo
- [x] Buzzer, with sound, and a melody example
- [x] OLED screen (SSD1306, 128×64) on the I²C bus of the Uno and of the Pico
- [x] SPI on the Uno (hardware `SPI.h`) and an EEPROM 25LC256 on it
- [x] SPI lines drawn for the analyzer (SCK, MOSI and the answer on SO), at the speed of the bus
- [x] SPI with the cheap path of pins (as I²C has): measured and dropped, since 3 s of simulated time cost the same with 80 000 SPI edges (`ex-oled-spi`) as with 7 (`ex-blink`), about 5 s: the AVR emulation dominates, not the circuit
- [x] The same for I²C: SDA and SCL as signals, with start, stop and acknowledge (on the Uno and the Pico, 100 kHz)
- [x] I²C reading from a device, with a temperature sensor (LM75) and an example, on the Uno and on the Pico
- [x] LM75: the configuration and the two limits are registers that can be written and read back
- [x] DS1307 real-time clock on I²C (set by a write, read back in BCD) with an example on the Uno
- [x] DS1307 date: the day of the week, date, month and year change at midnight, with leap years
- [x] The DS1307 on the Pico, with an example that shows the date (test in `tests/engine.test.ts`, inside the temperature sensor group)
- [x] An OLED screen on SPI (CS, SCK, SI, DC) with an Uno example and a test, checked in a browser
- [ ] I²C on the ATtiny85 (it has USI, not TWI)
- [x] OLED: the contrast (the pixels dim) and the display start line (the picture moves up, which is how a program scrolls it by hand)
- [x] OLED: the scroll commands that run by themselves (horizontal, and vertical with horizontal, with the vertical area) and the display offset; tested with commands sent by hand, not seen in a browser
- [x] OLED: a 128×32 screen (a setting of the part, in the inspector)
- [x] OLED: the SH1106 (a setting in the same list): 132 columns of memory shown from the third, page mode only, no scrolling; tested with commands sent by hand
- [x] OLED: 64×48 (the 0.66" module), shown in the middle 64 columns of memory; looked at in a browser, tested with commands sent by hand
- [x] OLED: an example for the 128×32 screen (`ex-oled-small`, its own sketch with 4 pages), tested
- [ ] OLED: sketch examples for the 64×48 and the SH1106 (their offsets of 32 and 2 columns)

## Gates

- [x] Simulation speed (×0.25 to ×10) apart from the frequency of each clock, which is now a setting of the part
- [x] Make a chip from a selection (right click)
- [x] Keep wires in place when a chip in use is saved again (existing pins keep their index, new ones go last; deleting a pin still shifts the ones after it)
- [x] Route the wires of the parts being dragged (at most every 40 ms; the rest keep their route)
- [x] Tidier layout for the multiplexer
- [x] Tidier layout for the 1-bit ALU
- [x] Examples: 2-to-4 decoder and 4-bit shift register
- [x] Example: 4-bit memory (decoder, latches and multiplexer)
- [x] A minimal computer: counter, program memory, adder and accumulator (two instructions)
- [x] A computer with jumps (`ex-cpu-jump`): a program counter that loads an address, JMP and JNZ, and a program of 4 words held in 24 switches that can be changed while it runs; countdown example, tested
- [ ] A bigger CPU: more registers, a RAM, more than 4 words (it needs a faster router: the 8-word version took 12 s to route)
- [ ] Router: it explores millions of cells in a dense circuit (`ex-cpu-jump`: 170 wires in about 1.3 s; the typed-array heap gave 38 %, while weighted A* and a search box around the two ends did not help); that example is annotated when opened, not when the page loads. A real gain needs a different idea (route nets in parallel in a worker, or a coarser grid for long wires)
- [x] Seven-segment display and constants (high and low)
- [x] Notes in every example that explain how it works (`src/engine/notes.ts`)
- [x] Buses, first step: «Connect as a bus» joins two selected parts pin to pin
- [x] Buses with a name: «Connect as a bus» names its wires (`Wire.bus`), and wires that share a name between the same two parts are drawn as one thick line with the name and the count; right click: name it, separate it, or group selected wires; clicking or deleting takes the whole bus
- [ ] Buses: the thick line follows only the middle wire and the others stay faint beside it; a trunk that joins every pin, and buses between a chip's grouped pins (`D[0..3]`)
- [x] Challenges: build each piece starting from NAND (View → Challenges)
- [x] Touch: hold for the right-click menu, pinch to zoom, one finger on the background pans
- [x] Touch: delete and select all are in the hold menu
- [x] Touch: «Select several» mode in the hold menu

## Project

- [ ] Publish the site: the workflow `.github/workflows/pages.yml` and relative paths are ready, but it has not been run (Pages must be turned on in the repository settings with «GitHub Actions» as the source, then run the workflow by hand); it has no compiler
- [ ] Tests for the editor: `npm run check:editor` drives the real page: point a note, frame a selection, resize it, drag a part, wire two pins, undo and redo, toggle a switch and delete. It also walks the side panel with the arrow keys. It also copies, pastes, duplicates (from the Edit menu) and cuts. It also makes a circuit from the selection. The other menus, opening chips and touch are not covered
- [x] Checked in a browser: «Point at…», «Remove the arrow», «Frame the selection» and the frame grip
- [x] Export and import checked in a browser (a chip with its folder survives; a wrong file is refused)
- [x] Deleting a library chip checked in a browser (refused when another chip or a board uses it; the tab of a deleted chip stays as unsaved)
- [x] `npm test` runs Vitest from an upper-case drive letter (`scripts/test.mjs`); calling `vitest` directly from `c:\` still finds no tests

## Extensions

- [x] Registry of extensions that choose what the panels offer (`src/ui/extensions.ts`)
- [x] A microcontroller interface (`McuModel`, `Mcu`) with the Uno as its first model
- [x] ATtiny85: PB0 to PB4, timer 0, two built-in programs and one example (checked with hand-assembled programs)
- [x] ATtiny85: a sketch compiled with the real core (`attiny:avr:ATtinyX5:cpu=attiny85,clock=internal8`) runs, with `millis()` on timer 0 (test and example `tiny-code`)
- [x] ATtiny85: PWM on PB0 and PB1 (timer 0) already works, with a test
- [x] ATtiny85: analog inputs A1 to A3, with a test
- [x] ATtiny85: timer 1 as PWM on PB4 (OC1B), with prescaler, top (`OCR1C`) and inverted mode, for sketches that write its registers (the core's `analogWrite(4)` does not use it)
- [x] ATtiny85: timer 1 channel A as PWM on PB1 (`OCR1A`, `PWM1A`, `COM1A1:0`), next to channel B, with a test
- [x] ATtiny85: timer 1 interrupts (compare A, compare B and overflow, with `TIMSK`; the count always runs from 0 to `OCR1C`)
- [ ] ATtiny85: polling the `TIFR` flags of timer 1 (only the flags whose interrupt is enabled are raised), `CTC1`/`OCR1C` match flags
- [x] Raspberry Pi Pico: the chip with its pins on top of `rp2040js` (checked with a Thumb program written by hand)
- [x] Pico: a sketch compiled with the `rp2040:rp2040` core runs (the boot ROM is in `src/engine/bootrom.ts`), with `delay()` and `Serial1`; example and test `pico-blink`
- [x] Pico: the USB `Serial`, through the emulator's CDC class
- [x] A warning in the status bar when the clock is faster than the slowest path through the gates
- [ ] A more exact version of it that tells apart the path between registers from chains of them
- [x] Pico: PWM through the emulator's PWM block, with a test
- [ ] Pico: the cost of busy loops (about 22 million instructions a second in JavaScript, against 125 million on the chip)
- [x] Pico: I²C, through the OLED screen
- [x] Pico: SPI, through the EEPROM
- [x] The Pico emulator (`pico-chip.ts`) and its compiled examples (`sketches-pico.json`) load only when a Pico is in the circuit: the main script went from 1038 kB to 386 kB (the emulator is a 163 kB chunk and the examples a 492 kB one). The chip sits idle until its emulator arrives
- [ ] ESP32: no emulator in JavaScript that I know of
- [x] Extensions made of circuits, loaded from a file or exported from your own (`Docs/extensions.md`)
- [ ] Extensions that add parts, which needs code: decide how to run it safely, and ask before installing a toolchain

## Learning and showing off

- [x] Arrows of the notes: a test checks that none crosses another note, another arrow or a part that is not its target (placement now uses the arrow as it is drawn); looked at in a browser: the Pico EEPROM and the 4-bit adder. Arrows over wires are not checked
- [x] Frames and notes that point (an arrow to a part or a pin), in the editor and in the examples
- [x] Every example explains each part and pin with notes that point, for someone who knows nothing
- [x] Examples for what had none: the seven-segment display and the constants, a ring of gates with delay (an oscillator), PWM on the Pico
- [x] OLED example with single dots (a buffer and `setPixel`, a bouncing dot)
- [x] Examples for I²C on the analyzer (probes on SDA and SCL in both OLED examples)
- [x] ATtiny85 example with a knob on an analog input (analogRead, PWM on PB0)

- [x] Challenges: from NAND only, and to match a truth table (12 so far)
- [x] A limit on gates in some challenges (XOR 4, half adder 5, full adder 9)
- [x] Challenges that remember, tried in sequence: SR latch, D latch, D flip-flop
- [x] Challenges that start from a broken circuit: half adder, full adder, multiplexer
- [x] Challenge: the JK flip-flop (the step before a counter), with a test that solves it
- [ ] More challenges: a counter (it needs a reset that works without a clock, which is hard to ask for), and broken circuits with memory
- [x] A tutorial in steps (switch and light → half adder → full adder → 2-bit → 4-bit calculator), inside Challenges
- [ ] A mega build that shows what the page can do and gives ideas (Doom itself will not fit an ATmega328P, so something in that spirit)
- [x] A tutorial on how to add and write your own extensions (`Docs/extensions.md`; covers circuit packs only)

## Running it locally

Everyone hosts it on their own machine, so it has to be easy to install and open.

- [x] One command (`npm start`), or a double click (`start.bat`, `start.command`), that installs what is missing, builds and opens the page
- [x] If compiling needs something that is not there (`arduino-cli` and the AVR core), ask before installing it
- [ ] Try the installer on macOS and Linux, and the `winget` path on a machine without `arduino-cli` (only the already-installed path ran here)
- [ ] An extension that needs a compiler or a toolchain asks before installing it, and says what it is and where it goes

## Signal

- [x] Optional gate delay (instant or slow-motion real propagation)
- [x] Delay in wires (Simulation → «Delay in wires»: ms for every 100 px of wire, with a setting of its own apart from the gates; only for wires that end at a gate)
- [ ] A pulse drawn travelling along a wire, and delay for wires that end at lights, screens or boards
- [x] A delay per gate, and a variation between gates
- [x] A delay per kind of gate (Simulation → «Delay by kind of gate»: NOT 0.5, NAND and NOR 0.7, AND and OR 1, XOR and XNOR 1.6 times the general delay; off by default)

## Microcontroller

- [x] Simulated time and wave analyzer

- [x] Arduino that runs precompiled programs, with `pinMode` on D2–D13
- [x] Analog inputs A0–A5 and a potentiometer
- [x] PWM shown as brightness
- [x] A0–A5 as digital outputs
- [x] Pins 0 and 1 (the serial port): D0 and D1 are wired as the last two pins, so saved wires keep their place; D1 carries the serial frame while the transmitter is on. A wire on D0 is not fed to `Serial.read()`
- [x] Code editor and serial monitor
- [x] Send text to the serial port
- [x] Syntax highlighting (comments, strings, numbers, keywords, types, Arduino constants and functions)
- [x] Compile sketches with a local `arduino-cli`
- [x] Decided: the published page is only a preview (examples and loading a compiled file); to compile you download the repository and run it (`npm start`). The message says so
- [ ] (Dropped) A hosted compiler, to publish the site
- [ ] Code editor, serial monitor and more simulated components

## Editor comfort

- [x] Right-click menus, quick search, recents and favourites, drop a wire to add a part, insert a gate in a wire
- [x] Copy, paste, align, redo, notes and a shortcuts window
- [x] Resizable panels, code in its own tab, tabs that can be reordered
- [x] Folders inside folders in the side panel (a folder is named with its path, `Outer/Inner`; right click → «New folder inside»; renaming moves what is inside; removing moves it up). Moving a circuit goes through the menu or by dragging onto the folder, as before
- [x] Split the editor in two (View → «Split the editor in two»): a second pane runs another tab live, with switches and buttons, pan and zoom; «Edit this one» swaps it with the main pane
- [ ] Edit in both panes at once (the second pane is for watching and trying switches only)
- [x] Keyboard navigation of the menus (arrows, Enter, Escape; checked in a browser, submenus included)
- [x] Keyboard navigation of the side panel (arrows, Home, End, Right and Left to open and close lists; checked in `check:editor`)
- [x] Remember the open code (panel or tab) and the selection between visits (saved when the page is hidden or left; checked in a browser). The selection of every tab comes back when you return to it
