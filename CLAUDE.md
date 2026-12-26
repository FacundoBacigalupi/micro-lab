# Micro Lab

Extends Logic Lab (`../logic-lab`, kept simple and separate): a web logic circuit simulator where saved circuits are reused as chips, with a wave analyzer and simulated microcontrollers (Arduino Uno, ATtiny85, Raspberry Pi Pico) that compile and run code with components connected to them. The project is finished.

## Project rules

- Commits, code comments and repository files go in **English**. The app's interface is in **Spanish and English**: add every text to both in `src/ui/i18n.ts`.
- `src/engine` has no UI or DOM code, so it can be tested alone and grow other kinds of parts.
- A part is "something with pins". Keep new components (and the future microcontroller) within that model.
- Two runtime dependencies, `avr8js` (the AVR emulator) and `rp2040js` (the RP2040 emulator, approved for the Pico); say why before adding another.
- The gates part runs entirely in the browser, with no server. So does compiling for the Uno and the ATtiny85 when the compiler's files are there (`compiler/`, `src/ui/compile-worker.ts`); the Pico and other libraries need `server/compile.ts`, which calls a local `arduino-cli`. It runs other people's input through a program, so keep it limited to this machine.
- Time is simulated: anything that changes on its own goes through `Simulator.advance`, not browser timers.
- Fixes to what both projects share are not copied automatically: ask before changing Logic Lab.

## Where things are

| Document | Contents |
|---|---|
| [Docs/usage.md](Docs/usage.md) | Controls and behaviour, from the user's side |
| [Docs/extensions.md](Docs/extensions.md) | How to make and share extensions (circuit packs) |
| [Docs/architecture.md](Docs/architecture.md) | Modules, simulation, chips, routing and storage |
| [Docs/development.md](Docs/development.md) | Commands, tests and how to add parts or examples |
| [Docs/limitations.md](Docs/limitations.md) | What it does not do and what was not checked |

## Commands

```bash
npm run dev       # dev server
npm test          # engine, examples and router
npm run build     # type check and static build
npm run sketches  # recompile sketches/*.ino for the examples (needs arduino-cli)
npm run check:editor  # drives the editor in headless Edge (needs npm run dev running)
```

## When changing something

- Run `npm test` and `npm run build`; try interface changes in a browser.
- Pins of the built-in examples are wired by index, also in circuits users have saved: do not reorder or remove them.
- Saved libraries live in users' browsers: keep old data loading when the model changes.
- Update the matching document, and [Docs/limitations.md](Docs/limitations.md) if a limitation changes.
- Small commits, one per topic.
