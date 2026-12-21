# <img src="public/icon.svg" alt="" width="34" align="top"> Micro Lab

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
- An emulated Arduino Uno wired to the circuit, with built-in programs, your own `.hex` or code written and compiled in the page, and a serial monitor you can write to

## Planned

More components. See the [TODO](TODO.md).

## Running it

Requires Node.js 22 or later.

```
npm install
npm run dev
```

It opens on port 5180. To compile code, install [arduino-cli](https://arduino.github.io/arduino-cli/) and run `arduino-cli core install arduino:avr` and `arduino-cli lib install Servo LiquidCrystal`; a static build cannot compile. `npm test` checks the engine and the examples; `npm run build` writes the static site to `dist/`.

## Documentation

[Usage](Docs/usage.md) · [Architecture](Docs/architecture.md) · [Development](Docs/development.md) · [TODO](TODO.md)

## License

[MIT](LICENSE) © 2026 Facundo Bacigalupi.
