# TODO

## Gates

- [ ] A bigger CPU: more registers, a RAM, more than 4 words (it needs a faster router: the 8-word version took 12 s to route)
- [ ] Router: it explores millions of cells in a dense circuit (`ex-cpu-jump`: 170 wires in about 1.3 s; the typed-array heap gave 38 %, while weighted A* and a search box around the two ends did not help); that example is annotated when opened, not when the page loads. A real gain needs a different idea (route nets in parallel in a worker, or a coarser grid for long wires)
- [ ] Buses: the thick line follows only the middle wire and the others stay faint beside it; a trunk that joins every pin, and buses between a chip's grouped pins (`D[0..3]`)
- [ ] Buses: a pulse and a delay for the wires of a bus (the thick line has neither)
- [ ] Annotations of the heavy examples (more than 120 wires, like `ex-cpu-jump`): the notes are placed without avoiding the wires, so an arrow can cross one
- [ ] Compare the wires of the existing examples before and after the faster router (the tests pass, but nobody has looked at them side by side)
- [ ] Look at the broken D latch challenge (`fix-d-latch`) in a browser (the flip-flop one was looked at)

## Project

- [ ] Publish the site: the workflow `.github/workflows/pages.yml` and relative paths are ready, but it has not been run (Pages must be turned on in the repository settings with «GitHub Actions» as the source, then run the workflow by hand); it has no compiler
- [ ] Tests for the editor: `npm run check:editor` drives the real page: point a note, frame a selection, resize it, drag a part, wire two pins, undo and redo, toggle a switch and delete. It also walks the side panel with the arrow keys. It also copies, pastes, duplicates (from the Edit menu) and cuts. It also makes a circuit from the selection. The other menus, opening chips and touch are not covered
- [ ] Tests for the editor: the Simulation, Edit and File menus beyond the items already used, opening a chip from the palette, keyboard shortcuts, the pulses setting and the split pane with a second tab
- [ ] `check:editor` and the tests that compile need `arduino-cli` and the cores: say clearly when they are skipped, so a green run is not read as all checked

## Extensions

- [ ] ATtiny85: the slave side of the USI, for SPI and for I²C
- [ ] ATtiny85 USI: the stop flag `USIPF`, the other clock sources (the pin `USCK` driven from outside, and the compare match of timer 0), and clock stretching in two-wire mode
- [ ] ATtiny85 SPI: the memory gets the whole byte at the first sample, so the SPI mode (clock idle level and phase) is not checked and the answer shows on DI one bit late at the first edge; also the byte is only 8 bits and with no device selected PB0 is read as it is
- [ ] ATtiny85 examples: look at the SPI example in a browser (its layout is placed by hand and only the arrow test has run), and add an example that uses the USI interrupts
- [ ] Pico: the cost of busy loops (about 22 million instructions a second in JavaScript, against 125 million on the chip)
- [ ] ESP32: no emulator in JavaScript that I know of
- [ ] Extensions that add parts, which needs code: decide how to run it safely, and ask before installing a toolchain
- [ ] ATtiny85 timer 1: with `PWM1x` off the count should go to 255 and not to `OCR1C` (only `CTC1` stops it at `OCR1C`); the phase of the count is approximate after the program writes `TCNT1` or changes the prescaler in the middle of a period
- [ ] ATtiny85 USI: try it with the real TinyWireM library (not installed here), clock stretching by a device, the start and stop flags (`USISIF`, `USIPF`) and the `USIDC` flag, and the clock sources other than the software strobe
- [ ] ATtiny85: an example with a sketch that uses the serial port in software (the chip has none), as the Uno has `Serial`
- [ ] Uno pins 0 and 1: the serial frame on D1 is tested with a hand-made program only; check it with a real sketch and `Serial.print`

## Learning and showing off

- [ ] More challenges: a counter (it needs a reset that works without a clock, which is hard to ask for)
- [ ] A mega build that shows what the page can do and gives ideas (Doom itself will not fit an ATmega328P, so something in that spirit)

## Running it locally

Everyone hosts it on their own machine, so it has to be easy to install and open.

- [ ] Try the installer on macOS and Linux, and the `winget` path on a machine without `arduino-cli` (only the already-installed path ran here)
- [ ] An extension that needs a compiler or a toolchain asks before installing it, and says what it is and where it goes

## Signal

- [ ] Delay for wires that end at screens and boards (lights, probes and displays have it already); their pins are read as a bus, so each wire would need its own delay without taking the bus apart
- [ ] The pulse along a wire is redrawn about 20 times a second (it looks choppy) and only for wires on the main board: smooth it (draw the pulses apart from the board) and show it in the second pane too
- [ ] Pulses of wires that change level and come back between two redraws are lost (the changes are coalesced); count the edges of each wire instead of comparing levels

## Microcontroller

- [ ] Code editor, serial monitor and more simulated components
- [ ] OLED: the scroll commands were only tested with commands sent by hand; run them from a real sketch (`ex-oled-scroll`) and look at it in a browser. Also look in a browser at the new examples (`ex-oled-small`, `ex-oled-64x48`, `ex-oled-sh1106`, `ex-tiny-i2c`) and the SH1106 and 64×48 settings of the inspector
- [ ] The 64×48 screen: scrolling wraps over its 64 columns, but the real chip wraps over the 128 of its memory
- [ ] The SH1106 has some scroll-like commands this emulation ignores, and neither of the other controllers (SSD1309, SSD1327, SSD1305) is there

## Editor comfort

- [ ] Edit in both panes at once (the second pane is for watching and trying switches only)

## Known limitations to fix

Left over from the last round of work: each one can be fixed without a design decision.

- [ ] Turn on GitHub Pages in the repository settings («GitHub Actions» as the source) and run the workflow `Publish the page` by hand; check the published page loads the examples, the lazy Pico chunks and the message of the missing compiler
- [ ] Calling `vitest` directly from `c:\` (lower-case drive) still finds no tests; only `npm test` works around it (`scripts/test.mjs`). Find the real cause (two copies of `vitest` loaded from paths that differ in case)
- [ ] The Pico chip sits idle until its emulator arrives (a moment after the first Pico appears) and does not show that it is loading; show it, and keep the idle chip from answering I²C or SPI as if nobody were there
- [ ] The test of the DS1307 on the Pico is inside the temperature-sensor group of `tests/engine.test.ts`: move it to the clock group
- [ ] A part deleted in the editor leaves an element with `data-part` and no `part` class in the page for a moment (seen in `check:editor`); find where it comes from
- [ ] The test of the arrows does not look at wires: an arrow can still run over one. In the Pico EEPROM example the four arrows to the pins run along the edge of the notes; spread them
- [ ] The minimal computer is still small when opened (42 %) because its seven explanatory notes take half of the height: put the notes beside the circuit, or in fewer lines
- [ ] Only the selection of the active tab is remembered between visits; keep one per tab
- [ ] The OLED on SPI only has an Arduino example: add one for the Pico, and a reset pin (RES)
- [ ] The editor checks do not cover copy and paste, chips opened inside a tab, the context menus of parts and wires, or touch
- [ ] Not seen in a browser yet: the sensor of the Pico, the clock at midnight (Uno and Pico) and the single dots of the OLED
- [ ] Keyboard navigation of the side panel (arrow keys through the folders and parts, Enter to place one)
- [ ] The step «CPU» of the list above: the notes of every annotated example take a lot of room at the top; check the zoom at which each example opens and shrink the ones below 50 %
- [ ] The clocks of the examples (counters, registers, waves, the CPU) all follow the default 1 Hz since each clock got its own frequency: give each example a frequency that suits it and check that its notes do not name a rate that is no longer true
- [ ] The SPI bus still wakes and recomputes the whole circuit on every clock edge (the I²C bus looks only at its two pins through `onLines`): do the same for SCK, MOSI and SO
- [ ] The I²C bus is fixed at 100 kHz and the devices cannot stretch the clock: take the speed from the controller (`Wire.setClock`, TWBR) and let a device hold SCL low
- [ ] The DS1307 has no date (registers 3 to 6 are plain memory and the day does not change at midnight) and no control register or square-wave pin; the LM75 has only register 0 (no configuration, no limits)
- [ ] At ×10 a busy board (the Pico, a heavy Uno sketch) cannot keep up with the page: measure it, and either lower the speed shown as available for a circuit with a board or run the boards in smaller steps
- [ ] `npm run dev` dies with exit code 127 when Vite restarts itself after a file used by its config changes (seen when engine files are edited under a background task): find what the config imports from `src/engine` and stop it from restarting
