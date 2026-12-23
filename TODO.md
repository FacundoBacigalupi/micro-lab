# TODO

## Gates

## Project


## Extensions

- [ ] Pico: the fast path is now a compiler (`src/engine/pico-fast.ts`, `pico-blocks.ts`, `pico-ops.ts`): instructions are decoded once into tables and hot code (24 visits) is turned into JavaScript blocks with the registers and flags in local variables, forward branches as exits, calls and returns followed and counted loops closed inside the block; flash writes drop the tables, and a careful variant of each block keeps alarms and interrupts exact to the cycle (tested against the full decoder, including self-modifying code and interrupts). Measured as CPU time on a slow and noisy machine (interleaved runs, median, old loop against new): a compute loop went from about x0.25 to about x1 of real time at 200 MHz (about 4 times faster), the Thumb blink from x0.4-0.8 to x1.3 or more; a loop polling the UART went from x0.2 to x0.25, and a `digitalWrite()` loop did not improve (x0.15 before, x0.12 after: every peripheral access ends its block, and the emulation of the peripherals is what costs). Not done: chaining blocks without going back to the loop after each peripheral access, and running interrupt handlers in the fast path (the core keeps the low bit of PC set inside a handler, so they take the long way); real time on a normal computer was not measured

## Running it locally

Everyone hosts it on their own machine, so it has to be easy to install and open.

- [ ] Try the installer on macOS and with `winget` on a machine without `arduino-cli` (the Linux path was run for real in Ubuntu 24.04 under WSL on 2026-12-23: it asked, installed `arduino-cli` into `~/.local/bin`, the AVR core and the libraries, built the page and answered `/api/compile`, and for the Pico it offered the core with its address and folder; the Pico core was also installed for real into an empty data folder on Windows and compiled a sketch). Still unrun: `brew install arduino-cli` (macOS), `winget install --id ArduinoSA.CLI`, and a macOS `start.command` downloaded as a zip, which Gatekeeper blocks until it is opened once from the context menu

## Microcontroller

- [ ] Compare with silicon or with the figures of the documents what the datasheets leave open (listed in the end of `Docs/usage.md`): whether USCK moves on a timer 0 compare match with `USICS1:0` = 01 (the emulation says no), when the start detector begins to hold SCL (Figure 15-6 of the ATtiny85 datasheet against its text; the emulation holds at once), what the SSD1309 content scroll (`2Ch`/`2Dh`) leaves in the freed column, the scroll frame rate of the three OLED chips (fixed at 104 Hz), and the speed code 111b of the SSD1305. The datasheet figures are images: reading Figure 15-6 needs the PDF opened by eye



## Known limitations to fix

Left over from the last round of work: each one can be fixed without a design decision.

