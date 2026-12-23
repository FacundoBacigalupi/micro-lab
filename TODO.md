# TODO

## Gates

## Project


## Extensions

- [ ] Pico: calls (`BL`, `BX`, `BLX`), returns (`POP {pc}`) and the accesses to the SIO and the peripherals now run in the burst loop too (the instructions that still take the long way went from 11% to about 0.1% of the cycles on a pin toggler, same results as the full decoder, tested), but a busy loop is still slower than real time at 200 MHz (about x0.3 to x0.6 measured on a loaded machine, where timings varied by half between runs); the add and subtract flags are now plain integer arithmetic and the word loads and stores of the RAM have a short path (about 10% on a busy loop, measured as CPU time of the simulation with a noisy machine, so only roughly: the median of several runs went from x0.21 to x0.24); what is left is the dispatch of the burst loop itself (about 90% of the time is in the one function; the next step would be keeping the flags in local variables and decoding the loop once)

## Running it locally

Everyone hosts it on their own machine, so it has to be easy to install and open.

- [ ] Try the installer on macOS and Linux, and the `winget` path on a machine without `arduino-cli`: only the already-installed path ran here. Written by reading and not run: `brew install arduino-cli` (macOS), the official `install.sh` into `~/.local/bin` (Linux, and macOS without Homebrew), the usual-folders lookup in `scripts/cores.mjs` (`~/.local/bin`, `/opt/homebrew/bin`, `/usr/local/bin`) and `winget install --id ArduinoSA.CLI`. Also unchecked: a macOS `start.command` downloaded as a zip is blocked by Gatekeeper until it is opened once from the context menu

## Microcontroller

- [ ] The core install itself was never run for real: `server/compile.ts` and the page were run end to end against an `arduino-cli` with an empty data folder (the answer names the core, address and folder, and the page asks and installs nothing when declined), but accepting downloads the Pico core (several hundred MB from GitHub), which was not done here


## Known limitations to fix

Left over from the last round of work: each one can be fixed without a design decision.

