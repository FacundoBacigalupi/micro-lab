# TODO

## Gates

- [ ] Three big examples still open below 50 % in a laptop-sized window: the computer with memory (`ex-cpu-ram`, about 30 %, 450 wires in 2700 × 2100 px), the one with jumps (about 40 %) and, with its callouts, the program memory (`ex-rom-8`, 55 %). Their notes now sit in a gap of the circuit; only a more compact layout of the circuits themselves would raise them

## Project


## Extensions

- [ ] Pico: loads, stores, push and pop now run inside the fast path too (same results as the full decoder, tested), but real time is still far: a busy loop runs at about x0.1 and a pin toggler at about x0.2 of real time at 200 MHz. About 98% of the cycles already run in the fast path, so the remaining cost is per-cycle work inside the burst loop (about 85 ns a cycle); profiling it (bundle `pico-chip.ts` and run with `--cpu-prof`) is the next step
- [ ] ATtiny85 USI with timer 0 as the clock: an AVR307-style UART sketch runs and is tested, but the way the real chip toggles USCK on each compare match in three-wire mode (and whether the counter counts both edges there) is only read from the datasheet, not compared with a chip

## Running it locally

Everyone hosts it on their own machine, so it has to be easy to install and open.

- [ ] Try the installer on macOS and Linux, and the `winget` path on a machine without `arduino-cli`: only the already-installed path ran here. Written by reading and not run: `brew install arduino-cli` (macOS), the official `install.sh` into `~/.local/bin` (Linux, and macOS without Homebrew), the usual-folders lookup in `scripts/cores.mjs` (`~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`) and `winget install --id ArduinoSA.CLI`. Also unchecked: a macOS `start.command` downloaded as a zip is blocked by Gatekeeper until it is opened once from the context menu

## Microcontroller

- [ ] Code editor: line numbers, Shift+Tab to take an indent away, find and replace (Ctrl+F), and the lines of a compiler error marked in the text (they are only listed in the output now)
- [ ] Serial monitor: a choice of line ending for what is sent (none, newline, both), a pause button and saving the text to a file; the baud rate the sketch asked for is not shown
- [ ] More simulated components, one item each: HC-SR04 ultrasonic distance sensor (echo pulse from a distance setting), DHT11 temperature and humidity sensor (one-wire protocol), 74HC595 shift register as a part (for the `shiftOut` sketches), a stepper motor with its driver, a 4×4 keypad, a rotary encoder
- [ ] The page asking before installing a core is tested in `check:editor` with faked `/api/compile` and `/api/core` answers, and `server/compile.ts` was not run against an `arduino-cli` that lacks the core: remove the `rp2040` core from a copy of the cli data folder (or point `ARDUINO_CLI` at a stub) and run it end to end, then install the Pico core for real (several hundred MB; not downloaded here)

- [ ] OLED controllers: the SSD1309 (command lock) and the SSD1305 (132 columns, extra commands) were written from the datasheets as remembered and tried only with hand-sent bytes, not with a library sketch; the SSD1327 (128×128 in 16 gray levels) is not there because the screen is drawn with one bit per dot and at most 64 rows: it needs a gray picture and a taller part in the drawing

## Known limitations to fix

Left over from the last round of work: each one can be fixed without a design decision.

- [ ] The notes of every annotated example take a lot of room at the top: check the zoom at which each example opens and shrink the ones below 50 %
- [ ] At ×10 a busy board (the Pico, a heavy Uno sketch) cannot keep up with the page: measure it, and either lower the speed shown as available for a circuit with a board or run the boards in smaller steps
