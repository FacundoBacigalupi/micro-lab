# Development

Requires Node.js 22 or later.

```bash
npm start         # install, build if needed, serve and open (what users run)
npm install
npm run dev       # dev server
npm test          # Vitest
npm run build     # type check and build to dist/
npm run preview   # serve the build
```

## Starting it for other people

`scripts/start.mjs` is behind `npm start`, `start.bat`, `start.sh` and `start.command`. It installs the dependencies if `node_modules` is missing, offers `arduino-cli` and the `arduino:avr` core when they are missing (asking first, and never when there is no terminal to answer), builds when `src/`, `public/`, `index.html` or the config are newer than `dist/`, and serves it with `vite preview`, which also answers `/api/compile`. A "no" is remembered in `.micro-lab-no-compiler`. The shell launchers keep LF endings through `.gitattributes`.

## Tests

`tests/engine.test.ts` covers the adder and ALU over all inputs, the memories, the counter, oscillation, state kept across rebuilds and the router going around a part. The editor has no automated tests: try interface changes in a browser.

## Adding a gate

1. Add its name to `GateType` in `types.ts` and its function to `GATES` in `parts.ts`.
2. Add its shape to `gateShape` and its type to `BUILTINS` in `draw.ts`.

## Adding an example

In `examples.ts`, list each part with what feeds its inputs; the layout is automatic. Use `place` to position the parts by hand, add the chip to `EXAMPLES`, its name in both languages to `i18n.ts` and a test.
