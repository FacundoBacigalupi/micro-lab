import type { DebugInfo } from './debugger';
import type { PanelKey } from './panel';

export type GateType = 'and' | 'or' | 'not' | 'nand' | 'nor' | 'xor' | 'xnor';

/** Built-in part types. Chip instances use `chip:<id>`. */
export type BuiltinType = GateType | 'switch' | 'button' | 'clock' | 'led' | 'hex' | 'probe' | 'arduino' | 'attiny85' | 'pico' | 'pot' | 'matrix' | 'servo' | 'buzzer' | 'oled' | 'oledspi' | 'oled1327' | 'thermo' | 'shift595' | 'stepper' | 'ranger' | 'encoder' | 'keypad' | 'dht11' | 'rtc' | 'eeprom' | 'lcd' | 'note' | 'frame' | 'high' | 'low' | 'seg7';

export interface Part {
  id: string;
  type: BuiltinType | `chip:${string}`;
  x: number;
  y: number;
  /** Delay of one gate in milliseconds of simulated time; without it the general delay applies. */
  delay?: number;
  /** Name shown on inputs and outputs; becomes the pin name inside a chip. */
  label?: string;
  /** Program of an Arduino: a built-in one, or `custom` with its words in `code`. */
  program?: string;
  code?: number[];
  /** Sketch written in the page for an Arduino. */
  source?: string;
  /** Where the lines and the variables of `source` are in `code`; it goes away when the text changes, until it is compiled again. */
  debug?: DebugInfo;
  /** Position of a potentiometer, 0 to 1023. */
  value?: number;
  /** Position of a switch. */
  on?: boolean;
  /** A note that points: the part it points at, or `part:PIN` for one of its pins (by the name the part draws). */
  target?: string;
  /** A compiled example the page loads when it is used (a key of `sketches-pico.json`), for a part whose `code` is empty. */
  codeRef?: string;
  /** The frequency of a clock, in Hz; without it the clock follows the general one. */
  freq?: number;
  /** A clock that slows down by itself when the delays chosen need more than half its period (the clocks of the examples). */
  paced?: boolean;
  /** Rows of an OLED screen: 64 (the default), 32 or 48 (the 64 by 48 module). */
  rows?: number;
  /** The controller of an OLED screen: the SSD1306 by default, or the SH1106 (132 columns of memory, page mode only), the SSD1309 or the SSD1305. */
  controller?: 'sh1106' | 'ssd1309' | 'ssd1305';
  /** I²C address of an OLED screen: 0x3C (the default) or 0x3D, as the SA0 pin of the chip picks it. */
  address?: number;
  /** Keys of the keyboard that hold a button down, or the keys of a keypad (in its order; '' for none), in lower case. */
  keys?: string[];
  /** The design of the keys of a keypad; without it, the ordinary 4×4 one. */
  panel?: PanelKey[];
  /** The screens inside a chip that are shown above it, by path; without it, the graphic ones it has. */
  screens?: string[];
  /** Size of a frame. */
  w?: number;
  h?: number;
}

export interface PinRef {
  part: string;
  pin: number;
}

/** A wire always goes from an output pin to an input pin. */
export interface Wire {
  id: string;
  from: PinRef;
  to: PinRef;
  /** The name of the bus this wire belongs to: wires with the same name between the same two parts are drawn as one thick line. */
  bus?: string;
}

export interface Circuit {
  parts: Part[];
  wires: Wire[];
}

export interface ChipDef {
  id: string;
  name: string;
  circuit: Circuit;
  /** Folder of the personal library it is filed in. */
  folder?: string;
  /** Pin order by part id, when it must not depend on where the parts are. */
  ports?: { inputs: string[]; outputs: string[] };
}

export type ChipResolver = (id: string) => ChipDef | undefined;
