# TODO

## Components

- [ ] I²C on the ATtiny85 (it has USI, not TWI)

## Gates

- [ ] A bigger CPU: more registers, a RAM, more than 4 words (it needs a faster router: the 8-word version took 12 s to route)
- [ ] Router: it explores millions of cells in a dense circuit (`ex-cpu-jump`: 170 wires in about 1.3 s; the typed-array heap gave 38 %, while weighted A* and a search box around the two ends did not help); that example is annotated when opened, not when the page loads. A real gain needs a different idea (route nets in parallel in a worker, or a coarser grid for long wires)
- [ ] Buses: the thick line follows only the middle wire and the others stay faint beside it; a trunk that joins every pin, and buses between a chip's grouped pins (`D[0..3]`)

## Project

- [ ] Publish the site: the workflow `.github/workflows/pages.yml` and relative paths are ready, but it has not been run (Pages must be turned on in the repository settings with «GitHub Actions» as the source, then run the workflow by hand); it has no compiler
- [ ] Tests for the editor: `npm run check:editor` drives the real page: point a note, frame a selection, resize it, drag a part, wire two pins, undo and redo, toggle a switch and delete. It also walks the side panel with the arrow keys. It also copies, pastes, duplicates (from the Edit menu) and cuts. It also makes a circuit from the selection. The other menus, opening chips and touch are not covered

## Extensions

- [ ] ATtiny85: polling the `TIFR` flags of timer 1 (only the flags whose interrupt is enabled are raised), `CTC1`/`OCR1C` match flags
- [ ] The status bar warns when the clock is faster than the slowest path through the gates; make it more exact by telling apart the path between registers from chains of them
- [ ] Pico: the cost of busy loops (about 22 million instructions a second in JavaScript, against 125 million on the chip)
- [ ] ESP32: no emulator in JavaScript that I know of
- [ ] Extensions that add parts, which needs code: decide how to run it safely, and ask before installing a toolchain

## Learning and showing off

- [ ] More challenges: a counter (it needs a reset that works without a clock, which is hard to ask for), and broken circuits with memory
- [ ] A mega build that shows what the page can do and gives ideas (Doom itself will not fit an ATmega328P, so something in that spirit)

## Running it locally

Everyone hosts it on their own machine, so it has to be easy to install and open.

- [ ] Try the installer on macOS and Linux, and the `winget` path on a machine without `arduino-cli` (only the already-installed path ran here)
- [ ] An extension that needs a compiler or a toolchain asks before installing it, and says what it is and where it goes

## Signal

- [ ] A pulse drawn travelling along a wire, and delay for wires that end at lights, screens or boards

## Microcontroller

- [ ] Code editor, serial monitor and more simulated components

## Editor comfort

- [ ] Edit in both panes at once (the second pane is for watching and trying switches only)
