# <img src="public/icon.svg" alt="" width="34" align="top"> Micro Lab

> 📚 Educational project, built with the help of AI.

Circuits, signals and, next, a microcontroller in the browser. It grows out of [Logic Lab](https://github.com/FacundoBacigalupi/logic-lab), a simpler simulator of logic gates that stays as its own project. The interface is available in Spanish and English, with dark and light themes.

![Writing the Arduino code next to the circuit, with the serial monitor](Docs/img/code.png)

![Arduino counting on a hex display, with its pins on the wave analyzer](Docs/img/arduino.png)

![Wave analyzer showing a counter](Docs/img/waves.png)

## Features

- Everything in Logic Lab: gates, chips made from your own circuits, built-in examples
- Simulated time, with clocks that flip at exact instants
- An 8×8 LED matrix and a potentiometer to connect to it
- Wave analyzer: connect probes and watch their signals
- An emulated Arduino Uno wired to the circuit, with built-in programs, your own `.hex` or code written and compiled in the page, and a serial monitor you can write to

## Planned

More components and analog signals. See the [TODO](TODO.md).

## Running it

Requires Node.js 22 or later.

```
npm install
npm run dev
```

It opens on port 5180. To compile code, install [arduino-cli](https://arduino.github.io/arduino-cli/) and run `arduino-cli core install arduino:avr`; a static build cannot compile. `npm test` checks the engine and the examples; `npm run build` writes the static site to `dist/`.

## Documentation

[Usage](Docs/usage.md) · [Architecture](Docs/architecture.md) · [Development](Docs/development.md) · [TODO](TODO.md)

## License

[MIT](LICENSE) © 2026 Facundo Bacigalupi.
