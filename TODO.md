# TODO

## Analyzer

- [ ] Probes inside chips are not recorded
- [ ] Cursor to measure times and periods

## Gates

- [ ] Make a chip from a selection, not only from the whole board
- [ ] Keep wires in place when the pins of a chip in use change (they are connected by index)
- [ ] Route wires while dragging (they are drawn as simple elbows until released)
- [ ] Tidier layout for the busiest examples, such as the multiplexer
- [ ] More examples: decoder, shift register, RAM, a small CPU
- [ ] More parts: seven-segment display, constants, buses
- [ ] Challenges: build each piece starting from NAND
- [ ] Touch support (middle and right click have no equivalent)

## Project

- [ ] Publish the site (for example, GitHub Pages)
- [ ] Tests for the editor; only the engine and the router are covered
- [ ] Try export, import and deleting a library chip by hand
- [ ] Vitest fails with "no tests" when started from a path with a lowercase drive letter (`c:\`): use `C:\`

## Microcontroller

- [x] Simulated time and wave analyzer

- [x] Arduino that runs precompiled programs (inputs D2–D7, outputs D8–D13)
- [ ] Pins that change direction, analog inputs, pins 0 and 1
- [ ] Serial monitor
- [ ] Compile sketches (likely a small server running `arduino-cli`)
- [ ] Code editor, serial monitor and more simulated components
