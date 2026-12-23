# TODO

## Gates

## Project


## Extensions

- [ ] Pico: calls (`BL`, `BX`, `BLX`), returns (`POP {pc}`) and the accesses to the SIO and the peripherals now run in the burst loop too (the instructions that still take the long way went from 11% to about 0.1% of the cycles on a pin toggler, same results as the full decoder, tested), but a busy loop is still slower than real time at 200 MHz (about x0.3 to x0.6 measured on a loaded machine, where timings varied by half between runs); what is left is the dispatch of the burst loop itself
- [ ] ATtiny85 USI with timer 0 as the clock: an AVR307-style UART sketch runs and is tested, but the way the real chip toggles USCK on each compare match in three-wire mode (and whether the counter counts both edges there) is only read from the datasheet, not compared with a chip

## Running it locally

Everyone hosts it on their own machine, so it has to be easy to install and open.

- [ ] Try the installer on macOS and Linux, and the `winget` path on a machine without `arduino-cli`: only the already-installed path ran here. Written by reading and not run: `brew install arduino-cli` (macOS), the official `install.sh` into `~/.local/bin` (Linux, and macOS without Homebrew), the usual-folders lookup in `scripts/cores.mjs` (`~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`) and `winget install --id ArduinoSA.CLI`. Also unchecked: a macOS `start.command` downloaded as a zip is blocked by Gatekeeper until it is opened once from the context menu

## Microcontroller

- [ ] More simulated components still missing: a 4×4 keypad (it needs clicks on the part in `main.ts`, as the encoder has now, and rows that float when the board pin is an input, which `Mcu.drive` cannot tell from a low), and the DHT11 (one bidirectional wire, which the wire model does not have). Done: 74HC595, rotary encoder (a click on each half of the ring or the wheel turns it, holding the cap pushes it), HC-SR04 (it makes the boards run in 5 µs slices while it is in the circuit), stepper with driver
- [ ] The core install itself was never run for real: `server/compile.ts` and the page were run end to end against an `arduino-cli` with an empty data folder (the answer names the core, address and folder, and the page asks and installs nothing when declined), but accepting downloads the Pico core (several hundred MB from GitHub), which was not done here

- [ ] OLED controllers: the SSD1309 and the SSD1305 now run a U8g2 sketch (found and fixed the SSD1305 horizontal-mode wrap); the SSD1327 runs the Adafruit library's commands, but its orientation and nibble order come from reading the libraries, not from a module, its scroll commands are accepted and ignored, and the Pico example was dropped (see next item)
- [ ] Pico: a zero-length I²C write (arduino-pico's `Wire.endTransmission()` with no bytes is a bit-banged probe on the SIO pins, used by Adafruit BusIO `begin()` and by I²C scanners) is not modelled, so those libraries report no device

## Known limitations to fix

Left over from the last round of work: each one can be fixed without a design decision.

