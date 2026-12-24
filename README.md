# <img src="public/icon-64.png" alt="" width="34" align="top"> Micro Lab

> 📚 Educational project, built with the help of AI.

Circuits, signals and an Arduino in the browser: write the code, compile it and watch it drive what you wired to it. It grows out of [Logic Lab](https://github.com/FacundoBacigalupi/logic-lab), a simpler simulator of logic gates that stays as its own project. The interface is available in Spanish and English, with dark and light themes.

![8×8 LED matrix driven by an Arduino, with its code next to it](Docs/img/matrix.png)

## Screenshots

<table>
<tr>
<td align="center"><img src="Docs/img/knob.png" alt="A potentiometer changing the speed of a blinking light, with serial monitor and wave analyzer" width="420"><br>Potentiometer, serial monitor and analyzer</td>
<td align="center"><img src="Docs/img/arduino.png" alt="Arduino counting on a hex display" width="420"><br>Counter</td>
</tr>
<tr>
<td align="center"><img src="Docs/img/waves.png" alt="A counter made of flip-flops on the wave analyzer" width="420"><br>Gates on the wave analyzer</td>
<td align="center"><img src="Docs/img/menu.png" alt="Right-click menu to add a gate, with tabs and the folders of the library" width="420"><br>Tabs, menus and folders</td>
</tr>
</table>

## Features

- Everything in Logic Lab: gates, chips made from your own circuits, built-in examples
- Simulated time, with clocks that flip at exact instants
- An 8×8 LED matrix, a 16×2 screen, a servo and a potentiometer to connect to it, and PWM shown as brightness
- Wave analyzer: connect probes, watch their signals and measure them with cursors
- A comfortable editor: tabs you can reorder, folders, right-click menus, quick search (Ctrl+K), recents and favourites, copy and paste, redo, notes, resizable panels, and the code in a tab of its own
- Microcontrollers wired to the circuit: an emulated Arduino Uno, an ATtiny85 and, as a first step, a Raspberry Pi Pico. The Uno runs built-in programs, your own `.hex` or code written and compiled in the page, and a serial monitor you can write to

## Planned

More components. See the [TODO](TODO.md).

## Running it

You host it on your own machine. It needs [Node.js](https://nodejs.org) 22.12 or later (22, 24 or 26 and up) and nothing else.

- **Windows:** double click `start.bat`.
- **macOS:** double click `start.command` (if it is blocked because it came in a zip, right click it and choose Open once, or run `./start.sh`). **Linux:** run `./start.sh`.
- **Any system, from a terminal:** `npm start`.

The first time it installs the dependencies and builds the page; after that it only builds when the source changed. It serves the page on this machine only and opens it in your browser (port 5180, or the next free one).

The examples and everything else work as they are. Writing and compiling your own code in the page needs [arduino-cli](https://arduino.github.io/arduino-cli/) with the `arduino:avr` core: if it is missing, `npm start` tells you and **asks before installing anything**. If you say no it does not ask again (`npm start -- --ask-compiler` asks again). To install it by hand: `arduino-cli core install arduino:avr` and `arduino-cli lib install Servo LiquidCrystal`.

For development: `npm run dev`, `npm test` (engine, examples and router) and `npm run build` (writes the static site to `dist/`; a static build cannot compile code).

## Documentation

[Usage](Docs/usage.md) · [Extensions](Docs/extensions.md) · [Architecture](Docs/architecture.md) · [Development](Docs/development.md) · [TODO](TODO.md)

## License

[MIT](LICENSE) © 2026 Facundo Bacigalupi.
