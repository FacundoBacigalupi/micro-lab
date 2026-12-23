# TODO

## Gates

- [ ] Three big examples still open below 50 % in a laptop-sized window: the computer with memory (`ex-cpu-ram`, about 30 %, 450 wires in 2700 × 2100 px), the one with jumps (about 40 %) and, with its callouts, the program memory (`ex-rom-8`, 55 %). Their notes now sit in a gap of the circuit; only a more compact layout of the circuits themselves would raise them
- [ ] Compare the wires of the existing examples before and after the faster router (the tests pass, but nobody has looked at them side by side)
- [ ] Look at the broken D latch challenge (`fix-d-latch`) in a browser (the flip-flop one was looked at)

## Project


## Extensions

- [ ] Pico: busy loops are about three times faster since the simple register instructions skip the full decoder (about 70 million instructions a second against 125 million on the chip); loops with loads and stores (`ldr`, `str`, `push`, `pop`) still go the long way: a second fast path for flash and RAM accesses would reach real time
- [ ] ATtiny85 USI: with timer 0 as the clock (`USICS0`) and a pin mode, each compare match toggles USCK and the register shifts on the rising edge (with no pin each match is a full step, as in the application note AVR307); the datasheet is vague here, so check it against a real chip or the AVR307 sketch
- [ ] Uno pins 0 and 1: the serial frame on D1 is tested with a hand-made program only; check it with a real sketch and `Serial.print`

## Running it locally

Everyone hosts it on their own machine, so it has to be easy to install and open.

- [ ] Try the installer on macOS and Linux, and the `winget` path on a machine without `arduino-cli`: only the already-installed path ran here. Written by reading and not run: `brew install arduino-cli` (macOS), the official `install.sh` into `~/.local/bin` (Linux, and macOS without Homebrew), the usual-folders lookup in `scripts/cores.mjs` (`~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`) and `winget install --id ArduinoSA.CLI`. Also unchecked: a macOS `start.command` downloaded as a zip is blocked by Gatekeeper until it is opened once from the context menu

## Microcontroller

- [ ] Code editor: line numbers, Shift+Tab to take an indent away, find and replace (Ctrl+F), and the lines of a compiler error marked in the text (they are only listed in the output now)
- [ ] Serial monitor: a choice of line ending for what is sent (none, newline, both), a pause button and saving the text to a file; the baud rate the sketch asked for is not shown
- [ ] More simulated components, one item each: HC-SR04 ultrasonic distance sensor (echo pulse from a distance setting), DHT11 temperature and humidity sensor (one-wire protocol), 74HC595 shift register as a part (for the `shiftOut` sketches), a stepper motor with its driver, a 4×4 keypad, a rotary encoder
- [ ] The page asking before installing a core is tested in `check:editor` with faked `/api/compile` and `/api/core` answers, and `server/compile.ts` was not run against an `arduino-cli` that lacks the core: remove the `rp2040` core from a copy of the cli data folder (or point `ARDUINO_CLI` at a stub) and run it end to end, then install the Pico core for real (several hundred MB; not downloaded here)

- [ ] OLED: the scroll commands were only tested with commands sent by hand; run them from a real sketch (`ex-oled-scroll`) and look at it in a browser. Also look in a browser at the new examples (`ex-oled-small`, `ex-oled-64x48`, `ex-oled-sh1106`, `ex-tiny-i2c`) and the SH1106 and 64×48 settings of the inspector
- [ ] The 64×48 screen: scrolling wraps over its 64 columns, but the real chip wraps over the 128 of its memory
- [ ] The SH1106 has some scroll-like commands this emulation ignores, and neither of the other controllers (SSD1309, SSD1327, SSD1305) is there

## Known limitations to fix

Left over from the last round of work: each one can be fixed without a design decision.

- [ ] The OLED on SPI only has an Arduino example: add one for the Pico, and a reset pin (RES)
- [ ] Not seen in a browser yet: the sensor of the Pico, the clock at midnight (Uno and Pico) and the single dots of the OLED
- [ ] The notes of every annotated example take a lot of room at the top: check the zoom at which each example opens and shrink the ones below 50 %
- [ ] At ×10 a busy board (the Pico, a heavy Uno sketch) cannot keep up with the page: measure it, and either lower the speed shown as available for a circuit with a board or run the boards in smaller steps
