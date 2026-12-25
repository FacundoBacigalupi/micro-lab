import { beforeAll, describe, expect, it, vi } from 'vitest';

const data = new Map<string, string>();
vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
vi.stubGlobal('navigator', { language: 'en' });

let drawPart: typeof import('../src/ui/draw').drawPart;
let BUILTINS: typeof import('../src/ui/draw').BUILTINS;
let escapeHtml: typeof import('../src/ui/draw').escapeHtml;
let num: typeof import('../src/ui/draw').num;
let cleanChip: typeof import('../src/ui/sanitize').cleanChip;
let cleanPart: typeof import('../src/ui/sanitize').cleanPart;
beforeAll(async () => {
  ({ drawPart, num, BUILTINS, escapeHtml } = await import('../src/ui/draw'));
  ({ cleanChip, cleanPart } = await import('../src/ui/sanitize'));
});

const evil = '1"/><foreignObject><img src="x" onerror="alert(1)"/></foreignObject><text x="0';

describe('data from files is made safe before it is drawn', () => {
  it('keeps only numbers where numbers go', () => {
    const part = cleanPart({ id: 'c', type: 'clock', x: '5<', y: NaN, freq: evil, delay: Infinity, value: 3, label: 'Y', on: 'yes', controller: 'bad' });
    expect(part).toEqual({ id: 'c', type: 'clock', x: 0, y: 0, value: 3, label: 'Y' });
    expect(cleanPart({ id: 1, type: 'led' })).toBeNull();
    expect(cleanPart('x')).toBeNull();
  });

  it('keeps the address of an OLED screen and drops one that is not a number', () => {
    expect(cleanPart({ id: 'o', type: 'oled', x: 0, y: 0, address: 61 })).toEqual({ id: 'o', type: 'oled', x: 0, y: 0, address: 61 });
    expect(cleanPart({ id: 'o', type: 'oled', x: 0, y: 0, address: '61' })).toEqual({ id: 'o', type: 'oled', x: 0, y: 0 });
  });

  it('drops the wires and chips that cannot be read, and keeps old ones as they were', () => {
    const chip = cleanChip({ id: 'a', name: 'A', folder: 'F', ports: { inputs: ['x'], outputs: [] }, circuit: { parts: [{ id: 's', type: 'switch', x: 1, y: 2 }, null], wires: [{ id: 'w', from: { part: 's', pin: 0 }, to: { part: 's', pin: '1' } }] } });
    expect(chip).toEqual({ id: 'a', name: 'A', folder: 'F', ports: { inputs: ['x'], outputs: [] }, circuit: { parts: [{ id: 's', type: 'switch', x: 1, y: 2 }], wires: [] } });
    expect(cleanChip({ id: 'a', name: 'A' })).toBeNull();
  });

  it('draws numbers, never the text of a field', () => {
    expect(num(evil, 7)).toBe(7);
    for (const part of [{ id: 'c', type: 'clock', freq: evil }, { id: 'p', type: 'pot', value: evil }, { id: 'g', type: 'and', delay: evil }, { id: 'f', type: 'frame', w: evil, h: evil }] as unknown as Parameters<typeof drawPart>[0][]) {
      const svg = drawPart(part, () => 0, {});
      expect(svg).not.toContain('<img');
      expect(svg).not.toContain('foreignObject');
    }
  });

  it('cleans a shared library and an extension on the way in', async () => {
    const store = await import('../src/ui/store');
    const chip = { id: 'chip-evil', name: 'Shared', circuit: { parts: [{ id: 'c', type: 'clock', x: 0, y: 0, freq: evil }], wires: [] } };
    store.importLibrary(JSON.stringify({ format: 'logic-lab', version: 1, chips: [chip] }));
    expect(store.library.find((c) => c.id === 'chip-evil')!.circuit.parts[0]).toEqual({ id: 'c', type: 'clock', x: 0, y: 0 });
    expect(() => store.importLibrary(JSON.stringify({ format: 'logic-lab', chips: [{ id: 'x' }] }))).toThrow();
    const ext = store.installExtension(JSON.stringify({ format: 'micro-lab-extension', version: 1, id: 'evil', name: 'Pack', groups: [{ id: '0', title: 'List', chips: [chip] }] }));
    expect(ext.groups[0].chips[0].circuit.parts[0]).toEqual({ id: 'c', type: 'clock', x: 0, y: 0 });
  });
  it('escapes every text field of every part when it is drawn', () => {
    const text = '"/><img src=x onerror=alert(1)><script>alert(1)</script>';
    const fields = { label: text, program: text, source: text, target: text, codeRef: text };
    // Built-in parts, an unknown type and a chip whose name is the text: none may put a tag or an attribute of its own on the board.
    for (const type of [...BUILTINS, text, `chip:${text}`]) {
      for (const lines of [undefined, text]) {
        const svg = drawPart({ id: text, type, x: 0, y: 0, ...fields, ...(lines ? { label: lines } : {}) } as unknown as Parameters<typeof drawPart>[0], () => 0, {});
        expect(svg, type).not.toContain('<img');
        expect(svg, type).not.toContain('<script');
        expect(svg, type).not.toContain('onerror=alert(1)>');
      }
    }
  });

  it('escapes the characters that end an attribute or open a tag', () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&`)).toBe('&#60;a href=&#34;x&#34; onclick=&#39;y&#39;&#62;&#38;');
  });

  it('lets every example through unchanged, drawn notes included', async () => {
    const { EXAMPLES } = await import('../src/engine/examples');
    const { annotate } = await import('../src/ui/annotate');
    const { cleanChip: clean } = await import('../src/ui/sanitize');
    // The notes are placed on first use; both the plain and the annotated example must survive.
    for (const pass of [0, 1]) {
      for (const example of EXAMPLES) {
        const copy = JSON.parse(JSON.stringify(example));
        expect(clean(copy), example.id).toEqual(copy);
      }
      if (pass === 0) annotate(EXAMPLES);
    }
  }, 60000);

  it('keeps out what would stop or hang the page', () => {
    const sw = { id: 's', type: 'switch', x: 0, y: 0 };
    const led = { id: 'l', type: 'led', x: 100, y: 0 };
    const wire = (pin: number, to = 'l', id = 'w') => ({ id, from: { part: 's', pin }, to: { part: to, pin: 0 } });
    // Types that are not parts of the page: names every object has, and unknown ones.
    for (const type of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'nothing', '', 'chip:']) expect(cleanPart({ id: 'p', type, x: 0, y: 0 }), type).toBeNull();
    expect(cleanPart({ id: 'p', type: 'chip:abc', x: 0, y: 0 })).not.toBeNull();
    expect(cleanPart({ id: 'p', type: 'pico', x: 0, y: 0, program: '__proto__', codeRef: 'toString' })).toEqual({ id: 'p', type: 'pico', x: 0, y: 0 });
    // Distances and speeds.
    expect(cleanPart({ id: 'p', type: 'led', x: 1e9, y: -1e308 })).toMatchObject({ x: 20000, y: -20000 });
    expect(cleanPart({ id: 'c', type: 'clock', x: 0, y: 0, freq: 1e12 })!.freq).toBe(1000);
    expect(cleanPart({ id: 'c', type: 'clock', x: 0, y: 0, freq: 0 })!.freq).toBeUndefined();
    expect(cleanPart({ id: 'c', type: 'clock', x: 0, y: 0, freq: -3 })!.freq).toBeUndefined();
    expect(cleanPart({ id: 'c', type: 'clock', x: 0, y: 0, freq: 2 })!.freq).toBe(2);
    expect(cleanPart({ id: 'f', type: 'frame', x: 0, y: 0, w: 1e308, h: -4 })).toMatchObject({ w: 20000, h: 0 });
    // Wires: whole pins from 0, and both parts there.
    const ok = (wires: unknown[]) => cleanChip({ id: 'a', name: 'A', circuit: { parts: [sw, led], wires } })!.circuit.wires.length;
    expect(ok([wire(0)])).toBe(1);
    expect(ok([wire(-1), wire(0.5, 'l', 'w2'), wire(1e9, 'l', 'w3')])).toBe(0);
    expect(ok([wire(0, 'gone'), { id: 'x', from: { part: 'gone', pin: 0 }, to: { part: 'l', pin: 0 } }])).toBe(0);
    // A wire to a part that was dropped goes with it.
    expect(cleanChip({ id: 'a', name: 'A', circuit: { parts: [sw, { id: 'p', type: '__proto__', x: 0, y: 0 }], wires: [wire(0, 'p')] } })!.circuit).toEqual({ parts: [sw], wires: [] });
  });
});
