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

/** Pins wired to the circuit: 2 to 7 are read by the board, 8 to 13 are driven by it. */
export const ARDUINO_INPUTS = [2, 3, 4, 5, 6, 7];
export const ARDUINO_OUTPUTS = [8, 9, 10, 11, 12, 13];

/** An emulated Arduino Uno (ATmega328P at 16 MHz). */
export class Arduino {
  private cpu: CPU;
  private portB: AVRIOPort;
  private portD: AVRIOPort;
  /** Called when an output pin changes, with the time it happened. */
  onChange: (time: number) => void = () => {};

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
    new AVRUSART(this.cpu, usart0Config, CYCLES_PER_MS * 1000);
    this.portB.addListener(() => this.onChange(this.time));
  }

  get time(): number {
    return this.start + this.cpu.cycles / CYCLES_PER_MS;
  }

  run(until: number): void {
    const cycles = (until - this.start) * CYCLES_PER_MS;
    while (this.cpu.cycles < cycles) {
      avrInstruction(this.cpu);
      this.cpu.tick();
    }
  }

  /** Level of the n-th output pin (0 is pin 8). Low unless the program drives it. */
  output(n: number): number {
    return this.portB.pinState(n) === PinState.High ? 1 : 0;
  }

  /** Sets the n-th input pin (0 is pin 2). */
  setInput(n: number, value: number): void {
    this.portD.setPin(ARDUINO_INPUTS[n], value === 1);
  }
}
