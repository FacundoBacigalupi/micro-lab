# TODO

## Gates

## Project


## Extensions

- [ ] Pico: the fast path is now a compiler (`src/engine/pico-fast.ts`, `pico-blocks.ts`, `pico-ops.ts`): instructions are decoded once into tables and hot code (24 visits) is turned into JavaScript blocks with the registers and flags in local variables, forward branches as exits, calls and returns followed and counted loops closed inside the block; flash writes drop the tables, and a careful variant of each block keeps alarms and interrupts exact to the cycle (tested against the full decoder, including self-modifying code and interrupts). Measured as CPU time on a slow and noisy machine (interleaved runs, median, old loop against new): a compute loop went from about x0.25 to about x1 of real time at 200 MHz (about 4 times faster), the Thumb blink from x0.4-0.8 to x1.3 or more; blocks now go on after peripheral accesses and run RAM code and interrupt handlers, measured with `scripts/bench-pico.mjs` (7 rounds, medians, on the same noisy machine; old = before this work): `digitalWrite()` toggling x0.12 to x0.21 (1.7 times), `Serial1.println` loop x0.08 to x0.09 (1.1 times), compute loop about 1.4 times faster (noise is large), Thumb blink x3.2 to x3.5. Real time is not reached for those two loops and probably not on a normal computer either: each `digitalWrite()` is four peripheral accesses and each `Serial1.println` iteration about twenty, and the rp2040js code behind each one (page lookup, listeners, `checkForUpdates`) costs 100 to 300 ns against the 8 ns of simulated time it stands for. Next step would be replacing those peripherals (SIO, pads, IO_BANK0, UART) with lighter code of our own that is exact for the registers sketches use, or compiling whole runs of accesses; not done. Not verified: speed on a normal computer; a flash write by DMA in the middle of a block (only simulated with a pin listener); mutation tests did not catch a range off by one halfword (`range` high end) or a missing flush at the first RAM decode, which only cost speed or are covered by the stricter checks elsewhere

## Running it locally

Everyone hosts it on their own machine, so it has to be easy to install and open.

- [ ] Try the installer on macOS and with `winget` on a machine without `arduino-cli` (the Linux path was run for real in Ubuntu 24.04 under WSL on 2026-12-23: it asked, installed `arduino-cli` into `~/.local/bin`, the AVR core and the libraries, built the page and answered `/api/compile`, and for the Pico it offered the core with its address and folder; the Pico core was also installed for real into an empty data folder on Windows and compiled a sketch). Still unrun: `brew install arduino-cli` (macOS), `winget install --id ArduinoSA.CLI`, and a macOS `start.command` downloaded as a zip, which Gatekeeper blocks until it is opened once from the context menu

## Microcontroller

- [ ] Compare with silicon or with the figures of the documents what the datasheets leave open (listed in the end of `Docs/usage.md`): whether USCK moves on a timer 0 compare match with `USICS1:0` = 01 (the emulation says no), when the start detector begins to hold SCL (Figure 15-6 of the ATtiny85 datasheet against its text; the emulation holds at once), what the SSD1309 content scroll (`2Ch`/`2Dh`) leaves in the freed column, the scroll frame rate of the three OLED chips (fixed at 104 Hz), and the speed code 111b of the SSD1305. The datasheet figures are images: reading Figure 15-6 needs the PDF opened by eye



## Known limitations to fix

Left over from the last round of work: each one can be fixed without a design decision.

