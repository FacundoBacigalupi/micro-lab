# TODO

## Gates

## Project


## Extensions

- [ ] Pico: the fast path is a compiler (`src/engine/pico-fast.ts`, `pico-blocks.ts`, `pico-ops.ts`): instructions are decoded once into tables and hot code (24 visits) is turned into JavaScript blocks with the registers and flags in local variables, forward branches as exits, calls and returns followed and counted loops closed inside the block; flash writes drop the tables, and a careful variant of each block keeps alarms and interrupts exact to the cycle (tested against the full decoder, including self-modifying code, interrupts and code in the RAM). A block that ends at a known place (a taken forward branch, a call that is not followed, the end of the code it covers) or at a return calls the block that already exists there with the cycles used so far, up to 48 deep, so the dispatch loop is skipped (`digitalWrite()` went from about 8 loop entries per call to one per 48 blocks). Blocks go on after peripheral accesses, and the hot ones (SIO pins, spin locks and divider, the control and pad registers of the pins, the UART data and flags, the timer counter) go through lean models of our own in `src/engine/pico-io.ts`; the ones that no listener can see (`quietRead`/`quietWrite`: a register that changes nothing a pin shows, a lock, the divider, UART flags, the data register when the byte callback does not look at the clock) skip the alarm and interrupt bookkeeping of `io`, though the clock is still brought up with the same sum so the times stay bit for bit the same. Tested against the library on random accesses (`tests/pico-io.test.ts`) and the full decoder on programs cut into short blocks with alarms landing anywhere in a chain and slices ending on every cycle (`tests/pico-fast.test.ts`), both checked by mutation. Measured with `scripts/bench-pico.mjs` (long warm-up: the first second of a run is half as fast as the steady state, so the numbers in earlier versions of this note were too low) on a slow, very noisy machine (the same program varies by 2 times between runs; interleaved rounds, old = the commit before this work): compute loop x3-4 of real time (no change), Thumb blink about x4 (0.9-1.0 times the old speed, within noise: the extra attempt at a quiet access costs a little when the pin does change), `digitalWrite()` toggling x0.5-0.8 to x0.6-1.0 (1.2-1.35 times faster, x1.0-1.07 in the quietest runs), `Serial1.println` loop x0.33-0.6 to x0.5-0.75 (1.3-1.6 times faster). Real time is not reached steadily for those two loops (the first is at the edge, the second about a third short). What is left is flat: block code itself is about 45 % of the time of the print loop, `io` and the models about 25 % and the dispatch loop under 10 %; going further means keeping the registers in locals across blocks (a tree of blocks in one function) or a smaller `io`. Not verified: speed on a normal computer; a flash write by DMA in the middle of a block (only simulated with a pin listener); the examples were opened in a browser and run without errors, but not timed there

## Running it locally

Everyone hosts it on their own machine, so it has to be easy to install and open.

- [ ] Try the installer on macOS and with `winget` on a machine without `arduino-cli` (the Linux path was run for real in Ubuntu 24.04 under WSL on 2026-12-23: it asked, installed `arduino-cli` into `~/.local/bin`, the AVR core and the libraries, built the page and answered `/api/compile`, and for the Pico it offered the core with its address and folder; the Pico core was also installed for real into an empty data folder on Windows and compiled a sketch). Still unrun: `brew install arduino-cli` (macOS), `winget install --id ArduinoSA.CLI`, and a macOS `start.command` downloaded as a zip, which Gatekeeper blocks until it is opened once from the context menu

## Microcontroller

- [ ] Compare with silicon or with the figures of the documents what the datasheets leave open (listed in the end of `Docs/usage.md`): whether USCK moves on a timer 0 compare match with `USICS1:0` = 01 (the emulation says no), when the start detector begins to hold SCL (Figure 15-6 of the ATtiny85 datasheet against its text; the emulation holds at once), what the SSD1309 content scroll (`2Ch`/`2Dh`) leaves in the freed column, the scroll frame rate of the three OLED chips (fixed at 104 Hz), and the speed code 111b of the SSD1305. The datasheet figures are images: reading Figure 15-6 needs the PDF opened by eye



## Known limitations to fix

Left over from the last round of work: each one can be fixed without a design decision.

