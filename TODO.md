# TODO

## Analyzer

- [ ] Probes inside chips are not recorded
- [ ] Cursor to measure times and periods

## Components

- [x] 8×8 LED matrix (MAX7219) and potentiometer
- [x] 16×2 LCD screen and servo
- [ ] OLED screen, buzzer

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

- [x] Arduino that runs precompiled programs, with `pinMode` on D2–D13
- [x] Analog inputs A0–A5 and a potentiometer
- [x] PWM shown as brightness
- [ ] A0–A5 as digital outputs, pins 0 and 1
- [x] Code editor and serial monitor
- [x] Send text to the serial port
- [ ] Syntax highlighting
- [x] Compile sketches with a local `arduino-cli`
- [ ] A hosted compiler, to publish the site
- [ ] Code editor, serial monitor and more simulated components

## Editor comfort

- [ ] Right-click menu on the board, on a part, on a wire, on a tab and on the side panel (a right drag still pans)
- [ ] Quick search to add a part by typing its name
- [ ] Recently used parts and circuits, plus pinned favourites
- [ ] Drop a wire on empty board to add the part it should connect to
- [ ] Insert a gate in the middle of a wire
- [ ] Select several parts and move, copy, paste, align or turn them into a chip
- [ ] Redo, and a list of keyboard shortcuts
- [ ] Rename parts and add text notes on the board
