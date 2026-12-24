/** From a pulse of at least this long (ms) on TRIG the sensor measures (the data sheet asks for 10 µs). */
const TRIGGER = 0.009;
/** The sensor sends its eight ultrasonic bursts for about this long (ms) before it raises ECHO. */
const BURST = 0.2;
/** Sound goes there and back at 343 m/s: 58.3 µs for each centimetre of distance. */
const MS_PER_CM = 0.0583;
/** With nothing in range the pin stays high for about this long (ms). */
const LONGEST = 38;

/**
 * An HC-SR04 ultrasonic distance sensor. A pulse on TRIG (10 µs) starts a measurement: about 200 µs later ECHO goes high and
 * stays high for the time the sound takes to go to the object and back, 58 µs for each centimetre, as the `pulseIn` of a
 * sketch measures it. The pin DIST takes a voltage (a knob) that sets the distance of the object, from 2 cm (0) to 400 cm
 * (1023), the range of the module; with nothing wired the object is at 100 cm. A new pulse on TRIG while it measures is ignored.
 */
export class Ranger {
  /** What is on pin DIST, from 0 to 1023 (252 is 100 cm, where an object starts with nothing wired). */
  level = 252;
  /** Whether TRIG is driven by a board (or by gates a board may feed): only then a pulse can be shorter than a slice. */
  triggered = false;
  private trig = 0;
  private since = 0;
  private start = -1;
  private end = -1;

  /** Distance of the object in centimetres, from 2 to 400. */
  get centimetres(): number {
    return Math.round((2 + (this.level / 1023) * 398) * 10) / 10;
  }

  step([trig]: number[], time: number): void {
    if (trig && !this.trig) this.since = time;
    if (!trig && this.trig && time - this.since >= TRIGGER && time >= this.end) {
      this.start = time + BURST;
      this.end = this.start + Math.min(LONGEST, this.centimetres * MS_PER_CM);
    }
    this.trig = trig;
  }

  /** The level of ECHO. */
  levels(time: number): number[] {
    return [time >= this.start && time < this.end ? 1 : 0];
  }

  /** When ECHO next changes after `time`: it rises, then it falls. */
  nextChange(time: number): number {
    if (time < this.start) return this.start;
    if (time < this.end) return this.end;
    return Infinity;
  }

  /** Whether a measurement is being asked for or answered, so that the boards must run in short slices to hear every pulse. */
  busy(time: number): boolean {
    return this.triggered || this.trig === 1 || time < this.end + 0.1;
  }
}
