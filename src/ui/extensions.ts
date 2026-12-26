import type { BuiltinType } from '../engine/types';
import { partName } from './draw';
import { t, type Key } from './i18n';
import { notify } from './notify';
import * as store from './store';

/**
 * An extension is a pack of parts and examples. The ones that are turned on are what the side panel,
 * the menus and the search offer, so the program can be shaped for what it is used for.
 * Parts already on a board keep working when their extension is turned off.
 */
export interface Extension {
  id: string;
  /** A text key for the built-in ones; the plain text for those that came from a file. */
  name: Key | string;
  description: Key | string;
  /** Installed from a file by the user, so it can be removed. */
  custom?: boolean;
  /** Cannot be turned off: the program is not much without it. */
  core?: boolean;
  /** Not available yet; listed to show where the program is going. */
  parts: BuiltinType[];
  /** Built-in examples, in lists with a title; the ids are the ones in the examples, without the `ex-`. */
  examples: { id: string; title: Key | string; ids: string[] }[];
}

export const extName = (e: Extension): string => (e.custom ? e.name : t(e.name as Key));
export const extAbout = (e: Extension): string => (e.custom ? e.description : t(e.description as Key));
export const groupTitle = (e: Extension, title: string): string => (e.custom ? title : t(title as Key));

const BUILT_IN: Extension[] = [
  { id: 'io', name: 'extIo', description: 'extIoText', core: true, parts: ['switch', 'button', 'clock', 'led', 'high', 'low'], examples: [] },
  { id: 'notes', name: 'extNotes', description: 'extNotesText', core: true, parts: ['note', 'frame'], examples: [] },
  {
    id: 'gates',
    name: 'extGates',
    description: 'extGatesText',
    parts: ['not', 'and', 'or', 'nand', 'nor', 'xor', 'xnor'],
    examples: [
      { id: 'math', title: 'arithmetic', ids: ['half-adder', 'full-adder', 'adder-4', 'mux-4', 'mux-8', 'decoder-2', 'alu-bit', 'alu-4'] },
      { id: 'memory', title: 'memory', ids: ['sr-latch', 'd-latch', 'd-flip-flop', 'register-4', 'register-8', 'shift-4', 'ram-4', 'counter-4', 'waves'] },
      { id: 'computer', title: 'computer', ids: ['rom-8', 'cpu', 'cpu-jump', 'cpu-ram', 'cpu-pc', 'cpu-control', 'cpu-operands', 'rom-fibonacci', 'cpu-sum-8', 'cpu-carry'] },
      { id: 'timing', title: 'timing', ids: ['ring'] },
    ],
  },
  { id: 'displays', name: 'extDisplays', description: 'extDisplaysText', parts: ['hex', 'seg7'], examples: [{ id: 'displays', title: 'displayExamples', ids: ['seg7'] }] },
  { id: 'peripherals', name: 'extPeripherals', description: 'extPeripheralsText', parts: ['pot', 'servo', 'buzzer', 'matrix', 'lcd', 'oled', 'oledspi', 'oled1327', 'thermo', 'rtc', 'eeprom', 'shift595', 'stepper', 'ranger', 'encoder', 'keypad', 'dht11'], examples: [] },
  {
    id: 'arduino-uno',
    name: 'extArduino',
    description: 'extArduinoText',
    parts: ['arduino'],
    examples: [{ id: 'arduino', title: 'arduinoExamples', ids: ['blink', 'binary', 'echo', 'knob', 'serial', 'fade', 'servo', 'matrix', 'lcd', 'buzzer', 'piano', 'drums', 'fibonacci', 'oled', 'oled-spi', 'oled-pixels', 'oled-scroll', 'oled-small', 'oled-64x48', 'oled-sh1106', 'thermo', 'rtc', 'eeprom', 'shift', 'stepper', 'ranger', 'encoder', 'keypad', 'dht11', 'oled-gray', 'breakout'] }],
  },
  { id: 'analyzer', name: 'extAnalyzer', description: 'extAnalyzerText', parts: ['probe'], examples: [] },
  {
    id: 'pico',
    name: 'extPico',
    description: 'extPicoText',
    parts: ['pico'],
    examples: [{ id: 'pico', title: 'picoExamples', ids: ['pico-blink', 'pico-fade', 'pico-oled', 'pico-oled-spi', 'pico-thermo', 'pico-rtc', 'pico-eeprom', 'pico-oled-gray', 'pico-scan'] }],
  },
  {
    id: 'attiny',
    name: 'extAttiny',
    description: 'extAttinyText',
    parts: ['attiny85'],
    examples: [{ id: 'attiny', title: 'attinyExamples', ids: ['tiny-alternate', 'tiny-code', 'tiny-knob', 'tiny-i2c', 'tiny-spi', 'tiny-spi-link', 'tiny-i2c-link', 'tiny-serial'] }],
  },
];

/** The built-in extensions, then the ones installed from files. */
export const allExtensions = (): Extension[] => [
  ...BUILT_IN,
  ...store.userExtensions.map((u): Extension => ({
    id: `user.${u.id}`,
    name: u.name,
    description: u.description,
    custom: true,
    parts: [],
    examples: u.groups.map((g) => ({ id: g.id, title: g.title, ids: g.chips.map((c) => c.id.replace(/^ex-/, '')) })),
  })),
];

const KEY = 'micro-lab.extensions-off';

/** The ones turned off, so that an extension added later starts turned on. */
const off = new Set<string>(store.readStrings(KEY));

export const isOn = (extension: Extension): boolean => (extension.core || !off.has(extension.id));

export function toggle(id: string): void {
  if (!off.delete(id)) off.add(id);
  store.safeSet(KEY, JSON.stringify([...off]));
}

export const active = (): Extension[] => allExtensions().filter(isOn);

/** Whether the part can be offered: any extension that has it is on, or none has it. */
export function partOffered(type: string): boolean {
  const owners = allExtensions().filter((e) => (e.parts as string[]).includes(type));
  return !owners.length || owners.some(isOn);
}

/** Same for a built-in example, by its id with the `ex-`. */
export function exampleOffered(id: string): boolean {
  const owners = allExtensions().filter((e) => e.examples.some((group) => group.ids.includes(id.replace(/^ex-/, ''))));
  return !owners.length || owners.some(isOn);
}

let dialog: HTMLElement | null = null;
/** Closes the window that is open, taking its key listener with it. */
let closeDialog: (() => void) | null = null;

/** The window to see, search and turn extensions on and off; `changed` runs after each switch. */
export function openExtensions(changed: () => void): void {
  closeDialog?.();
  dialog = document.createElement('div');
  dialog.className = 'quick';
  dialog.innerHTML = `<div class="quick-box ext"><header><strong></strong><button class="icon close"></button></header><input autocomplete="off" spellcheck="false" /><div class="ext-list"></div><footer><button class="add-file"></button><input type="file" accept=".json,application/json" hidden /></footer></div>`;
  const box = dialog;
  const input = box.querySelector('input')!;
  const list = box.querySelector<HTMLElement>('.ext-list')!;
  box.querySelector('strong')!.textContent = t('extensions');
  const pick = box.querySelector<HTMLInputElement>('input[type=file]')!;
  const addFile = box.querySelector<HTMLButtonElement>('.add-file')!;
  addFile.textContent = t('extAddFile');
  addFile.addEventListener('click', () => pick.click());
  pick.addEventListener('change', async () => {
    const file = pick.files?.[0];
    pick.value = '';
    if (!file) return;
    try {
      const installed = store.installExtension(await file.text());
      notify(t('extInstalled', { name: installed.name }));
      changed();
      draw();
    } catch (error) {
      notify(t('extInstallFailed', { error: (error as Error).message }), 'error');
    }
  });
  input.placeholder = t('extSearch');
  const close = () => {
    window.removeEventListener('keydown', onKey, true);
    box.remove();
    dialog = null;
    closeDialog = null;
  };
  closeDialog = close;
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
    const shown = allExtensions().filter((e) => {
      const text = [extName(e), extAbout(e), ...e.parts.map(partName)].join(' ').toLowerCase();
      return !query || text.includes(query);
    });
    list.replaceChildren(
      ...shown.map((extension) => {
        const card = document.createElement('div');
        card.className = 'ext-card' + (isOn(extension) ? ' on' : '');
        const info = document.createElement('div');
        const title = document.createElement('strong');
        title.textContent = extName(extension);
        const badge = document.createElement('small');
        badge.textContent = extension.core ? t('extCore') : extension.custom ? t('extFromFile') : isOn(extension) ? t('extEnabled') : '';
        const about = document.createElement('p');
        about.textContent = extAbout(extension);
        const contents = document.createElement('p');
        contents.className = 'ext-contents';
        const examples = extension.examples.reduce((sum, group) => sum + group.ids.length, 0);
        contents.textContent = [...extension.parts.map(partName), ...(examples ? [t('extExamples', { n: examples })] : [])].join(' · ');
        info.append(title, badge, about, contents);
        const button = document.createElement('button');
        button.textContent = isOn(extension) ? t('extOff') : t('extOn');
        button.disabled = !!extension.core;
        button.hidden = !!extension.core;
        button.addEventListener('click', () => {
          toggle(extension.id);
          changed();
          draw();
        });
        const actions = document.createElement('div');
        actions.className = 'ext-actions';
        actions.append(button);
        if (extension.custom) {
          const remove = document.createElement('button');
          remove.textContent = t('extRemove');
          remove.addEventListener('click', () => {
            store.removeExtension(extension.id.replace(/^user\./, ''));
            changed();
            draw();
          });
          actions.append(remove);
        }
        card.append(info, actions);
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
