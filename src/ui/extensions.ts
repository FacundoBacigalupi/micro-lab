import type { BuiltinType } from '../engine/types';
import { partName } from './draw';
import { t, type Key } from './i18n';

/**
 * An extension is a pack of parts and examples. The ones that are turned on are what the side panel,
 * the menus and the search offer, so the program can be shaped for what it is used for.
 * Parts already on a board keep working when their extension is turned off.
 */
export interface Extension {
  id: string;
  name: Key;
  description: Key;
  /** Cannot be turned off: the program is not much without it. */
  core?: boolean;
  /** Not available yet; listed to show where the program is going. */
  planned?: boolean;
  parts: BuiltinType[];
  /** Built-in examples, in lists with a title; the ids are the ones in the examples, without the `ex-`. */
  examples: { id: string; title: Key; ids: string[] }[];
}

export const EXTENSIONS: Extension[] = [
  { id: 'io', name: 'extIo', description: 'extIoText', core: true, parts: ['switch', 'button', 'clock', 'led', 'high', 'low'], examples: [] },
  {
    id: 'gates',
    name: 'extGates',
    description: 'extGatesText',
    parts: ['not', 'and', 'or', 'nand', 'nor', 'xor', 'xnor'],
    examples: [
      { id: 'math', title: 'arithmetic', ids: ['half-adder', 'full-adder', 'adder-4', 'mux-4', 'decoder-2', 'alu-bit', 'alu-4'] },
      { id: 'memory', title: 'memory', ids: ['sr-latch', 'd-latch', 'd-flip-flop', 'register-4', 'shift-4', 'ram-4', 'counter-4', 'waves'] },
    ],
  },
  { id: 'displays', name: 'extDisplays', description: 'extDisplaysText', parts: ['hex', 'seg7', 'matrix', 'lcd'], examples: [] },
  {
    id: 'arduino-uno',
    name: 'extArduino',
    description: 'extArduinoText',
    parts: ['arduino', 'pot', 'servo'],
    examples: [{ id: 'arduino', title: 'arduinoExamples', ids: ['blink', 'binary', 'echo', 'knob', 'serial', 'fade', 'servo', 'matrix', 'lcd'] }],
  },
  { id: 'analyzer', name: 'extAnalyzer', description: 'extAnalyzerText', parts: ['probe'], examples: [] },
  { id: 'notes', name: 'extNotes', description: 'extNotesText', parts: ['note'], examples: [] },
  { id: 'pico', name: 'extPico', description: 'extPicoText', planned: true, parts: [], examples: [] },
  { id: 'esp32', name: 'extEsp32', description: 'extEsp32Text', planned: true, parts: [], examples: [] },
  { id: 'attiny', name: 'extAttiny', description: 'extAttinyText', planned: true, parts: [], examples: [] },
];

const KEY = 'micro-lab.extensions-off';

/** The ones turned off, so that an extension added later starts turned on. */
const off = new Set<string>(JSON.parse(localStorage.getItem(KEY) ?? '[]') as string[]);

export const isOn = (extension: Extension): boolean => !extension.planned && (extension.core || !off.has(extension.id));

export function toggle(id: string): void {
  if (!off.delete(id)) off.add(id);
  localStorage.setItem(KEY, JSON.stringify([...off]));
}

export const active = (): Extension[] => EXTENSIONS.filter(isOn);

/** Whether the part can be offered: any extension that has it is on, or none has it. */
export function partOffered(type: string): boolean {
  const owners = EXTENSIONS.filter((e) => (e.parts as string[]).includes(type));
  return !owners.length || owners.some(isOn);
}

/** Same for a built-in example, by its id with the `ex-`. */
export function exampleOffered(id: string): boolean {
  const owners = EXTENSIONS.filter((e) => e.examples.some((group) => group.ids.includes(id.replace(/^ex-/, ''))));
  return !owners.length || owners.some(isOn);
}

let dialog: HTMLElement | null = null;

/** The window to see, search and turn extensions on and off; `changed` runs after each switch. */
export function openExtensions(changed: () => void): void {
  dialog?.remove();
  dialog = document.createElement('div');
  dialog.className = 'quick';
  dialog.innerHTML = `<div class="quick-box ext"><header><strong></strong><button class="icon close"></button></header><input autocomplete="off" spellcheck="false" /><div class="ext-list"></div></div>`;
  const box = dialog;
  const input = box.querySelector('input')!;
  const list = box.querySelector<HTMLElement>('.ext-list')!;
  box.querySelector('strong')!.textContent = t('extensions');
  input.placeholder = t('extSearch');
  const close = () => {
    window.removeEventListener('keydown', onKey, true);
    box.remove();
    dialog = null;
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  };
  box.querySelector<HTMLElement>('.close')!.textContent = '✕';
  box.querySelector('.close')!.addEventListener('click', close);
  box.addEventListener('pointerdown', (event) => event.target === box && close());
  window.addEventListener('keydown', onKey, true);

  function draw(): void {
    const query = input.value.trim().toLowerCase();
    const shown = EXTENSIONS.filter((e) => {
      const text = [t(e.name), t(e.description), ...e.parts.map(partName)].join(' ').toLowerCase();
      return !query || text.includes(query);
    });
    list.replaceChildren(
      ...shown.map((extension) => {
        const card = document.createElement('div');
        card.className = 'ext-card' + (isOn(extension) ? ' on' : '');
        const info = document.createElement('div');
        const title = document.createElement('strong');
        title.textContent = t(extension.name);
        const badge = document.createElement('small');
        badge.textContent = extension.planned ? t('extPlanned') : extension.core ? t('extCore') : isOn(extension) ? t('extEnabled') : '';
        const about = document.createElement('p');
        about.textContent = t(extension.description);
        const contents = document.createElement('p');
        contents.className = 'ext-contents';
        const examples = extension.examples.reduce((sum, group) => sum + group.ids.length, 0);
        contents.textContent = [...extension.parts.map(partName), ...(examples ? [t('extExamples', { n: examples })] : [])].join(' · ');
        info.append(title, badge, about, contents);
        const button = document.createElement('button');
        button.textContent = isOn(extension) ? t('extOff') : t('extOn');
        button.disabled = !!extension.planned || !!extension.core;
        button.hidden = !!extension.planned || !!extension.core;
        button.addEventListener('click', () => {
          toggle(extension.id);
          changed();
          draw();
        });
        card.append(info, button);
        return card;
      }),
    );
    if (!shown.length) list.innerHTML = `<p class="ext-none">${t('noMatch')}</p>`;
  }
  input.addEventListener('input', draw);
  document.body.append(box);
  draw();
  input.focus();
}
