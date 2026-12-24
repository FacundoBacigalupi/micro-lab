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
});
