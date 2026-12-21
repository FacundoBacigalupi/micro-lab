import {
  AVRIOPort,
  AVRTimer,
  AVRUSART,
  avrInstruction,
  CPU,
  PinState,
  portBConfig,
  portCConfig,
  portDConfig,
  timer0Config,
  timer1Config,
  timer2Config,
  usart0Config,
} from 'avr8js';

const CYCLES_PER_MS = 16_000;

/**
 * Pins 2 to 13 are wired to the circuit, and the program decides their
 * direction. So each one is both an input and an output of the part, listed in
 * two orders so that wires saved when directions were fixed stay in place.
 */
export const ARDUINO_INPUTS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13];
export const ARDUINO_OUTPUTS = [8, 9, 10, 11, 12, 13, 2, 3, 4, 5, 6, 7];

/** An emulated Arduino Uno (ATmega328P at 16 MHz). */
export class Arduino {
  private cpu: CPU;
  private portB: AVRIOPort;
  private portD: AVRIOPort;
  private usart: AVRUSART;
  /** Characters typed into the serial monitor that the board has not received yet. */
  private incoming: number[] = [];
  /** Called when an output pin changes, with the time it happened. */
  onChange: (time: number) => void = () => {};
  /** What the program has written to the serial port, the latest part of it. */
  serial = '';

  constructor(
    program: number[],
    /** Simulated time at which the board was powered. */
    private readonly start: number,
  ) {
    const flash = new Uint16Array(0x4000);
    flash.set(program);
    this.cpu = new CPU(flash);
    this.portB = new AVRIOPort(this.cpu, portBConfig);
    this.portD = new AVRIOPort(this.cpu, portDConfig);
    new AVRIOPort(this.cpu, portCConfig);
    // Arduino's delay() and serial functions need these to make progress.
    for (const config of [timer0Config, timer1Config, timer2Config]) new AVRTimer(this.cpu, config);
    this.usart = new AVRUSART(this.cpu, usart0Config, CYCLES_PER_MS * 1000);
    this.usart.onByteTransmit = (byte) => {
      this.serial = (this.serial + String.fromCharCode(byte)).slice(-4000);
    };
    for (const port of [this.portB, this.portD]) port.addListener(() => this.onChange(this.time));
  }

  get time(): number {
    return this.start + this.cpu.cycles / CYCLES_PER_MS;
  }

  /** Queues text for the serial port, as if typed in the serial monitor. */
  send(text: string): void {
    this.incoming.push(...new TextEncoder().encode(text));
    // A sketch that never reads must not make the queue grow forever.
    this.incoming.splice(256);
  }

  run(until: number): void {
    // One character per slice; the port refuses it while the previous one is arriving.
    if (this.incoming.length && this.usart.writeByte(this.incoming[0])) this.incoming.shift();
    const cycles = (until - this.start) * CYCLES_PER_MS;
    while (this.cpu.cycles < cycles) {
      avrInstruction(this.cpu);
      this.cpu.tick();
    }
  }

  private port(pin: number): [AVRIOPort, number] {
    return pin < 8 ? [this.portD, pin] : [this.portB, pin - 8];
  }

  /**
   * Connects what the circuit puts on a pin (`null` if nothing is wired to it)
   * and returns the level the pin ends up at.
   */
  drive(pin: number, external: number | null): number {
    const [port, bit] = this.port(pin);
    const state = port.pinState(bit);
    // With nothing wired, the internal pull-up holds the pin high.
    const input = external ?? (state === PinState.InputPullUp ? 1 : 0);
    port.setPin(bit, input === 1);
    if (state === PinState.High) return 1;
    return state === PinState.Low ? 0 : input;
  }
}
