import { Debugger, type Stoppable } from './debugger';
import type { Mcu, McuModel, PinSpec } from './mcu';
import { modelOf } from './models';
import { Buzzer } from './buzzer';
import { Lcd } from './lcd';
import { Matrix } from './matrix';
import { Eeprom25 } from './eeprom';
import { RealTimeClock } from './rtc';
import { Thermometer } from './thermo';
import { ShiftRegister } from './shift595';
import { StepperMotor } from './stepper';
import { Ranger } from './ranger';
import { Encoder } from './encoder';
import { Keypad } from './keypad';
import { Dht11 } from './dht11';
import { Oled1327 } from './oled1327';
import { Oled, OledSpi, oledRows } from './oled';
import { Servo } from './servo';
import { chipId, chipSlots, GATES, isGate, pinsOf } from './parts';
import type { ChipResolver, Circuit, Part } from './types';

/** Parts that a board asks and waits for within microseconds: their lines, like those of a bus, have no delay in wires. */
const ANSWERS = new Set(['keypad', 'ranger', 'dht11']);
/** A clock that slows down by itself leaves this much more than the slowest path for each half of its period. */
const PACE_MARGIN = 1.1;

/** How long a kind of gate takes next to an AND: an inverter is one stage, a NAND or a NOR is a little faster than an AND (which is a NAND and an inverter), an XOR is several stages. */
const KIND_SPEED: Record<string, number> = { not: 0.5, nand: 0.7, nor: 0.7, and: 1, or: 1, xor: 1.6, xnor: 1.6 };

interface Gate {
  inputs: number[];
  output: number;
  fn: (inputs: number[]) => number;
  /** With a propagation delay: the output this gate is heading to. Undefined while it is where it should be. */
  planned?: number;
  /** The delay set on this gate itself, if any. */
  own?: number;
  /** How long this kind of gate takes compared with the general delay (used when the delays go by kind). */
  speed: number;
  /** Tells an output change that is on its way from one that was cancelled. */
  token: number;
  /** For the element that stands for a wire: its length in px. */
  wire?: number;
  /** For a wire that ends at a gate: that gate. */
  to?: number;
}

/** An output that will change when simulated time gets to `time`. */
interface Pending {
  time: number;
  gate: number;
  value: number;
  token: number;
}

/** A switch, button or clock on the top level of the circuit or inside a chip. */
interface Source {
  path: string;
  part: Part;
  signal: number;
}

/** Something that only listens: it is told the levels of its pins when they may have changed. */
type Device = Matrix | Servo | Lcd | Buzzer | Oled | OledSpi | Eeprom25 | Thermometer | RealTimeClock | ShiftRegister | StepperMotor | Ranger | Encoder | Keypad | Dht11 | Oled1327;

const DEVICES = { matrix: Matrix, servo: Servo, lcd: Lcd, buzzer: Buzzer, oled: Oled, oledspi: OledSpi, eeprom: Eeprom25, thermo: Thermometer, rtc: RealTimeClock, shift595: ShiftRegister, stepper: StepperMotor, ranger: Ranger, encoder: Encoder, keypad: Keypad, dht11: Dht11, oled1327: Oled1327 };

/** A part with several output pins of its own: the levels they have now. The ones with a timer also say when they change next. */
interface Driver {
  levels(time: number): number[];
  nextChange?(time: number): number;
}
const drives = (device: Device): device is Device & Driver => 'levels' in device;

/** The debuggers by chip: a chip goes on from one simulator to the next when the circuit changes. */
const debuggers = new WeakMap<Stoppable, Debugger>();

interface Board {
  key: string;
  path: string;
  model: McuModel;
  arduino: Mcu;
  inputs: number[];
  outputs: number[];
  analog: number[];
  analogOut: number[];
  /** Digital pins listed after the analog ones: what the circuit puts on each and the signal each one drives. */
  late: number[];
  lateOut: number[];
  /** Pins (by index among the inputs) that a sensor on one wire answers on: it pulls the pin low, and the pin is high when it lets go. */
  opens: Map<number, Dht11>;
  /** The signal each input pin of the model shows its level on, so that settling does not look it up again and again. */
  pinOut: number[];
}

/** A number from 0 to 1 that depends only on the text, so that the same circuit always behaves the same. */
function unit(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0) / 4294967296;
}

/**
 * Milliseconds a signal takes to travel 100 px of wire, apart from the delay of the gates: 0 means wires are instant.
 * Read when a circuit is built, since it decides whether wires get a delay element.
 */
let wireDelay = 0;
export function setWireDelay(msPer100px: number): void {
  wireDelay = Math.max(0, msPer100px);
}
export const getWireDelay = (): number => wireDelay;

/** Arduinos are run in slices this long, so that they can talk to each other. */
const SLICE = 1;
/** The step while a chip hears another one (their wires meet): a bit of a bus at 400 kHz lasts 1.25 us, so the chips must look at each other that often. */
const COUPLED_SLICE = 0.001;
/** The step while a part answers a pulse after a time of its own (an ultrasonic sensor): a board that runs a whole slice before the answer is due would hear it late. */
const TIMED_SLICE = 0.005;

/**
 * Flattens a circuit (chips included) into gates and signals, then propagates
 * changes one gate at a time until nothing else changes.
 *
 * Pins are addressed by path: `partId/innerPartId:o0` is output 0 of a part
 * inside a chip instance.
 */
export class Simulator {
  private gates: Gate[] = [];
  private sources: Source[] = [];
  private boards: Board[] = [];
  /** Whether a chip's pins reach the inputs of another one (through wires and gates): then the chips run in fine steps. */
  private coupled = false;
  /** The sensors on one wire, which make the boards run in short slices only while one is being asked or answering. */
  private sensors: (Dht11 | Ranger)[] = [];
  private devices = new Map<string, { inputs: number[]; device: Device; /** Signal of the output pin of a device that has one. */ output?: number; /** The signals of all its output pins. */ outputs: number[]; /** The board and SPI bus it answers on. */ spi?: { board: Board; bus: number } }>();
  private pendingBoards: { path: string; part: Part }[] = [];
  private onEvent?: () => void;
  private pendingDevices: { path: string; type: keyof typeof DEVICES; pins: number; outs: number; rows?: number; controller?: Part['controller']; address?: number }[] = [];
  /** Potentiometer signal -> its level, 0 to 1023. */
  private levels = new Map<number, number>();
  /** Signal 0 is the constant low used by unconnected inputs. */
  private keys: string[] = [''];
  private values: number[] = [0];
  /** How many times each signal changed level since the simulation was made: wires are animated from this, so that a change that came back between two redraws is not lost. */
  private changes: number[] = [];
  private pins = new Map<string, number>();
  private fanout: number[][] = [];
  /** Input or pass-through pin -> the pin that drives it. */
  private alias = new Map<string, string>();
  private signalOf = new Map<string, number>();
  private queue: number[] = [];
  private queued = new Set<number>();
  /** True when the last propagation hit the step limit (the circuit oscillates). */
  unstable = false;

  /** Milliseconds a gate takes to answer; 0 means the signal gets everywhere at once. */
  private gateDelay = 0;
  /** Whether each kind of gate has its own delay, by `KIND_SPEED`. */
  private byKind = false;
  /** How much each gate's delay differs from the nominal one, as a fraction: every gate is made a little different. */
  private variation = 0;
  /** True while the circuit settles on its own at start: no delays. */
  private settling = false;
  private hasOwnDelay = false;
  /** `longestPath` until the delays change. */
  private pathCache?: number;
  private events: Pending[] = [];
  /** Every clock part, each with its own period: when it flips next and the level it holds. */
  private clocks: { signal: number; path: string; own?: number; paced?: boolean; half: number; next: number; level: number }[] = [];
  /** The frequency of a clock that has none of its own, in Hz. */
  private defaultHertz = 1;
  /** Simulated time in milliseconds. */
  time = 0;
  /** Clock flips so far, to know when a redraw is needed. */
  edges = 0;

  constructor(circuit: Circuit, resolve: ChipResolver, previous?: Simulator) {
    const pending: { key: string; path: string }[] = [];
    this.build(circuit, resolve, '', pending, new Set());
    for (const { key } of pending) this.pins.set(key, this.follow(key));
    // Gate inputs were recorded as pin keys; turn them into signal numbers.
    const original = this.gates.length;
    this.gates.forEach((gate, i) => {
      gate.inputs = gate.inputs.map((_, pin) => this.follow(`${this.gatePaths[i]}:i${pin}`));
    });
    // A wire that takes time is a buffer that copies its source after the time the wire's length asks for.
    if (wireDelay > 0) {
      for (let i = 0; i < original; i++) {
        const gate = this.gates[i];
        gate.inputs = gate.inputs.map((signal, pin) => {
          const length = this.lengthTo(`${this.gatePaths[i]}:i${pin}`);
          if (!signal || length <= 0) return signal;
          const key = `${this.gatePaths[i]}:w${pin}`;
          this.gatePaths.push(key);
          const output = this.signal(key);
          this.gates.push({ inputs: [signal], output, fn: (v) => v[0], token: 0, wire: length, to: i, speed: 1 });
          return output;
        });
      }
    }
    // The same for the parts that only show a level (lights, probes and displays), and for the digital pins of screens and
    // boards. The delayed signal remembers the one it copies (`origin`), so that a screen is still found on the bus of a board.
    if (wireDelay > 0) {
      const answers = new Set(this.pendingDevices.filter(({ type }) => ANSWERS.has(type)).map(({ path }) => path));
      const knobs = new Set(this.sources.filter(({ part }) => part.type === 'pot').map(({ signal }) => signal));
      // The level of a knob is a voltage and not a change that travels, and an answer must arrive while the board waits for it.
      const prompt = (key: string) => {
        const signal = this.pins.get(key) ?? 0;
        return knobs.has(signal) || [key, this.keys[signal]].some((pin) => answers.has(pin.slice(0, pin.lastIndexOf(':'))));
      };
      for (const key of [...this.shown, ...this.delayedPins.filter((pin) => !prompt(pin))]) {
        const signal = this.pins.get(key);
        const length = this.lengthTo(key);
        if (!signal || length <= 0) continue;
        this.gatePaths.push(`${key}:w`);
        const output = this.signal(`${key}:w`);
        this.gates.push({ inputs: [signal], output, fn: (v) => v[0], token: 0, wire: length, speed: 1 });
        this.pins.set(key, output);
        this.origin.set(output, this.origin.get(signal) ?? signal);
      }
    }
    this.hasOwnDelay = this.gates.some((gate) => (gate.own ?? 0) > 0 || gate.wire !== undefined);
    this.gates.forEach((gate, i) => {
      for (const signal of gate.inputs) (this.fanout[signal] ??= []).push(i);
    });
    // The gates are reached in the same order with and without delay in wires, so that a latch powers on in the same state.
    if (wireDelay > 0) for (const readers of this.fanout) readers?.sort((a, b) => (this.gates[a].to ?? a) - (this.gates[b].to ?? b));

    if (previous) {
      // Keep the state of memories while the circuit is being edited.
      this.time = previous.time;
      this.edges = previous.edges;
      this.defaultHertz = previous.defaultHertz;
      this.gateDelay = previous.gateDelay;
      this.byKind = previous.byKind;
      this.variation = previous.variation;
      for (let s = 1; s < this.keys.length; s++) {
        const old = previous.signalOf.get(this.keys[s]);
        if (old !== undefined) this.values[s] = previous.values[old];
      }
    }
    // A clock that keeps its path and its frequency keeps its phase while the circuit is being edited.
    this.clocks = this.sources
      .filter((source) => source.part.type === 'clock')
      .map((source) => {
        const own = source.part.freq && source.part.freq > 0 ? source.part.freq : undefined;
        const paced = source.part.paced;
        const half = this.halfOf({ own, paced });
        const old = previous?.clocks.find((c) => c.path === source.path);
        const same = old && old.own === own && old.half === half;
        return { signal: source.signal, path: source.path, own, paced, half, next: same ? old.next : this.time + half, level: old?.level ?? 0 };
      });
    for (const { path, part } of this.pendingBoards) this.boot(path, part, previous);
    for (const { path, type, pins, outs, rows, controller, address } of this.pendingDevices) {
      // Like memories, a device keeps what it shows while the circuit is edited.
      const before = previous?.devices.get(path)?.device;
      // A screen that changed size starts again, as it would on another module.
      const screen = before instanceof OledSpi ? before.screen : before instanceof Oled ? before : undefined;
      const sameSize = !screen || (screen.rows === oledRows(rows) && screen.controller === (controller ?? 'ssd1306') && (screen.address === (address === 0x3d ? 0x3d : 0x3c) || before instanceof OledSpi));
      const device = (sameSize ? before : undefined) ?? (type === 'oled' ? new Oled(rows, controller, address) : type === 'oledspi' ? new OledSpi(rows, controller) : new DEVICES[type]());
      if (device instanceof RealTimeClock) device.timeOf = () => this.time;
      if (device instanceof Oled) device.timeOf = () => this.time;
      else if (device instanceof OledSpi) device.screen.timeOf = () => this.time;
      this.devices.set(path, { inputs: Array.from({ length: pins }, (_, i) => this.pins.get(`${path}:i${i}`) ?? 0), device, output: this.pins.get(`${path}:o0`), outputs: Array.from({ length: outs }, (_, i) => this.pins.get(`${path}:o${i}`)!) });
    }
    this.attachBuses();
    this.coupled = this.findCoupled();
    this.openDrains();
    for (const source of this.sources) {
      // A switch inside a chip starts off, however it was saved, and keeps where it was put.
      if (source.part.type === 'switch') {
        if (!source.path.includes('/')) this.values[source.signal] = source.part.on ? 1 : 0;
      } else if (source.part.type === 'clock') this.values[source.signal] = this.clocks.find((c) => c.signal === source.signal)?.level ?? 0;
      else if (source.part.type === 'high') this.values[source.signal] = 1;
      else if (source.part.type === 'pot') {
        const level = source.part.value ?? 512;
        this.levels.set(source.signal, level);
        // For gates, a potentiometer is high from the middle up.
        this.values[source.signal] = level >= 512 ? 1 : 0;
      }
    }
    // The circuit starts settled, with no delays, so that latches do not begin by oscillating.
    this.settling = true;
    for (const gate of this.gates) if (gate.wire !== undefined) this.values[gate.output] = this.values[gate.inputs[0]];
    this.gates.forEach((gate, i) => gate.wire === undefined && this.enqueue(i));
    this.propagate();
    this.settling = false;
    // A loop that never settles (a ring of an odd number of NOTs) is not wrong when the gates take time: it
    // oscillates, and that is what it is for. Let it run in simulated time instead of leaving it stuck.
    if (this.unstable && this.delayed()) {
      this.unstable = false;
      this.gates.forEach((_, i) => this.enqueue(i));
      this.propagate();
    }
  }

  /**
   * Connects each sensor that answers on a single wire (the DHT11) to the pin of the board that its DATA is wired to: the sensor pulls
   * that pin low as an open drain would, and the pin is high when it lets go (the module has a pull-up), so one wire from the board is
   * enough. A pin that something else is wired to as an input keeps what is wired.
   */
  private openDrains(): void {
    this.sensors = [];
    for (const board of this.boards) board.opens.clear();
    // What a board (or a gate fed by one) drives: a TRIG pin on it can get pulses shorter than a slice.
    const driven = new Set<number>();
    for (const board of this.boards) for (const s of [...board.outputs, ...board.analogOut, ...board.lateOut]) if (s !== undefined) driven.add(s);
    for (const gate of this.gates) driven.add(gate.output);
    // A part fed by what the board drives (a 74HC595 between the board and TRIG) is set by the board for less than a slice too.
    for (let grew = true; grew; ) {
      grew = false;
      for (const { inputs, outputs } of this.devices.values()) {
        if (!inputs.some((s) => driven.has(this.rootOf(s)!))) continue;
        for (const s of outputs) {
          const root = this.rootOf(s);
          if (root !== undefined && !driven.has(root)) {
            driven.add(root);
            grew = true;
          }
        }
      }
    }
    for (const { device, inputs } of this.devices.values()) {
      if (device instanceof Ranger) {
        device.triggered = this.boards.length > 0 && driven.has(this.rootOf(inputs[0])!);
        this.sensors.push(device);
      }
      if (!(device instanceof Dht11)) continue;
      this.sensors.push(device);
      device.wired = false;
      const root = this.rootOf(inputs[0]);
      for (const board of this.boards) {
        const out = root === undefined ? -1 : board.outputs.indexOf(root);
        const index = out < 0 ? -1 : board.model.inputs.indexOf(board.model.outputs[out]);
        if (index >= 0 && !board.inputs[index]) {
          board.opens.set(index, device);
          device.wired = true;
        }
      }
    }
  }

  /** Whether what one chip drives reaches an input of another chip, directly or through gates. */
  private findCoupled(): boolean {
    if (this.boards.length < 2) return false;
    for (const from of this.boards) {
      const seen = new Set<number>();
      const stack = [...from.outputs, ...from.analogOut, ...from.lateOut].filter((s) => s !== undefined);
      while (stack.length) {
        const signal = stack.pop()!;
        if (seen.has(signal)) continue;
        seen.add(signal);
        for (const gate of this.fanout[signal] ?? []) stack.push(this.gates[gate].output);
      }
      for (const to of this.boards) {
        if (to !== from && [...to.inputs, ...to.analog, ...to.late].some((s) => s && seen.has(s))) return true;
      }
    }
    return false;
  }

  /** Puts each screen that is wired to the SDA and SCL pins of a chip on that chip's I²C bus. */
  private attachBuses(): void {
    const screens = [...this.devices.values()].filter((entry) => entry.device instanceof Oled || entry.device instanceof Oled1327 || entry.device instanceof Thermometer || entry.device instanceof RealTimeClock);
    const memories = [...this.devices.values()].filter((entry) => entry.device instanceof Eeprom25 || entry.device instanceof OledSpi);
    for (const entry of memories) entry.spi = undefined;
    // How many inputs are wired to a line, not counting the pin `except`.
    const readers = (line?: number, except?: string) => (line === undefined ? 0 : [...this.pins].filter(([key, value]) => this.rootOf(value) === line && /:i\d+$/.test(key) && key !== except).length);
    for (const board of this.boards) {
      const signal = ({ pin, analog }: PinSpec): number | undefined => (analog ? board.analogOut[board.model.analog.indexOf(pin)] : board.outputs[board.model.outputs.indexOf(pin)]);
      board.model.i2c?.forEach((bus, index) => {
        const sda = signal(bus.sda);
        const scl = signal(bus.scl);
        const wired = screens.filter(({ inputs }) => this.rootOf(inputs[0]) === sda && this.rootOf(inputs[1]) === scl).map(({ device }) => device as Oled | Oled1327 | Thermometer | RealTimeClock);
        board.arduino.attachI2c?.(index, wired);
        // The lines only matter to the circuit if a probe, a gate or the like is wired to them besides the screens.
        board.arduino.watchI2c?.(index, readers(sda) > wired.length || readers(scl) > wired.length);
      });
      board.model.spi?.forEach(({ sck, mosi, miso }, index) => {
        const here = memories.filter(({ inputs }) => this.rootOf(inputs[1]) === signal(sck) && this.rootOf(inputs[2]) === signal(mosi));
        for (const entry of here) entry.spi = { board, bus: index };
        const wired = here.map(({ device }) => device as Eeprom25 | OledSpi);
        board.arduino.attachSpi?.(index, wired);
        // Like I²C: the lines only matter to the circuit if a probe, a gate or the like is wired to them besides the devices.
        const misoIn = `${board.path}:i${board.model.inputs.indexOf(miso.pin)}`;
        const memoriesOut = here.filter(({ output }) => output !== undefined);
        const misoLine = memoriesOut.length ? this.rootOf(memoriesOut[0].output) : this.rootOf(board.inputs[board.model.inputs.indexOf(miso.pin)]);
        board.arduino.watchSpi?.(index, readers(signal(sck)) > here.length || readers(signal(mosi)) > here.length || (misoLine !== undefined && readers(misoLine, misoIn) > 0));
      });
    }
  }

  private gatePaths: string[] = [];
  /** Wire -> its length in px, by the pin it ends on. */
  private wireLength = new Map<string, number>();
  /** Input pins of the parts that only show a level. */
  private shown: string[] = [];
  /** Digital input pins of screens and boards that get a delay too. */
  private delayedPins: string[] = [];
  /** The signal that a delayed one copies, to tell which pins are wired to the same line. */
  private origin = new Map<number, number>();
  private rootOf = (signal: number | undefined): number | undefined => (signal === undefined ? undefined : (this.origin.get(signal) ?? signal));

  private build(
    circuit: Circuit,
    resolve: ChipResolver,
    prefix: string,
    pending: { key: string; path: string }[],
    stack: Set<string>,
  ): void {
    for (const wire of circuit.wires) {
      this.alias.set(`${prefix}${wire.to.part}:i${wire.to.pin}`, `${prefix}${wire.from.part}:o${wire.from.pin}`);
      const a = circuit.parts.find((p) => p.id === wire.from.part);
      const b = circuit.parts.find((p) => p.id === wire.to.part);
      if (wireDelay > 0 && a && b) this.wireLength.set(`${prefix}${wire.to.part}:i${wire.to.pin}`, Math.hypot(a.x - b.x, a.y - b.y));
    }
    for (const part of circuit.parts) {
      const path = prefix + part.id;
      const pins = pinsOf(part, resolve);
      pins.inputs.forEach((_, i) => pending.push({ key: `${path}:i${i}`, path }));
      if (part.type === 'led' || part.type === 'probe' || part.type === 'hex' || part.type === 'seg7') pins.inputs.forEach((_, i) => this.shown.push(`${path}:i${i}`));
      const id = chipId(part.type);
      if (id !== undefined) {
        const chip = resolve(id);
        if (!chip || stack.has(id)) continue;
        const slots = chipSlots(chip);
        // Outer input pin drives the inner switch; inner LED drives the outer output pin. A deleted pin (a null) has nothing inside.
        // With nothing wired outside, the inner switch or button is a source of its own: it can be used by looking inside the chip.
        slots.inputs.forEach((inner, i) => inner && this.alias.has(`${path}:i${i}`) && this.alias.set(`${path}/${inner.id}:o0`, `${path}:i${i}`));
        slots.outputs.forEach((inner, i) => {
          if (!inner) return;
          this.alias.set(`${path}:o${i}`, `${path}/${inner.id}:i0`);
          pending.push({ key: `${path}:o${i}`, path });
        });
        for (const inner of slots.inputs) if (inner) pending.push({ key: `${path}/${inner.id}:o0`, path });
        this.build(chip.circuit, resolve, `${path}/`, pending, new Set(stack).add(id));
      } else if (part.type in DEVICES) {
        this.pendingDevices.push({ path, type: part.type as keyof typeof DEVICES, pins: pins.inputs.length, outs: pins.outputs.length, rows: part.rows, controller: part.controller, address: part.address });
        // The bytes of an SPI bus reach the device at once, so its select, data/command and reset pins must not lag behind them.
        if (part.type !== 'oledspi' && part.type !== 'eeprom') pins.inputs.forEach((_, i) => this.delayedPins.push(`${path}:i${i}`));
        pins.outputs.forEach((_, i) => this.signal(`${path}:o${i}`));
      } else if (modelOf(part.type)) {
        this.pendingBoards.push({ path, part });
        // The pins of an I²C bus are left alone: the board reads them while it drives them.
        const mcu = modelOf(part.type)!;
        const lines = new Set((mcu.i2c ?? []).flatMap((bus) => [bus.sda, bus.scl]).filter((spec) => !spec.analog).map((spec) => mcu.inputs.indexOf(spec.pin)));
        mcu.inputs.forEach((_, i) => {
          if (!lines.has(i)) this.delayedPins.push(`${path}:i${i}`);
        });
        pins.outputs.forEach((_, i) => this.signal(`${path}:o${i}`));
      } else if (isGate(part.type)) {
        this.gatePaths.push(path);
        this.gates.push({ inputs: pins.inputs.map(() => 0), output: this.signal(`${path}:o0`), fn: GATES[part.type], token: 0, own: part.delay, speed: KIND_SPEED[part.type] ?? 1 });
      } else if (pins.outputs.length && !this.alias.has(`${path}:o0`)) {
        this.sources.push({ path, part, signal: this.signal(`${path}:o0`) });
      }
    }
  }

  /** Creates the emulator of a microcontroller part, or keeps the running one. */
  private boot(path: string, part: Part, previous?: Simulator): void {
    const model = modelOf(part.type)!;
    const ref = part.program === 'custom' && !part.code?.length ? part.codeRef : undefined;
    const program = part.program === 'custom' ? (part.code ?? []) : (model.programs[part.program ?? model.defaultProgram] ?? model.programs[model.defaultProgram]);
    const key = `${path} ${ref ?? program.join()}`;
    const kept = previous?.boards.find((b) => b.key === key)?.arduino;
    const arduino = kept ?? model.create(program, this.time, ref);
    // A board flashed with another program keeps its EEPROM, as the chip does; another model starts empty.
    const before = previous?.boards.find((b) => b.path === path && b.model === model)?.arduino.eeprom;
    if (!kept && before && arduino.eeprom?.length === before.length) arduino.eeprom.set(before);
    const board: Board = {
      key,
      path,
      model,
      arduino,
      inputs: model.inputs.map((_, i) => this.pins.get(`${path}:i${i}`) ?? 0),
      outputs: model.outputs.map((_, i) => this.pins.get(`${path}:o${i}`)!),
      analog: model.analog.map((_, i) => this.pins.get(`${path}:i${model.inputs.length + i}`) ?? 0),
      analogOut: model.analog.map((_, i) => this.pins.get(`${path}:o${model.outputs.length + i}`)!),
      late: (model.late ?? []).map((_, i) => this.pins.get(`${path}:i${model.inputs.length + model.analog.length + i}`) ?? 0),
      lateOut: (model.late ?? []).map((_, i) => this.pins.get(`${path}:o${model.outputs.length + model.analog.length + i}`)!),
      opens: new Map(),
      pinOut: model.inputs.map((pin) => this.pins.get(`${path}:o${model.outputs.indexOf(pin)}`)!),
    };
    this.boards.push(board);
    arduino.onChange = (time) => {
      this.time = time;
      this.edges++;
      this.propagate();
      this.onEvent?.();
    };
    // A bus moves thousands of times a second: look only at its two pins, and settle the circuit only if a gate listens to them.
    // The pins of the buses and who listens to them do not change once the circuit is built: work them out once.
    const lines = [...(model.i2c ?? []).flatMap((bus) => [bus.sda, bus.scl]), ...(model.spi ?? []).flatMap((bus) => [bus.sck, bus.mosi])].map(({ pin, analog }) => ({
      pin,
      analog,
      output: analog ? board.analogOut[model.analog.indexOf(pin)] : board.outputs[model.outputs.indexOf(pin)],
      wired: board.inputs[model.inputs.indexOf(pin)],
    }));
    const listeners = new Map<number, boolean>();
    arduino.onLines = (time) => {
      this.time = time;
      this.edges++;
      let listened = false;
      // Something is listening if a gate does, or an input of another chip.
      const heard = (signal: number) => {
        let known = listeners.get(signal);
        if (known === undefined) {
          known = !!this.fanout[signal]?.length || this.boards.some((b) => b !== board && [...b.inputs, ...b.analog, ...b.late].includes(signal));
          listeners.set(signal, known);
        }
        return known;
      };
      for (const { pin, analog, output, wired } of lines) {
        const level = analog ? arduino.analogOutput(pin) ?? this.values[output] : arduino.drive(pin, wired ? this.values[wired] : null);
        if (this.values[output] === level) continue;
        this.set(output, level);
        if (heard(output)) listened = true;
      }
      // What a memory answers on SO follows the bits as the bus shifts them.
      for (const output of this.driveMemories(board)) if (heard(output)) listened = true;
      if (listened) this.propagate();
      this.onEvent?.();
    };
  }

  private signal(key: string): number {
    const signal = this.keys.length;
    this.keys.push(key);
    this.values.push(0);
    this.pins.set(key, signal);
    this.signalOf.set(key, signal);
    return signal;
  }

  /** Follows wires and chip boundaries back to the signal that drives a pin. */
  private follow(key: string): number {
    const seen = new Set<string>();
    let current: string | undefined = key;
    while (current !== undefined && !seen.has(current)) {
      const signal = this.signalOf.get(current);
      if (signal !== undefined) return signal;
      seen.add(current);
      current = this.alias.get(current);
    }
    return 0;
  }

  /** Length in px of the wires that lead to a pin, back to what drives it (through the chips on the way). */
  private lengthTo(key: string): number {
    const seen = new Set<string>();
    let total = 0;
    for (let current: string | undefined = key; current !== undefined && !seen.has(current) && !this.signalOf.has(current); current = this.alias.get(current)) {
      seen.add(current);
      total += this.wireLength.get(current) ?? 0;
    }
    return total;
  }

  private enqueue(gate: number): void {
    if (this.queued.has(gate)) return;
    this.queued.add(gate);
    this.queue.push(gate);
  }

  private set(signal: number, value: number): void {
    if (this.values[signal] === value) return;
    this.values[signal] = value;
    this.changes[signal] = (this.changes[signal] ?? 0) + 1;
    for (const gate of this.fanout[signal] ?? []) {
      // While the circuit settles at start a wire is only a wire: what it carries is at its end at once.
      if (this.settling && this.gates[gate].wire !== undefined) this.set(this.gates[gate].output, value);
      else this.enqueue(gate);
    }
  }

  /** With a delay, a gate that disagrees with its output only plans the change. */
  private scheduleGates(): void {
    for (const index of this.queue) {
      const gate = this.gates[index];
      const value = gate.fn(gate.inputs.map((s) => this.values[s]));
      if (value === (gate.planned ?? this.values[gate.output])) continue;
      gate.planned = value;
      // A newer plan replaces an older one: a pulse shorter than the delay does not get through a gate. A wire only
      // carries: every change that goes in comes out later, so several can be on their way along it.
      if (gate.wire === undefined) gate.token++;
      const event = { time: this.time + this.delayOf(index), gate: index, value, token: gate.token };
      let at = this.events.length;
      while (at > 0 && this.events[at - 1].time > event.time) at--;
      this.events.splice(at, 0, event);
    }
    this.queue = [];
    this.queued.clear();
    this.unstable = false;
  }

  /** Applies the output changes that are due; true if there was any. */
  private flushEvents(now: number): boolean {
    let any = false;
    while (this.events.length && this.events[0].time <= now + 1e-9) {
      const event = this.events.shift()!;
      const gate = this.gates[event.gate];
      if (event.token !== gate.token) continue;
      this.set(gate.output, event.value);
      any = true;
    }
    if (!any) return false;
    this.edges++;
    this.propagate();
    return true;
  }

  /** Time one gate takes to answer: its own or the general delay, made a little different for each gate. */
  private delayOf(index: number): number {
    const gate = this.gates[index];
    if (gate.wire !== undefined) return Math.max(0.001, (wireDelay * gate.wire) / 100);
    // Always a little time, so that a loop of gates cannot go round forever at one instant.
    return Math.max(0.001, (gate.own ?? this.gateDelay * (this.byKind ? gate.speed : 1)) * (1 + this.variation * (unit(this.gatePaths[index]) * 2 - 1)));
  }

  /**
   * The longest time a change can take to cross the circuit, in milliseconds: the delays of the gates along the
   * slowest path. A group of gates that feed each other (a latch, so a flip-flop or a register) is memory: a path ends
   * at its inputs, and a new one starts at its outputs after the time the group takes inside. So a chain of registers
   * is measured stage by stage, as a clock sees it, and not as the sum of all of them.
   */
  longestPath(): number {
    if (this.gateDelay <= 0 && !this.hasOwnDelay) return 0;
    if (this.pathCache !== undefined) return this.pathCache;
    const driver = new Map<number, number>();
    this.gates.forEach((gate, i) => driver.set(gate.output, i));
    const group = this.loops(driver);
    // Whether a gate is in a group that feeds itself.
    const memory = (i: number) => group.sizes.get(group.of[i])! > 1 || this.gates[i].inputs.some((signal) => driver.get(signal) === i);
    const memos = [new Map<number, number>(), new Map<number, number>()];
    const onPath = new Set<number>();
    // The arrival time at the output of a gate. Inside a group only the paths that stay in the group count (`inside`),
    // which is how long the group takes to answer by itself; outside, a group's output counts from that time.
    const arrival = (index: number, inside: boolean): number => {
      const memo = memos[inside ? 1 : 0];
      const known = memo.get(index);
      if (known !== undefined) return known;
      onPath.add(index);
      let before = 0;
      for (const signal of this.gates[index].inputs) {
        const from = driver.get(signal);
        if (from === undefined || onPath.has(from)) continue;
        const same = group.of[from] === group.of[index];
        if (inside && !same) continue;
        before = Math.max(before, memory(from) && !same ? arrival(from, true) : arrival(from, inside));
      }
      onPath.delete(index);
      const total = before + this.delayOf(index);
      memo.set(index, total);
      return total;
    };
    this.pathCache = Math.max(0, ...this.gates.map((_, i) => arrival(i, false)));
    return this.pathCache;
  }

  /** Groups gates that feed each other (strongly connected components): which group each gate is in, and the size of each group. */
  private loops(driver: Map<number, number>): { of: number[]; sizes: Map<number, number> } {
    const count = this.gates.length;
    const index = new Array<number>(count).fill(-1);
    const low = new Array<number>(count).fill(0);
    const of = new Array<number>(count).fill(-1);
    const sizes = new Map<number, number>();
    const stack: number[] = [];
    const open = new Array<boolean>(count).fill(false);
    let next = 0;
    let groups = 0;
    const visit = (v: number): void => {
      index[v] = low[v] = next++;
      stack.push(v);
      open[v] = true;
      // Edges go from the gate that drives an input to the gate that reads it.
      for (const signal of this.gates[v].inputs) {
        const w = driver.get(signal);
        if (w === undefined) continue;
        if (index[w] < 0) {
          visit(w);
          low[v] = Math.min(low[v], low[w]);
        } else if (open[w]) low[v] = Math.min(low[v], index[w]);
      }
      if (low[v] === index[v]) {
        let size = 0;
        for (let w = -1; w !== v; ) {
          w = stack.pop()!;
          open[w] = false;
          of[w] = groups;
          size++;
        }
        sizes.set(groups++, size);
      }
    };
    for (let v = 0; v < count; v++) if (index[v] < 0) visit(v);
    return { of, sizes };
  }

  /** Half the period of a clock in ms: what its frequency asks for, or longer for one that waits for the slowest path. */
  private halfOf({ own, paced }: { own?: number; paced?: boolean }): number {
    const half = 500 / (own ?? this.defaultHertz);
    return paced ? Math.max(half, this.longestPath() * PACE_MARGIN) : half;
  }

  /** Works out again the period of the clocks that wait for the circuit, after the delays changed. */
  private pace(): void {
    for (const clock of this.clocks) {
      const half = this.halfOf(clock);
      if (!clock.paced || half === clock.half) continue;
      clock.half = half;
      clock.next = this.time + half;
    }
  }

  /** When a clock runs slower than its frequency so that the signals arrive in time: the slowest path in ms and the frequency it runs at. */
  slowed(): { path: number; hertz: number } | null {
    const clock = this.clocks.find((c) => c.paced && c.half > 500 / (c.own ?? this.defaultHertz));
    return clock ? { path: this.longestPath(), hertz: 500 / clock.half } : null;
  }

  /** When there is a clock and the signals need longer to cross the circuit than half its period: both times, in ms. */
  tooFast(): { path: number; half: number } | null {
    if (!this.sources.some((s) => s.part.type === 'clock')) return null;
    const path = this.longestPath();
    const half = Math.min(...this.clocks.map((c) => c.half));
    return path > half ? { path, half } : null;
  }

  private delayed(): boolean {
    return !this.settling && (this.gateDelay > 0 || this.hasOwnDelay);
  }

  /**
   * Sets how long gates take to answer, in milliseconds of simulated time (0: instantly),
   * and how much (0 to 1) each gate strays from that. The variation of a gate is fixed by where it is.
   */
  setGateDelay(ms: number, variation = this.variation, byKind = this.byKind): void {
    if (ms === this.gateDelay && variation === this.variation && byKind === this.byKind) return;
    this.gateDelay = ms;
    this.variation = variation;
    this.byKind = byKind;
    this.pathCache = undefined;
    this.pace();
    this.events = [];
    for (const gate of this.gates) {
      gate.planned = undefined;
      gate.token++;
    }
    this.gates.forEach((_, i) => this.enqueue(i));
    this.propagate();
  }

  /** Gates of a loop that did not settle: the circuit is unstable until they do. */
  private stuck = new Set<number>();

  private settleGates(): void {
    if (this.delayed()) {
      this.stuck.clear();
      return this.scheduleGates();
    }
    // Gates cut off by the limit last time are worked out again: what changed since may have let them settle.
    if (this.queue.length) for (const i of this.stuck) this.enqueue(i);
    const limit = this.gates.length * 50 + 100;
    let head = 0;
    while (head < this.queue.length && head < limit) {
      const index = this.queue[head++];
      this.queued.delete(index);
      this.stuck.delete(index);
      const gate = this.gates[index];
      this.set(gate.output, gate.fn(gate.inputs.map((s) => this.values[s])));
    }
    // The gates that were left unsettled stay marked until they are worked out, also when only something else changes later.
    for (let i = head; i < this.queue.length; i++) this.stuck.add(this.queue[i]);
    this.unstable = this.stuck.size > 0;
    this.queue = [];
    this.queued.clear();
  }

  /** Puts the level that each SPI memory answers on its SO pin (of the memories on one board, or of all); returns the signals that changed. */
  private driveMemories(only?: Board): number[] {
    const moved: number[] = [];
    for (const { device, output, spi } of this.devices.values()) {
      if (output === undefined || !spi || (only && spi.board !== only) || !(device instanceof Eeprom25)) continue;
      const level = device.selected() ? (spi.board.arduino.spiMiso?.(spi.bus) ?? 0) : 0;
      if (this.values[output] === level) continue;
      this.set(output, level);
      moved.push(output);
    }
    return moved;
  }

  /** Settles the gates and the pins of the boards, which depend on each other. */
  private propagate(): void {
    for (let round = 0; round < 8; round++) {
      this.settleGates();
      let changed = false;
      for (const board of this.boards) {
        board.model.inputs.forEach((pin, i) => {
          const wired = board.inputs[i];
          // A sensor on one wire pulls the pin low, and the module's pull-up holds it high when it lets go.
          const sensor = board.opens.get(i);
          const level = board.arduino.drive(pin, wired ? this.values[wired] : sensor ? (sensor.pulling(this.time) ? 0 : 1) : null);
          const output = board.pinOut[i];
          if (this.values[output] !== level) {
            this.set(output, level);
            changed = true;
          }
        });
        board.model.late?.forEach((pin, i) => {
          const wired = board.late[i];
          const level = board.arduino.drive(pin, wired ? this.values[wired] : null);
          if (this.values[board.lateOut[i]] !== level) {
            this.set(board.lateOut[i], level);
            changed = true;
          }
        });
      }
      for (const board of this.boards) {
        // Analog pins act as digital pins too: once a program makes one an output, the wire follows it.
        board.analogOut.forEach((output, index) => {
          const level = board.arduino.analogOutput(board.model.analog[index]) ?? ((board.analog[index] ? this.values[board.analog[index]] > 0.5 : board.arduino.pulledUp?.(board.model.analog[index])) ? 1 : 0);
          if (this.values[output] !== level) {
            this.set(output, level);
            changed = true;
          }
        });
        board.analog.forEach((signal, index) => {
          const pin = board.model.analog[index];
          // With nothing wired, a pin with its pull-up on is held high.
          const open = !signal && board.arduino.pulledUp?.(pin);
          board.arduino.setAnalog(pin, open ? 1023 : (this.levels.get(signal) ?? this.values[signal] * 1023));
        });
      }
      // What a memory on SPI answers goes out on its SO pin, bit by bit as the bus shifts it.
      if (this.driveMemories().length) changed = true;
      // The square wave of the clock goes out on its SQW pin.
      for (const { device, output } of this.devices.values()) {
        if (output === undefined || !(device instanceof RealTimeClock)) continue;
        const level = device.level(this.time);
        if (this.values[output] !== level) {
          this.set(output, level);
          changed = true;
        }
      }
      if (!changed) {
        this.stepDevices();
        // What a part with outputs of its own does after hearing its inputs goes to the circuit in another round.
        if (!this.driveDevices()) return;
      }
    }
    // A loop that never settles must still let the devices take in what is due, or `advance` would stay at this instant.
    this.stepDevices();
    this.driveDevices();
    this.unstable = true;
  }

  /** Puts the levels that the devices with outputs of their own show on their signals; true if any of them changed. */
  private driveDevices(): boolean {
    let changed = false;
    for (const { device, outputs } of this.devices.values()) {
      if (!drives(device)) continue;
      device.levels(this.time).forEach((level, i) => {
        if (outputs[i] === undefined || this.values[outputs[i]] === level) return;
        this.set(outputs[i], level);
        changed = true;
      });
    }
    return changed;
  }

  /** Whether the board pin that drives a signal is left alone by its program (it is an input), so that it pulls nothing; a wire from nowhere is the same. */
  private released(signal: number): boolean {
    const root = this.rootOf(signal);
    if (!signal || root === undefined) return true;
    for (const { model, arduino, outputs, lateOut, analogOut } of this.boards) {
      const digital = outputs.indexOf(root);
      if (digital >= 0) return arduino.floating?.(model.outputs[digital]) ?? false;
      const late = lateOut.indexOf(root);
      if (late >= 0) return arduino.floating?.(model.late![late]) ?? false;
      const analog = analogOut.indexOf(root);
      if (analog >= 0) return arduino.analogOutput(model.analog[analog]) === null;
    }
    return false;
  }

  private stepDevices(): void {
    for (const { inputs, device } of this.devices.values()) {
      // The knobs of the sensor on one wire give the temperature and the humidity; with nothing wired it keeps its own.
      if (device instanceof Dht11) {
        device.temperatureLevel = inputs[1] ? (this.levels.get(inputs[1]) ?? this.values[inputs[1]] * 1023) : undefined;
        device.humidityLevel = inputs[2] ? (this.levels.get(inputs[2]) ?? this.values[inputs[2]] * 1023) : undefined;
      }
      if (device instanceof Keypad) {
        // A keypad only feels a column that a board really pulls low: one that is an input does not count as low.
        device.step(inputs.map((signal) => (this.released(signal) ? 1 : this.values[signal])));
        continue;
      }
      // The sensor reads a voltage, not a level: a knob wired to its pin T gives it the whole range; with nothing wired it keeps its own (512).
      if (device instanceof Thermometer) {
        if (inputs[2]) device.level = this.levels.get(inputs[2]) ?? this.values[inputs[2]] * 1023;
      } else if (device instanceof Ranger && inputs[1]) {
        // The same for the distance of an ultrasonic sensor; with nothing wired the object stays where it was put (100 cm).
        device.level = this.levels.get(inputs[1]) ?? this.values[inputs[1]] * 1023;
      }
      // The reset pin of an SPI screen is active low: with no wire on it the screen is not in reset.
      device.step(inputs.map((signal, index) => ((device instanceof OledSpi && index === 4 && !signal) || (device instanceof ShiftRegister && index === 4 && !signal) ? 1 : this.values[signal])), this.time);
    }
  }

  /** Rows lit on the LED matrix at a path. */
  pixels(path: string): number[] {
    const device = this.devices.get(path)?.device;
    return device instanceof Matrix ? device.pixels() : [];
  }

  /** The pixels of the OLED screen at a path: 64 rows of 16 bytes, leftmost pixel in the top bit; and how many times it was written to. */
  screen(path: string): { bits: Uint8Array; version: number; contrast: number } | undefined {
    const device = this.devices.get(path)?.device;
    const screen = device instanceof OledSpi ? device.screen : device;
    return screen instanceof Oled ? { bits: screen.bitmap(), version: screen.version, contrast: screen.contrast } : undefined;
  }

  /** The pixels of the 16-gray screen at a path: 128 rows of 128 levels from 0 to 15, and the contrast. */
  gray(path: string): { levels: Uint8Array; contrast: number } | undefined {
    const device = this.devices.get(path)?.device;
    return device instanceof Oled1327 ? { levels: device.gray(), contrast: device.contrast } : undefined;
  }

  /** `loading` while the emulator of the chip at a path is still being fetched, `failed` if it never came; nothing once it runs. */
  chipStatus(path: string): 'loading' | 'failed' | undefined {
    return this.boards.find((b) => b.path === path)?.arduino.status;
  }

  /** The time (hh:mm:ss) that the clock at a path shows. */
  clockText(path: string): string | undefined {
    const device = this.devices.get(path)?.device;
    return device instanceof RealTimeClock ? device.text : undefined;
  }

  /** The temperature in degrees that the sensor at a path reports. */
  temperature(path: string): number | undefined {
    const device = this.devices.get(path)?.device;
    return device instanceof Thermometer ? device.celsius : undefined;
  }

  /** The bytes stored in the EEPROM at a path. */
  eeprom(path: string): Uint8Array | undefined {
    const device = this.devices.get(path)?.device;
    return device instanceof Eeprom25 ? device.memory : undefined;
  }

  /** How much has been written to all the OLED screens, to know when to draw them again. */
  screenVersion(): number {
    let total = 0;
    for (const { device } of this.devices.values()) if (device instanceof Oled || device instanceof Oled1327 || device instanceof Eeprom25 || device instanceof RealTimeClock) total += device.version;
      else if (device instanceof OledSpi) total += device.screen.version;
    return total;
  }

  /** Pitch in Hz of every buzzer by path; 0 when it is silent. */
  pitches(): Map<string, number> {
    const found = new Map<string, number>();
    for (const [path, { device }] of this.devices) if (device instanceof Buzzer) found.set(path, device.pitch(this.time));
    return found;
  }

  /** How loud every buzzer is, from 0 to 1, by path. */
  loudness(): Map<string, number> {
    const found = new Map<string, number>();
    for (const [path, { device }] of this.devices) if (device instanceof Buzzer) found.set(path, device.loudness(this.time));
    return found;
  }

  /** The buzzers whose sound is noise and not a note. */
  noises(): Set<string> {
    return new Set([...this.devices].filter(([, { device }]) => device instanceof Buzzer && device.noisy(this.time)).map(([path]) => path));
  }

  /** Angle of the servo at a path. */
  angle(path: string): number {
    const device = this.devices.get(path)?.device;
    return device instanceof Servo ? device.angle : 90;
  }

  /** The distance in centimetres that the ultrasonic sensor at a path measures. */
  distance(path: string): number | undefined {
    const device = this.devices.get(path)?.device;
    return device instanceof Ranger ? device.centimetres : undefined;
  }

  /** Where the shaft of the encoder at a path is: detents turned from the start (negative counter clockwise), and whether it is pushed. */
  knob(path: string): { position: number; pushed: boolean } | undefined {
    const device = this.devices.get(path)?.device;
    return device instanceof Encoder ? { position: device.position, pushed: device.pushed } : undefined;
  }

  /** The temperature (whole degrees) and the humidity (whole percent) that the DHT11 at a path reports. */
  climate(path: string): { celsius: number; percent: number } | undefined {
    const device = this.devices.get(path)?.device;
    return device instanceof Dht11 ? { celsius: device.celsius, percent: device.percent } : undefined;
  }

  /** The keys held down on the keypad at a path, as bits (`row * 4 + column`). */
  held(path: string): number | undefined {
    const device = this.devices.get(path)?.device;
    return device instanceof Keypad ? device.held : undefined;
  }

  /** The shaft of the stepper motor at a path: degrees from where it started, and half steps. */
  shaft(path: string): { angle: number; steps: number } | undefined {
    const device = this.devices.get(path)?.device;
    return device instanceof StepperMotor ? device.at(this.time) : undefined;
  }

  /** Text on the screen at a path. */
  lines(path: string): string[] {
    const device = this.devices.get(path)?.device;
    return device instanceof Lcd ? device.lines() : [];
  }

  /** Sets the output of a switch or button, addressed by its path. */
  setSource(path: string, on: boolean): void {
    const source = this.sources.find((s) => s.path === path);
    if (!source) return;
    this.set(source.signal, on ? 1 : 0);
    this.propagate();
  }

  /** Sets the frequency of the clocks that have none of their own; their next edge comes half a period from now. */
  setFrequency(hertz: number): void {
    this.defaultHertz = hertz;
    for (const clock of this.clocks) {
      if (clock.own !== undefined) continue;
      clock.half = this.halfOf(clock);
      clock.next = this.time + clock.half;
    }
  }

  /** When the first clock flips next, or Infinity when the circuit has none. */
  private nextEdge(): number {
    let next = Infinity;
    for (const clock of this.clocks) next = Math.min(next, clock.next);
    return next;
  }

  /** When the next real-time clock changes the level of its SQW pin. */
  private nextSquare(): number {
    let next = Infinity;
    for (const { device, output } of this.devices.values()) {
      if (device instanceof RealTimeClock && output !== undefined) next = Math.min(next, device.nextChange(this.time));
      else if (drives(device) && device.nextChange) next = Math.min(next, device.nextChange(this.time));
    }
    return next;
  }

  /**
   * Lets time pass, flipping the clocks at their exact instants.
   * `onEdge` runs after each flip, while `time` is that instant.
   */
  advance(ms: number, onEdge?: () => void): void {
    if (this.stopped !== undefined) return;
    const end = this.time + ms;
    this.onEvent = onEdge;
    let now = this.time;
    while (now < end) {
      const due = this.events.length ? Math.max(now, this.events[0].time) : Infinity;
      const edge = this.nextEdge();
      // A change the board caused while it ran can already be due: it goes out now, and time does not go back.
      const square = Math.max(this.nextSquare(), now);
      now = Math.min(end, edge, due, square, this.boards.length ? now + (this.coupled ? COUPLED_SLICE : this.sensors.some((s) => s.busy(now)) ? TIMED_SLICE : SLICE) : end);
      const before = this.time;
      let halted = false;
      for (const board of this.boards) {
        board.arduino.run(now);
        if (!board.arduino.core || board.arduino.core.stoppedAt === null) continue;
        // The rest of the circuit waits at the instant the debugger stopped the board.
        now = Math.min(now, Math.max(before, board.arduino.time));
        halted = true;
        break;
      }
      this.time = now;
      if (halted) {
        if (this.flushEvents(now)) onEdge?.();
        this.onEvent = undefined;
        return;
      }
      if (this.flushEvents(now)) onEdge?.();
      if (now === edge) {
        // Every clock due at this instant flips, then the circuit settles once.
        for (const clock of this.clocks) {
          if (clock.next > now) continue;
          clock.level ^= 1;
          clock.next += clock.half;
          this.set(clock.signal, clock.level);
        }
        this.edges++;
        this.propagate();
        onEdge?.();
      } else if (now === square) {
        this.edges++;
        this.propagate();
        onEdge?.();
      }
    }
    this.time = end;
    this.onEvent = undefined;
  }

  /** Jumps to the next clock edge (half a second on if there is no clock). */
  step(onEdge?: () => void): void {
    this.advance(Math.min(this.nextEdge() - this.time, 500), onEdge);
  }

  /** Turns the rotary encoder at a path one detent: `1` clockwise, `-1` counter clockwise. The turn goes out over the next milliseconds. */
  turn(path: string, direction: number): void {
    const device = this.devices.get(path)?.device;
    if (!(device instanceof Encoder)) return;
    device.turn(direction, this.time);
    this.propagate();
  }

  /** Holds down (or lets go of) what can be pressed on a part: bit 0 is the push switch of an encoder, and bit `row * 4 + column` a key of a keypad. */
  press(path: string, mask: number): void {
    const device = this.devices.get(path)?.device;
    if (!(device instanceof Encoder || device instanceof Keypad)) return;
    device.press(mask);
    this.propagate();
  }

  /** Turns the potentiometer at a path. */
  setLevel(path: string, level: number): void {
    const source = this.sources.find((s) => s.path === path);
    if (!source) return;
    this.levels.set(source.signal, level);
    this.set(source.signal, level >= 512 ? 1 : 0);
    this.propagate();
  }

  /** Flips every clock in the circuit now, whatever its period. */
  tick(): void {
    this.edges++;
    for (const clock of this.clocks) {
      clock.level ^= 1;
      this.set(clock.signal, clock.level);
    }
    this.propagate();
  }

  /**
   * Returns the board at a path to its power-on state, keeping its program: the chip starts again (registers, RAM, serial text, timers), the EEPROM of
   * the Uno and the ATtiny85 goes back to FF, and the Pico's EEPROM (the last flash sector) is erased. A change of program keeps all of that, as the
   * chip does; this is the one way to clear it. Returns false when no board is at the path.
   */
  resetBoard(path: string): boolean {
    const index = this.boards.findIndex((b) => b.path === path);
    const part = this.pendingBoards.find((p) => p.path === path)?.part;
    if (index < 0 || !part) return false;
    const [old] = this.boards.splice(index, 1);
    old.arduino.onChange = () => undefined;
    old.arduino.onLines = undefined;
    // `boot` with no previous simulator makes a fresh emulator at the current time (its EEPROM and flash are erased) and puts the board last: move it back.
    this.boot(path, part);
    this.boards.splice(index, 0, this.boards.pop()!);
    this.attachBuses();
    this.openDrains();
    this.propagate();
    return true;
  }

  /** Types text into the serial port of the Arduino at a path. */
  send(path: string, text: string): void {
    this.boards.find((b) => b.path === path)?.arduino.send(text);
  }

  /** The debugger of the board at a path, when its program was compiled with what it needs. It stays the same while the program does. */
  debugger(path: string): Debugger | undefined {
    const core = this.boards.find((b) => b.path === path)?.arduino.core;
    const part = this.pendingBoards.find((p) => p.path === path)?.part;
    if (!core || part?.program !== 'custom' || !part.debug) return undefined;
    let known = debuggers.get(core);
    if (known?.info !== part.debug) debuggers.set(core, (known = new Debugger(core, part.debug)));
    return known;
  }

  /** Lets the stopped boards go on. */
  resume(): void {
    for (const { arduino } of this.boards) if (arduino.core && arduino.core.stoppedAt !== null) (debuggers.get(arduino.core) ?? arduino.core).go();
  }

  /** The path of a board that its debugger has stopped. Time does not pass while there is one. */
  get stopped(): string | undefined {
    return this.boards.find((b) => b.arduino.core && b.arduino.core.stoppedAt !== null)?.path;
  }

  /** The baud rate the board's sketch asked for (0: none yet, or not known). */
  baud(path: string): number {
    return this.boards.find((b) => b.path === path)?.arduino.baud ?? 0;
  }

  /** Serial output of the Arduino at a path. */
  serial(path: string): string {
    return this.boards.find((b) => b.path === path)?.arduino.serial ?? '';
  }

  /** How many times the level of a pin changed since the simulation was made (it only grows). */
  flips(path: string, side: 'i' | 'o', index: number): number {
    const signal = this.pins.get(`${path}:${side}${index}`);
    return signal === undefined ? 0 : (this.changes[signal] ?? 0);
  }

  /** Current level of a pin, e.g. `pin('g1', 'o', 0)`. */
  pin(path: string, side: 'i' | 'o', index: number): number {
    const signal = this.pins.get(`${path}:${side}${index}`);
    return signal === undefined ? 0 : this.values[signal];
  }
}
