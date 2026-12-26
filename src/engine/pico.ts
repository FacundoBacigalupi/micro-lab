import type { Stoppable } from './debugger';
import type { I2cDevice } from './i2c';
import type { Mcu, McuModel } from './mcu';
import type { SpiDevice } from './spi';

/** The pins of the circuit: GP0 to GP22 and GP25 (the light on the board), then the analog GP26 to GP28. */
export const DIGITAL = [...Array.from({ length: 23 }, (_, i) => i), 25];
const ANALOG = [26, 27, 28];

type PicoChip = typeof import('./pico-chip');
let loaded: PicoChip | undefined;
let loading: Promise<PicoChip> | undefined;

/** Loads the emulator of the chip (the largest part of the page), once; a page with no Pico never asks for it. */
export function loadPico(): Promise<PicoChip> {
  loading ??= import('./pico-chip').then((module) => (loaded = module));
  return loading;
}

let images: Record<string, number[]> | undefined;

/** Loads the compiled Pico examples, once, and gives the words of one of them. */
export async function loadPicoSketch(ref?: string): Promise<number[]> {
  if (!images) {
    const raw = (await import('./sketches-pico.json')).default as Record<string, string>;
    images = Object.fromEntries(Object.entries(raw).map(([name, bin]) => [name, wordsOf(Uint8Array.from(atob(bin), (c) => c.charCodeAt(0)))]));
  }
  return ref ? (images[ref] ?? []) : [];
}

/**
 * The chip while its emulator is still being loaded: it sits idle and remembers what it is told, and
 * starts the real one with all of that as soon as the emulator arrives.
 */
class LazyPico implements Mcu {
  private inner?: Mcu;
  private now: number;
  private serialText = '';
  private readonly analog = new Map<number, number>();
  private readonly i2c = new Map<number, I2cDevice[]>();
  private readonly i2cWatch = new Map<number, boolean>();
  private readonly spi = new Map<number, SpiDevice[]>();
  private readonly spiWatch = new Map<number, boolean>();
  private sent = '';
  private failed = false;
  private stops?: [number[], (address: number) => boolean];
  /** What a debugger asks for before the chip is there is told to it when it starts. */
  readonly core: Stoppable;
  onChange: (time: number) => void = () => {};
  onLines?: (time: number) => void;

  constructor(
    program: number[],
    start: number,
    ref?: string,
  ) {
    this.now = start;
    const chip = () => this.inner?.core;
    this.core = {
      get stoppedAt() {
        return chip()?.stoppedAt ?? null;
      },
      stopAt: (addresses, accept) => {
        this.stops = [[...addresses], accept];
        chip()?.stopAt(...this.stops);
      },
      go: () => chip()?.go(),
      peek: (address, size) => chip()?.peek(address, size) ?? new Uint8Array(0),
    };
    void Promise.all([loadPico(), ref ? loadPicoSketch(ref) : program]).then(([module, words]) => {
      const chip = module.createPico(words, start);
      chip.onChange = (time) => this.onChange(time);
      chip.onLines = (time) => (this.onLines ?? this.onChange)(time);
      for (const [pin, level] of this.analog) chip.setAnalog(pin, level);
      for (const [bus, devices] of this.i2c) chip.attachI2c?.(bus, devices);
      for (const [bus, watched] of this.i2cWatch) chip.watchI2c?.(bus, watched);
      for (const [bus, devices] of this.spi) chip.attachSpi?.(bus, devices);
      for (const [bus, watched] of this.spiWatch) chip.watchSpi?.(bus, watched);
      if (this.sent) chip.send(this.sent);
      if (this.stops) chip.core?.stopAt(...this.stops);
      this.inner = chip;
      chip.run(this.now);
      this.onChange(chip.time);
    }).catch(() => {
      // The emulator did not arrive (no network, a blocked file): the chip stays idle and says so.
      this.failed = true;
      this.onChange(this.now);
    });
  }

  get status(): 'loading' | 'failed' | undefined {
    return this.inner ? undefined : this.failed ? 'failed' : 'loading';
  }

  get time(): number {
    return this.inner?.time ?? this.now;
  }
  get baud(): number {
    return this.inner?.baud ?? 0;
  }
  get serial(): string {
    return this.inner?.serial ?? this.serialText;
  }
  run(until: number): void {
    this.now = Math.max(this.now, until);
    this.inner?.run(until);
  }
  send(text: string): void {
    if (this.inner) this.inner.send(text);
    else this.sent += text;
  }
  setAnalog(pin: number, level: number): void {
    this.analog.set(pin, level);
    this.inner?.setAnalog(pin, level);
  }
  drive(pin: number, external: number | null): number {
    if (this.inner) return this.inner.drive(pin, external);
    // With no chip yet nothing drives the pins: an I²C line idles high (its pull-up), and every other pin is as wired.
    return external ?? (PICO.i2c!.some((bus) => bus.sda.pin === pin || bus.scl.pin === pin) ? 1 : 0);
  }
  floating(pin: number): boolean {
    // With no chip yet nothing drives any pin.
    return this.inner?.floating?.(pin) ?? true;
  }
  analogOutput(pin: number): number | null {
    return this.inner ? this.inner.analogOutput(pin) : null;
  }
  attachI2c(bus: number, devices: I2cDevice[]): void {
    this.i2c.set(bus, devices);
    this.inner?.attachI2c?.(bus, devices);
  }
  watchI2c(bus: number, watched: boolean): void {
    this.i2cWatch.set(bus, watched);
    this.inner?.watchI2c?.(bus, watched);
  }
  attachSpi(bus: number, devices: SpiDevice[]): void {
    this.spi.set(bus, devices);
    this.inner?.attachSpi?.(bus, devices);
  }
  watchSpi(bus: number, watched: boolean): void {
    this.spiWatch.set(bus, watched);
    this.inner?.watchSpi?.(bus, watched);
  }
  spiMiso(bus: number): number {
    return this.inner?.spiMiso?.(bus) ?? 0;
  }
}

/** Reads a binary image (`.bin`) as the words the part keeps. */
export function wordsOf(bytes: Uint8Array): number[] {
  const padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
  padded.set(bytes);
  const view = new DataView(padded.buffer);
  return Array.from({ length: padded.length / 4 }, (_, i) => view.getUint32(i * 4, true));
}

/** What a part runs before it has any code: it sleeps and leaves every pin as an input. */
export const PICO_PROGRAMS: Record<string, number[]> = {
  picoIdle: [
    0xe7febf30, // wfi ; b .
  ],
};

/** A program written by hand in Thumb, for the tests: GP25 on and off about 40 000 times a second. */
export const PICO_TEST_BLINK = {
  picoBlink: [
    0x21054805, // ldr r0, =IO_BANK0 GPIO25_CTRL ; movs r1, #5
    0x4a056001, // str r1, [r0] (function SIO) ; ldr r2, =SIO_BASE
    0x06492101, // movs r1, #1 ; lsls r1, r1, #25
    0x61d16251, // str r1, [r2, #0x24] (OE set) ; loop: str r1, [r2, #0x1c] (OUT xor)
    0x3b014b03, // ldr r3, =count ; wait: subs r3, #1
    0xe7fad1fd, // bne wait ; b loop
    0x400140cc, // IO_BANK0 + 8 * 25 + 4
    0xd0000000, // SIO_BASE
    0x000003e8, // count
  ],
}.picoBlink;

export const PICO: McuModel = {
  type: 'pico',
  title: 'Raspberry Pi Pico',
  inputs: DIGITAL,
  outputs: DIGITAL,
  analog: ANALOG,
  // Wire is the first controller on GP4 and GP5 and Wire1 the second on GP6 and GP7.
  i2c: [
    { sda: { pin: 4, analog: false }, scl: { pin: 5, analog: false } },
    { sda: { pin: 6, analog: false }, scl: { pin: 7, analog: false } },
  ],
  // SPI is the first controller on GP19 (MOSI), GP16 (MISO) and GP18 (SCK); SPI1 is on GP15, GP12 and GP14.
  spi: [
    { mosi: { pin: 19, analog: false }, miso: { pin: 16, analog: false }, sck: { pin: 18, analog: false } },
    { mosi: { pin: 15, analog: false }, miso: { pin: 12, analog: false }, sck: { pin: 14, analog: false } },
  ],
  rows: 16,
  // GP0 to GP15 down the left side, the rest on the right, with the analog ones last.
  place: (pin, analog) => (pin < 16 ? { right: false, row: pin } : { right: true, row: analog ? 9 + pin - 26 : pin === 25 ? 7 : pin - 16 }),
  pinName: (pin) => (pin === 25 ? 'GP25 (LED)' : `GP${pin}`),
  fqbn: 'rp2040:rp2040:rpipico',
  image: 'bin',
  programs: PICO_PROGRAMS,
  defaultProgram: 'picoIdle',
  defaultSketch: `// GP0 to GP22 and GP25 (the light on the board) are wired to the screen.
void setup() {
  pinMode(25, OUTPUT);
}

void loop() {
  digitalWrite(25, HIGH);
  delay(500);
  digitalWrite(25, LOW);
  delay(500);
}
`,
  create: (program, start, ref) => {
    if (!loaded) return new LazyPico(program, start, ref);
    if (!ref) return loaded.createPico(program, start);
    // Examples whose image is already here start at once; otherwise the chip waits for it.
    return images ? loaded.createPico(images[ref] ?? [], start) : new LazyPico(program, start, ref);
  },
};
