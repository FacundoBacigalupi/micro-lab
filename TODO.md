# TODO

## Gates

## Project


## Extensions

- [ ] Pico: calls (`BL`, `BX`, `BLX`), returns (`POP {pc}`) and the accesses to the SIO and the peripherals now run in the burst loop too (the instructions that still take the long way went from 11% to about 0.1% of the cycles on a pin toggler, same results as the full decoder, tested), but a busy loop is still slower than real time at 200 MHz (about x0.3 to x0.6 measured on a loaded machine, where timings varied by half between runs); the add and subtract flags are now plain integer arithmetic and the word loads and stores of the RAM have a short path (about 10% on a busy loop, measured as CPU time of the simulation with a noisy machine, so only roughly: the median of several runs went from x0.21 to x0.24); what is left is the dispatch of the burst loop itself (about 90% of the time is in the one function; the next step would be keeping the flags in local variables and decoding the loop once)

## Running it locally

Everyone hosts it on their own machine, so it has to be easy to install and open.

- [ ] Try the installer on macOS and with `winget` on a machine without `arduino-cli` (the Linux path was run for real in Ubuntu 24.04 under WSL on 2026-12-23: it asked, installed `arduino-cli` into `~/.local/bin`, the AVR core and the libraries, built the page and answered `/api/compile`, and for the Pico it offered the core with its address and folder; the Pico core was also installed for real into an empty data folder on Windows and compiled a sketch). Still unrun: `brew install arduino-cli` (macOS), `winget install --id ArduinoSA.CLI`, and a macOS `start.command` downloaded as a zip, which Gatekeeper blocks until it is opened once from the context menu

## Microcontroller

- [ ] Compare with silicon or with the figures of the documents what the datasheets leave open (listed in the end of `Docs/usage.md`): whether USCK moves on a timer 0 compare match with `USICS1:0` = 01 (the emulation says no), when the start detector begins to hold SCL (Figure 15-6 of the ATtiny85 datasheet against its text; the emulation holds at once), what the SSD1309 content scroll (`2Ch`/`2Dh`) leaves in the freed column, the scroll frame rate of the three OLED chips (fixed at 104 Hz), and the speed code 111b of the SSD1305. The datasheet figures are images: reading Figure 15-6 needs the PDF opened by eye



## Known limitations to fix

Left over from the last round of work: each one can be fixed without a design decision.

