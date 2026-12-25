import { KEYS } from '../engine/keypad';
import { cleanPanel, fitKey, KEY_SIDE, PANEL_AREA, PANEL_AT, PANEL_KEYS, PANEL_TEXT, panelKeyAt, panelSize, PIANO_HOLD, pianoPanel, type PanelKey } from '../engine/panel';
import type { Part } from '../engine/types';
import { drawPart } from './draw';
import { t } from './i18n';
import { keyFace, keyName } from './keys';

/** A key being designed, with the key of the keyboard that holds it. */
export type Draft = PanelKey & { hold: string };

const GREY = '#4a4f63';
const grid = (): Draft[] => KEYS.map((text, key) => ({ key, x: (key % 4) * 31, y: 10 + Math.floor(key / 4) * 31, w: 26, h: 26, color: GREY, text, hold: '' }));
const piano = (): Draft[] => pianoPanel().map((k) => ({ ...k, hold: PIANO_HOLD[k.key] }));

function drums(): Draft[] {
  const [brass, red, white, blue] = ['#d9b44a', '#c2475a', '#e8e6df', '#3b5bb5'];
  const pads: [string, string, number, number, number, string][] = [
    [t('drumKick'), ' ', 122, 72, 72, blue], [t('drumSnare'), 's', 52, 76, 62, white], ['Hi-hat', 'a', 0, 66, 48, brass], ['Crash', 'q', 0, 0, 58, brass],
    ['Tom 1', 'w', 66, 10, 54, red], ['Tom 2', 'e', 126, 10, 54, red], ['Tom 3', 'd', 200, 76, 62, red], ['Ride', 'r', 188, 0, 66, brass],
  ];
  return pads.map(([text, hold, x, y, side, color], key) => ({ key, x, y, w: side, h: side, round: true, color, text, hold }));
}

function gamepad(): Draft[] {
  const keys: [string, string, number, number, number, number, string, boolean][] = [
    ['', 'arrowup', 34, 4, 32, 32, GREY, false], ['', 'arrowleft', 0, 38, 32, 32, GREY, false], ['', 'arrowright', 68, 38, 32, 32, GREY, false], ['', 'arrowdown', 34, 72, 32, 32, GREY, false],
    ['Start', 'enter', 116, 74, 52, 26, '#8a8fa3', false], ['B', 'z', 180, 50, 42, 42, '#c2475a', true], ['A', 'x', 226, 20, 42, 42, '#2f9e6b', true],
  ];
  return keys.map(([text, hold, x, y, w, h, color, round], key) => ({ key, x, y, w, h, color, hold, ...(text ? { text } : {}), ...(round ? { round } : {}) }));
}

export const TEMPLATES = { grid, piano, drums, gamepad };

/** The lists to save on the part. */
export function savedPanel(draft: Draft[]): { panel: PanelKey[] | undefined; keys: string[] } {
  const keys = Array.from({ length: PANEL_KEYS }, () => '');
  for (const { key, hold } of draft) keys[key] = hold;
  return { panel: cleanPanel(draft), keys };
}

let closeEditor: (() => void) | null = null;

/** Opens the window where the keys of a keypad are placed; `apply` gets no panel when it is left as the ordinary 4×4 keypad. */
export function openPanelEditor(part: Part, apply: (panel: PanelKey[] | undefined, keys: string[]) => void): void {
  closeEditor?.();
  let draft: Draft[] = part.panel ? part.panel.map((k) => ({ ...k, hold: part.keys?.[k.key] ?? '' })) : grid().map((k) => ({ ...k, hold: part.keys?.[k.key] ?? '' }));
  /** Still the ordinary keypad: nothing of its drawing was changed. */
  let plain = !part.panel;
  let chosen: Draft | undefined = draft[0];

  const overlay = document.createElement('div');
  overlay.className = 'quick';
  overlay.innerHTML = `<div class="quick-box ext panel-editor" role="dialog" aria-modal="true"><header><strong></strong><button class="icon close">✕</button></header>
    <div class="panel-bar"><span class="from"></span>${Object.keys(TEMPLATES).map((name) => `<button data-template="${name}"></button>`).join('')}</div>
    <svg class="panel-stage" tabindex="0"></svg><p class="panel-hint"></p>
    <div class="panel-form">
      <label><span data-name="panelText"></span><input name="text" maxlength="${PANEL_TEXT}" autocomplete="off" spellcheck="false" /></label>
      <label><span data-name="keyLabel"></span><input name="hold" readonly /></label>
      <label><span data-name="panelColor"></span><input name="color" type="color" /></label>
      <label><span data-name="panelShape"></span><select name="shape"><option value="rect"></option><option value="round"></option></select></label>
      <label><span data-name="panelWidth"></span><input name="w" type="number" min="${KEY_SIDE.min}" max="${KEY_SIDE.max}" /></label>
      <label><span data-name="panelHeight"></span><input name="h" type="number" min="${KEY_SIDE.min}" max="${KEY_SIDE.max}" /></label>
      <label><span data-name="panelSlot"></span><select name="slot"></select></label>
    </div>
    <footer><button class="add"></button><button class="remove"></button><i></i><button class="cancel"></button><button class="accept primary"></button></footer></div>`;
  const find = <T extends Element>(selector: string) => overlay.querySelector<T>(selector)!;
  const stage = find<SVGSVGElement>('.panel-stage');
  const field = (name: string) => find<HTMLInputElement>(`[name="${name}"]`);
  const slot = find<HTMLSelectElement>('[name="slot"]');
  find('strong').textContent = t('panelTitle');
  find('.from').textContent = t('panelFrom');
  find('.panel-hint').textContent = t('panelHint');
  find<HTMLElement>('.close').title = t('cancel');
  stage.setAttribute('aria-label', t('panelHint'));
  const names = { grid: 'panelGrid', piano: 'panelPiano', drums: 'panelDrums', gamepad: 'panelGamepad' } as const;
  for (const button of overlay.querySelectorAll<HTMLButtonElement>('[data-template]')) button.textContent = t(names[button.dataset.template as keyof typeof names]);
  for (const span of overlay.querySelectorAll<HTMLElement>('[data-name]')) span.textContent = t(span.dataset.name as 'panelText');
  find('option[value="rect"]').textContent = t('panelRect');
  find('option[value="round"]').textContent = t('panelRound');
  find('.add').textContent = t('panelAdd');
  find('.remove').textContent = t('delete');
  find('.cancel').textContent = t('cancel');
  find('.accept').textContent = t('panelAccept');
  slot.replaceChildren(...KEYS.map((_, key) => new Option(t('panelSlotName', { n: key, row: Math.floor(key / 4) + 1, column: (key % 4) + 1 }), String(key))));
  slot.title = t('panelSlotTip');

  /** What the window shows of the board: it only grows while something is dragged, so that the keys do not move under the pointer. */
  let room = { w: 0, h: 0 };
  let drag: { key: Draft; from: { x: number; y: number }; box: PanelKey; resize: boolean } | null = null;

  const showHold = () => {
    const hold = chosen?.hold ?? '';
    field('hold').value = hold === ' ' ? t('keySpace') : hold && keyFace(hold);
    field('hold').placeholder = document.activeElement === field('hold') ? t('keyPress') : t('keyNone');
  };
  function draw(): void {
    const { panel, keys } = savedPanel(draft);
    const { w, h } = panelSize(draft);
    room = drag ? { w: Math.max(room.w, w), h: Math.max(room.h, h) } : { w: Math.max(w, 340), h: Math.max(h, 170) };
    stage.setAttribute('viewBox', `-12 -12 ${room.w + 24} ${room.h + 24}`);
    let svg = `<g class="part">${drawPart({ ...part, panel, keys }, () => 0)}</g>`;
    if (chosen) {
      const x = PANEL_AT.x + chosen.x;
      const y = PANEL_AT.y + chosen.y;
      svg += `<rect class="panel-chosen" x="${x - 2}" y="${y - 2}" width="${chosen.w + 4}" height="${chosen.h + 4}" rx="4"/><rect class="panel-grip" x="${x + chosen.w - 4}" y="${y + chosen.h - 4}" width="9" height="9" rx="2"/>`;
    }
    stage.innerHTML = svg;
    find<HTMLButtonElement>('.add').disabled = draft.length >= PANEL_KEYS;
    find<HTMLButtonElement>('.remove').disabled = !chosen || draft.length < 2;
    for (const control of overlay.querySelectorAll<HTMLInputElement | HTMLSelectElement>('.panel-form input, .panel-form select')) control.disabled = !chosen;
    if (!chosen) return;
    const fill = (name: string, value: string) => { if (document.activeElement !== field(name) || field(name).type !== 'text' && field(name).type !== 'number') field(name).value = value; };
    fill('text', chosen.text ?? '');
    fill('color', chosen.color);
    fill('w', String(chosen.w));
    fill('h', String(chosen.h));
    fill('shape', chosen.round ? 'round' : 'rect');
    slot.value = String(chosen.key);
    showHold();
  }
  /** Changes the chosen key, which stays inside the area. */
  const change = (values: Partial<Draft>) => {
    if (!chosen) return;
    Object.assign(chosen, fitKey({ ...chosen, ...values }));
    plain = false;
    draw();
  };

  const close = () => {
    window.removeEventListener('keydown', onKey, true);
    overlay.remove();
    closeEditor = null;
  };
  closeEditor = close;
  const accept = () => {
    const { panel, keys } = savedPanel(draft);
    close();
    apply(plain ? undefined : panel, keys);
  };
  const remove = () => {
    if (!chosen || draft.length < 2) return;
    const at = draft.indexOf(chosen);
    draft.splice(at, 1);
    chosen = draft[Math.min(at, draft.length - 1)];
    plain = false;
    draw();
  };
  function add(): void {
    const free = KEYS.findIndex((_, key) => !draft.some((k) => k.key === key));
    if (free < 0) return;
    const { w, h, color, round, x, y } = chosen ?? { w: 32, h: 32, color: GREY, round: false, x: 0, y: 0 };
    // Beside the chosen one, or in a line below them all when it does not fit there.
    const beside = x + w + 6;
    const placed = beside + w <= PANEL_AREA.w ? { x: beside, y } : { x: 0, y: Math.max(...draft.map((k) => k.y + k.h)) + 6 };
    chosen = { ...fitKey({ key: free, ...placed, w, h, color, ...(round ? { round } : {}) }), hold: '' };
    draft.push(chosen);
    plain = false;
    draw();
  }
  const onKey = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    // With the focus lost outside, nothing of the board behind may take the key.
    if (!overlay.contains(target)) {
      event.stopPropagation();
      if (event.key === 'Escape') close();
      else if (event.key === 'Tab') stage.focus();
      return event.preventDefault();
    }
    if (target === field('hold') && !event.ctrlKey && !event.metaKey && !event.altKey && event.key !== 'Escape' && event.key !== 'Tab') {
      event.stopPropagation();
      event.preventDefault();
      const name = keyName(event.key);
      const removes = event.key === 'Delete' || event.key === 'Backspace';
      if (!chosen || (name === null && !removes)) return;
      chosen.hold = removes ? '' : name!;
      stage.focus();
      return draw();
    }
    if (event.key === 'Escape') {
      event.stopPropagation();
      return close();
    }
    if (event.key === 'Tab') {
      const controls = [...overlay.querySelectorAll<HTMLElement>('button, input, select, svg[tabindex]')].filter((e) => !(e as HTMLButtonElement).disabled);
      const next = controls[(controls.indexOf(target) + (event.shiftKey ? -1 : 1) + controls.length) % controls.length];
      event.preventDefault();
      event.stopPropagation();
      return next.focus();
    }
    if (event.target !== stage || !chosen) return;
    const move: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const by = move[event.key];
    if (by) change({ x: chosen.x + by[0], y: chosen.y + by[1] });
    else if (event.key === 'Delete' || event.key === 'Backspace') remove();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  // The shortcuts of the board are not for this window.
  overlay.addEventListener('keydown', (event) => event.stopPropagation());

  const at = (event: PointerEvent) => {
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(stage.getScreenCTM()!.inverse());
    return { x: point.x, y: point.y };
  };
  stage.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const from = at(event);
    const resize = (event.target as Element).classList.contains('panel-grip');
    if (!resize) {
      const hit = panelKeyAt(draft, from.x, from.y)?.key;
      chosen = draft.find((k) => k.key === hit);
    }
    // The field that was being filled in belongs to the key before.
    stage.focus();
    if (chosen) {
      drag = { key: chosen, from, box: { ...chosen }, resize };
      stage.setPointerCapture(event.pointerId);
    }
    draw();
  });
  stage.addEventListener('pointermove', (event) => {
    if (!drag) return;
    const now = at(event);
    const step = (value: number) => Math.round(value / 2) * 2;
    const [dx, dy] = [step(now.x - drag.from.x), step(now.y - drag.from.y)];
    const { box } = drag;
    if (!dx && !dy && drag.key.x === box.x && drag.key.y === box.y && drag.key.w === box.w && drag.key.h === box.h) return;
    change(drag.resize ? { w: Math.min(box.w + dx, PANEL_AREA.w - box.x), h: Math.min(box.h + dy, PANEL_AREA.h - box.y) } : { x: box.x + dx, y: box.y + dy });
  });
  for (const type of ['pointerup', 'pointercancel'] as const) stage.addEventListener(type, () => { drag = null; draw(); });

  field('text').addEventListener('input', () => change({ text: field('text').value || undefined }));
  field('color').addEventListener('input', () => change({ color: field('color').value }));
  field('shape').addEventListener('change', () => change({ round: field('shape').value === 'round' || undefined }));
  for (const name of ['w', 'h'] as const) {
    field(name).addEventListener('change', () => {
      const value = Number(field(name).value);
      if (value > 0) change({ [name]: value });
      if (chosen) field(name).value = String(chosen[name]);
    });
  }
  for (const type of ['focus', 'blur']) field('hold').addEventListener(type, showHold);
  slot.addEventListener('change', () => {
    if (!chosen) return;
    // The key that had that place takes the one that is left.
    const other = draft.find((k) => k.key === Number(slot.value));
    if (other) other.key = chosen.key;
    change({ key: Number(slot.value) });
  });
  for (const button of overlay.querySelectorAll<HTMLButtonElement>('[data-template]')) {
    button.addEventListener('click', () => {
      const name = button.dataset.template as keyof typeof TEMPLATES;
      draft = TEMPLATES[name]();
      plain = name === 'grid';
      chosen = draft[0];
      draw();
    });
  }
  find('.add').addEventListener('click', add);
  find('.remove').addEventListener('click', remove);
  find('.close').addEventListener('click', close);
  find('.cancel').addEventListener('click', close);
  find('.accept').addEventListener('click', accept);
  window.addEventListener('keydown', onKey, true);
  document.body.append(overlay);
  stage.focus();
  draw();
}
