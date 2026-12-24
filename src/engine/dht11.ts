/** The host must hold the line low at least this long (ms) to start a reading; the data sheet says 18 ms. */
const START = 18;
/** The sensor answers this long (ms) after the host lets go of the line: the data sheet says 20 to 40 µs. */
const REPLY = 0.03;
/** The low and the high of the answer, 80 µs each, and the low that starts every bit, 50 µs. */
const ANSWER = 0.08;
const GAP = 0.05;
/** A 0 bit is a high of 26 µs and a 1 bit one of 70 µs. */
const ZERO = 0.026;
const ONE = 0.07;

/**
 * A DHT11 temperature and humidity sensor. It has one wire, DATA, that both sides use: the board pulls it low and lets it
 * go, and the sensor pulls it low in its turn (the module has a pull-up that holds it high otherwise). The wire from the
 * board's pin goes in DATA; the sensor answers on the same pin, which the simulator does by treating the pin as open
 * drain (see `pulling`). A reading starts when the host holds the line low for 18 ms or more and lets it go: 30 µs
 * later the sensor pulls it low for 80 µs and lets it go for 80 µs, and then sends 40 bits, each one a low of 50 µs
 * and a high of 26 µs (0) or 70 µs (1): humidity (whole percent and tenths, which is 0), temperature (whole degrees
 * and tenths, 0) and a checksum that is the sum of the four bytes. Pins TEMP and HUM take a voltage (a knob each):
 * 0 to 1023 is 0 to 50 °C and 20 to 90 % of relative humidity, the range of the sensor; with nothing wired it
 * reads 24 °C and 50 %.
 */
export class Dht11 {
  /** What is on pins TEMP and HUM, from 0 to 1023, or `undefined` while nothing is wired. */
  temperatureLevel?: number;
  humidityLevel?: number;
  /** Readings sent so far, so that the page redraws it. */
  version = 0;
  /** Whether DATA is wired to a pin of a board: with nothing on it the line reads 0 for good and no host can ask. */
  wired = false;
  private line = 1;
  private since = 0;
  private events: { time: number; low: boolean }[] = [];
  private cursor = -1;
  private end = -Infinity;

  /** Whole degrees, from 0 to 50. */
  get celsius(): number {
    return this.temperatureLevel === undefined ? 24 : Math.round((Math.min(1023, Math.max(0, this.temperatureLevel)) / 1023) * 50);
  }

  /** Whole percent of relative humidity, from 20 to 90. */
  get percent(): number {
    return this.humidityLevel === undefined ? 50 : Math.round(20 + (Math.min(1023, Math.max(0, this.humidityLevel)) / 1023) * 70);
  }

  /** The 40 bits it sends, as five bytes: the sensor has no decimals. */
  get bytes(): number[] {
    const data = [this.percent, 0, this.celsius, 0];
    return [...data, data.reduce((a, b) => a + b, 0) & 0xff];
  }

  /** Reads the wire: `inputs[0]` is its level. A host that holds it low long enough and lets go starts the answer. */
  step([line]: number[], time: number): void {
    // While it answers the wire is the sensor's own: what it shows is not the host.
    if (time < this.end) {
      this.line = line;
      return;
    }
    if (line === 0 && this.line === 1) this.since = time;
    if (line === 1 && this.line === 0 && this.since >= 0 && time - this.since >= START) {
      this.answer(time + REPLY);
      this.since = -1;
    }
    this.line = line;
  }

  /** Plans the whole answer: the times at which the sensor pulls the wire low and lets it go, from `start`. */
  private answer(start: number): void {
    let at = start;
    this.events = [{ time: at, low: true }];
    const put = (width: number, low: boolean) => this.events.push({ time: (at += width), low });
    put(ANSWER, false);
    put(ANSWER, true);
    for (const byte of this.bytes) {
      for (let bit = 7; bit >= 0; bit--) {
        put(GAP, false);
        put((byte >> bit) & 1 ? ONE : ZERO, true);
      }
    }
    put(GAP, false);
    this.cursor = -1;
    this.end = at;
    this.version++;
  }

  /** Whether the sensor holds the wire low at `time`. */
  pulling(time: number): boolean {
    while (this.cursor + 1 < this.events.length && this.events[this.cursor + 1].time <= time + 1e-9) this.cursor++;
    return this.cursor >= 0 && this.events[this.cursor].low;
  }

  /** The sensor has no output pins of its own: the wire goes through `pulling`. Asking at `time` also takes in the changes that are due. */
  levels(time: number): number[] {
    this.pulling(time);
    return [];
  }

  /** When the sensor next pulls the wire or lets go of it. */
  nextChange(time: number): number {
    return this.cursor + 1 < this.events.length ? Math.max(this.events[this.cursor + 1].time, time) : Infinity;
  }

  /** Whether a reading is being asked for or answered, so that the boards must run in short slices to hear every pulse. */
  busy(time: number): boolean {
    return this.wired && (this.line === 0 || time < this.end + 0.1);
  }
}
