import { getWireDelay, type Simulator } from '../engine/simulator';
import type { Circuit, Part } from '../engine/types';
import { arrowPath, drawPart, escapeHtml, num, size, type Extra, type Point } from './draw';
import { t } from './i18n';
import { routeCircuit } from './layout';
import { junctions } from './router';
import { Pulses, crossing, type Track } from './pulses';
import type { Doc } from './store';
import { Scene, type Item } from './scene';

/** What the second pane needs from the page: the open tabs, and a way to make one of them the one being edited. */
export interface SplitHost {
  tabs(): { name: string; doc: Doc }[];
  active(): number;
  /** The simulation of a tab that is not being edited; made if it has none. */
  simOf(index: number): Simulator;
  /** Makes the tab the one being edited, in the main pane, with this view (fitted when none); gives back the view of the tab left. */
  activate(index: number, view?: { x: number; y: number; zoom: number }): { x: number; y: number; zoom: number };
  /** What a part shows besides its pins (a screen, a servo...), read from that tab's simulation. */
  extra(sim: Simulator, part: Part): Extra;
  /** Clock speed factor and whether time is running. */
  running(): boolean;
  /** Whether the pulses along the wires are shown. */
  pulses(): boolean;
  /** A switch of a tab that is not being edited was flipped: keep the boards. */
  save(): void;
}

const KEY = 'micro-lab.split';

/**
 * A second pane beside the board, with another tab in it: it runs live, so two circuits can be watched side by side.
 * Switches and buttons work in it, and the view can be moved and zoomed; pressing a part, a pin or a wire there, Shift+press or a right click makes it the main one in place (the panes swap) and the press goes on as an edit there.
 */
export class Split {
  on = localStorage.getItem(KEY) === '1';
  /** The board shown in the pane; tabs can be closed or moved, so it is found again by itself, not by position. */
  private target?: Doc;
  private get index(): number {
    return this.host.tabs().findIndex((tab) => tab.doc === this.target);
  }
  private view = { x: 40, y: 40, zoom: 1 };
  private sim?: Simulator;
  private drawnEdges = -1;
  private drawnScreens = -1;
  private lastDraw = 0;
  private readonly pulses = new Pulses();
  private tracks: Track[] = [];
  private routed = { key: '', paths: new Map<string, Point[]>() };
  private readonly svg = document.querySelector<SVGSVGElement>('#board2')!;
  private readonly scene = document.querySelector<SVGGElement>('#scene2')!;
  private readonly drawing = new Scene(this.scene);
  private readonly bar = document.querySelector<HTMLElement>('#pane2-bar')!;
  private panning: { x: number; y: number; origin: Point; moved: boolean } | null = null;
  /** The pane is on the left of the main board (it was the main one before it was made so). */
  flipped = false;

  constructor(private readonly host: SplitHost) {
    this.svg.addEventListener('contextmenu', (e) => e.preventDefault());
    this.svg.addEventListener('pointerdown', (e) => this.down(e));
    this.svg.addEventListener('pointermove', (e) => this.move(e));
    this.svg.addEventListener('pointerup', (e) => this.up(e));
    // A press that is taken away (a touch that turns into a scroll, the pointer lost) lets go of the button it holds.
    this.svg.addEventListener('pointercancel', (e) => this.up(e));
    this.svg.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const box = this.svg.getBoundingClientRect();
        const at = { x: e.clientX - box.left, y: e.clientY - box.top };
        const v = this.view;
        const wx = (at.x - v.x) / v.zoom;
        const wy = (at.y - v.y) / v.zoom;
        v.zoom = Math.min(3, Math.max(0.2, v.zoom * Math.exp(-e.deltaY * 0.0015)));
        v.x = at.x - wx * v.zoom;
        v.y = at.y - wy * v.zoom;
        this.draw();
      },
      { passive: false },
    );
    this.bar.addEventListener('change', (e) => {
      const select = e.target as HTMLSelectElement;
      if (select.matches('select')) this.show(Number(select.value));
    });
    this.bar.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('[data-edit]') && this.target) {
        // The tab swaps places with the one being edited, so that nothing jumps on screen.
        this.flipped = !this.flipped;
        const left = host.tabs()[host.active()]?.doc;
        this.view = host.activate(this.index, { ...this.view });
        this.target = left;
        this.barHtml = '';
        this.sync();
        this.draw();
      }
    });
  }

  toggle(): void {
    this.on = !this.on;
    localStorage.setItem(KEY, this.on ? '1' : '0');
    this.target = undefined;
    this.sync();
  }

  /** Shows a tab in the pane: it gets a simulation of its own, and the view is fitted to it. */
  private show(index: number): void {
    this.target = this.host.tabs()[index]?.doc;
    this.drawnEdges = -1;
    this.sync();
    this.fit();
    this.draw();
  }

  /** Keeps the pane in step with the open tabs: call it whenever they change. */
  sync(): void {
    const section = document.querySelector<HTMLElement>('#boards')!;
    section.classList.toggle('split', this.on);
    section.classList.toggle('flip', this.on && this.flipped);
    if (!this.on) return;
    const tabs = this.host.tabs();
    const others = tabs.map((tab, i) => ({ tab, i })).filter(({ i }) => i !== this.host.active());
    const changed = !others.some(({ tab }) => tab.doc === this.target);
    if (changed) this.target = others[0]?.tab.doc;
    // The tab may have a new simulation since it was last shown, so it is asked for every time.
    const index = this.index;
    this.sim = index >= 0 ? this.host.simOf(index) : undefined;
    if (changed) {
      this.drawnEdges = -1;
      this.fit();
    }
    const html = others.length
      ? `<select>${others.map(({ tab, i }) => `<option value="${i}" ${i === index ? 'selected' : ''}>${escapeHtml(tab.name)}</option>`).join('')}</select>` +
        `<button data-edit class="small">${escapeHtml(t('splitEdit'))}</button>`
      : `<span>${escapeHtml(t('splitNone'))}</span>`;
    this.svg.style.visibility = others.length ? '' : 'hidden';
    // The bar is only written when it changes, or an open list of tabs would close on every redraw.
    if (html !== this.barHtml || changed) {
      this.barHtml = html;
      this.bar.innerHTML = html;
      this.draw();
    }
  }

  private circuit(): Circuit | undefined {
    return this.index >= 0 ? this.host.tabs()[this.index]?.doc.circuit : undefined;
  }

  private fit(): void {
    const circuit = this.circuit();
    const box = this.svg.getBoundingClientRect();
    if (!circuit?.parts.length || !box.width) {
      this.view = { x: 40, y: 40, zoom: 1 };
      return;
    }
    const { parts } = circuit;
    const left = Math.min(...parts.map((p) => p.x));
    const top = Math.min(...parts.map((p) => p.y));
    const width = Math.max(...parts.map((p) => p.x + size(p).w)) - left;
    const height = Math.max(...parts.map((p) => p.y + size(p).h + 20)) - top;
    const zoom = Math.min(1.2, (box.width - 80) / width, (box.height - 80) / height);
    this.view = { zoom, x: (box.width - width * zoom) / 2 - left * zoom, y: (box.height - height * zoom) / 2 - top * zoom };
  }

  /** Runs the circuit of the pane for `ms` of simulated time and draws it again if something changed. */
  tick(ms: number, now: number): void {
    const sim = this.sim;
    if (!this.on || !sim || this.index < 0) return;
    if (this.host.running()) sim.advance(ms);
    this.drawPulses();
    const screens = sim.screenVersion();
    if ((sim.edges !== this.drawnEdges || screens !== this.drawnScreens) && now - this.lastDraw >= 50) {
      this.lastDraw = now;
      this.draw();
    }
  }

  /** The pulses live in a layer of their own, so that they move every frame without drawing the board again. */
  private drawPulses(): void {
    const layer = this.scene.querySelector('.pulse-layer');
    const sim = this.sim;
    if (!layer || !sim) return;
    if (!this.host.pulses()) {
      if (layer.firstChild) layer.innerHTML = '';
      this.pulses.clear();
      return;
    }
    this.pulses.observe(this.tracks, (w) => sim.flips(w.from.part, 'o', w.from.pin), (w) => !!sim.pin(w.from.part, 'o', w.from.pin), sim.time);
    const markup = this.pulses.markup(this.tracks, sim.time);
    if (markup || layer.firstChild) layer.innerHTML = markup;
  }

  draw(): void {
    const circuit = this.circuit();
    const sim = this.sim;
    if (!this.on || !circuit || !sim) {
      this.drawing.clear();
      return;
    }
    this.drawnEdges = sim.edges;
    this.drawnScreens = sim.screenVersion();
    const v = this.view;
    this.scene.setAttribute('transform', `translate(${v.x} ${v.y}) scale(${v.zoom})`);
    this.svg.style.backgroundSize = `${20 * v.zoom}px ${20 * v.zoom}px`;
    this.svg.style.backgroundPosition = `${v.x}px ${v.y}px`;
    const key = JSON.stringify([circuit.parts.map((p) => [p.id, p.type, p.x, p.y, p.w, p.h]), circuit.wires]);
    if (key !== this.routed.key) this.routed = { key, paths: routeCircuit(circuit) };
    const { paths } = this.routed;
    const level = (part: string, pin: number) => sim.pin(part, 'o', pin);
    const wire = (w: Circuit['wires'][number]) => {
      const points = paths.get(w.id)!;
      const d = 'M' + points.map((p) => `${p.x} ${p.y}`).join(' L');
      return `<g data-pane-wire="${escapeHtml(w.id)}" class="wire ${level(w.from.part, w.from.pin) ? 'high' : ''}"><path class="grab" d="${d}"/><path class="line" d="${d}"/></g>`;
    };
    const part = (p: Part) =>
      `<g data-part="${escapeHtml(p.id)}" class="part" transform="translate(${num(p.x, 0)} ${num(p.y, 0)})">${drawPart(p, (side, i) => sim.pin(p.id, side, i), this.host.extra(sim, p))}</g>`;
    const behind = (p: Part) => p.type === 'frame' || (p.type === 'note' && !!p.target);
    const nets = new Map<string, Circuit['wires']>();
    for (const w of circuit.wires) nets.set(`${w.from.part}:${w.from.pin}`, [...(nets.get(`${w.from.part}:${w.from.pin}`) ?? []), w]);
    const dots = [...nets].flatMap(([net, wires]) =>
      junctions(wires.map((w) => paths.get(w.id)).filter((path): path is Point[] => !!path)).map(
        (p, i): Item => [`dot ${net} ${i}`, `<circle class="junction ${level(wires[0].from.part, wires[0].from.pin) ? 'high' : ''}" cx="${p.x}" cy="${p.y}" r="3.5"/>`],
      ),
    );
    const arrows = circuit.parts
      .map((p) => arrowPath(p, circuit.parts))
      .filter((d): d is string => d !== null)
      .map((d, i): Item => [`arrow ${i}`, `<path class="callout-arrow" d="${d}"/>`]);
    const parts = (list: Part[]) => list.map((p): Item => [`part ${p.id}`, part(p)]);
    const wires = circuit.wires.filter((w) => paths.has(w.id));
    const live = (w: Circuit['wires'][number]) => level(w.from.part, w.from.pin);
    const at = (id: string) => circuit.parts.find((p) => p.id === id);
    this.tracks = circuit.wires.flatMap((w) => {
      const points = paths.get(w.id);
      return points ? [{ id: w.id, d: 'M' + points.map((p) => `${p.x} ${p.y}`).join(' L'), duration: crossing(at(w.from.part), at(w.to.part), getWireDelay()), wires: [w] }] : [];
    });
    this.drawing.draw([
      ...parts(circuit.parts.filter(behind)),
      // The level is in the name, because a wire that flips changes its place in the order.
      ...wires.filter((w) => !live(w)).map((w): Item => [`low ${w.id}`, wire(w)]),
      ...wires.filter(live).map((w): Item => [`high ${w.id}`, wire(w)]),
      ['pulses', '<g class="pulse-layer"></g>'],
      ...dots,
      ...parts(circuit.parts.filter((p) => !behind(p))),
      ...arrows,
    ]);
    this.drawPulses();
  }

  private down(event: PointerEvent): void {
    const circuit = this.circuit();
    const sim = this.sim;
    if (!circuit || !sim) return;
    const id = (event.target as Element).closest<SVGElement>('[data-part]')?.dataset.part;
    const part = id ? circuit.parts.find((p) => p.id === id) : undefined;
    // Anything but a switch or a button is edited: the tab takes the place of the main board and gets this press.
    // So is a wire, a press with Shift (a box selection) and a right click anywhere (the menus).
    const onWire = !!(event.target as Element).closest('[data-pane-wire]');
    const edits = (!!part && part.type !== 'switch' && part.type !== 'button') || onWire || event.shiftKey || event.button === 2;
    if (edits && (event.button === 0 || event.button === 2) && this.target) return this.takeOver(event);
    this.svg.setPointerCapture(event.pointerId);
    if (part?.type === 'button') {
      sim.setSource(part.id, true);
      this.draw();
      this.pressed = part.id;
      return;
    }
    if (part?.type === 'switch') {
      part.on = !part.on;
      sim.setSource(part.id, part.on);
      this.host.save();
      this.draw();
      return;
    }
    this.panning = { x: event.clientX, y: event.clientY, origin: { x: this.view.x, y: this.view.y }, moved: false };
  }

  /** Swaps the panes without moving anything on screen, and sends the press to the board that now holds this tab. */
  private takeOver(event: PointerEvent): void {
    const left = this.host.tabs()[this.host.active()]?.doc;
    this.flipped = !this.flipped;
    const before = this.host.activate(this.index, { ...this.view });
    // The tab that was being edited takes the pane, as it was seen.
    this.target = left;
    this.view = before;
    this.drawnEdges = -1;
    this.barHtml = '';
    this.sync();
    this.draw();
    const { clientX, clientY, pointerId, pointerType, button, buttons, ctrlKey, shiftKey, altKey, metaKey, isPrimary } = event;
    const init = { bubbles: true, cancelable: true, clientX, clientY, pointerId, pointerType, button, buttons, ctrlKey, shiftKey, altKey, metaKey, isPrimary };
    document.elementFromPoint(clientX, clientY)?.dispatchEvent(new PointerEvent('pointerdown', init));
  }

  private pressed: string | null = null;
  private barHtml = '';

  private move(event: PointerEvent): void {
    const pan = this.panning;
    if (!pan) return;
    pan.moved = true;
    this.view.x = pan.origin.x + event.clientX - pan.x;
    this.view.y = pan.origin.y + event.clientY - pan.y;
    this.draw();
  }

  private up(_event: PointerEvent): void {
    this.panning = null;
    if (this.pressed) {
      this.sim?.setSource(this.pressed, false);
      this.pressed = null;
      this.draw();
    }
  }
}
