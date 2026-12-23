# TODO

## Gates

## Project


## Extensions

- [ ] Pico: the fast path is a compiler (`src/engine/pico-fast.ts`, `pico-blocks.ts`, `pico-ops.ts`): instructions are decoded once into tables and hot code (24 visits) is turned into JavaScript blocks with the registers and flags in local variables, forward branches as exits, calls and returns followed and counted loops closed inside the block; flash writes drop the tables, and a careful variant of each block keeps alarms and interrupts exact to the cycle (tested against the full decoder, including self-modifying code, interrupts and code in the RAM). Blocks go on after peripheral accesses, and the hot ones (SIO pins and spin locks, the control and pad registers of the pins, the UART data and flags, the timer counter) go through lean models of our own in `src/engine/pico-io.ts` that change the same fields of the library's objects and call the same pin listeners, tested against the library on random accesses (`tests/pico-io.test.ts`, checked by mutation). Measured with `scripts/bench-pico.mjs` on a slow, very noisy machine (the same program varies by 2 times between runs; interleaved rounds, median and best, old = before the lean models): compute loop about x2 of real time at 200 MHz (no change), Thumb blink about x4, `digitalWrite()` toggling x0.17-0.24 to x0.23-0.31 (1.2 to 1.5 times faster), `Serial1.println` loop x0.10-0.12 to x0.11-0.13 (within noise: the lean models and not leaving the fast path after each critical section remove work, but no measurable speed). Real time is not reached for those two loops. Where the time goes (profile and counts): one `digitalWrite()` is about 50 instructions, 5 peripheral accesses (arduino-pico rewrites the pad and the function select of the pin every time) and 8 block entries, and one `Serial1.println` about 40 accesses and 60 entries; each access still costs about 100 ns and each block entry about as much, because the blocks are short (a taken forward branch, a call target or a return starts another block) and every exit goes back to the dispatch loop. Next step: make blocks longer (compile both sides of a forward branch into one block as a tree, or chain a block into the next one without going back to the loop) and call the SIO and pad models straight from the block code without the clock bookkeeping of `io` when no pin listener can fire; not done. Not verified: speed on a normal computer; a flash write by DMA in the middle of a block (only simulated with a pin listener)

## Running it locally

Everyone hosts it on their own machine, so it has to be easy to install and open.

- [ ] Try the installer on macOS and with `winget` on a machine without `arduino-cli` (the Linux path was run for real in Ubuntu 24.04 under WSL on 2026-12-23: it asked, installed `arduino-cli` into `~/.local/bin`, the AVR core and the libraries, built the page and answered `/api/compile`, and for the Pico it offered the core with its address and folder; the Pico core was also installed for real into an empty data folder on Windows and compiled a sketch). Still unrun: `brew install arduino-cli` (macOS), `winget install --id ArduinoSA.CLI`, and a macOS `start.command` downloaded as a zip, which Gatekeeper blocks until it is opened once from the context menu

## Microcontroller

- [ ] Compare with silicon or with the figures of the documents what the datasheets leave open (listed in the end of `Docs/usage.md`): whether USCK moves on a timer 0 compare match with `USICS1:0` = 01 (the emulation says no), when the start detector begins to hold SCL (Figure 15-6 of the ATtiny85 datasheet against its text; the emulation holds at once), what the SSD1309 content scroll (`2Ch`/`2Dh`) leaves in the freed column, the scroll frame rate of the three OLED chips (fixed at 104 Hz), and the speed code 111b of the SSD1305. The datasheet figures are images: reading Figure 15-6 needs the PDF opened by eye



## Known limitations to fix

Left over from the last round of work: each one can be fixed without a design decision.

