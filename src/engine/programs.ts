/**
 * Small programs for the Arduino, hand-assembled so that no compiler is needed.
 * Each entry is one AVR instruction.
 */

// Waits 500 ms at 16 MHz: 1 600 000 (0x186A00) turns of a 5-cycle loop.
const HALF_SECOND = [
  0xe020, // ldi r18, 0x00
  0xe63a, // ldi r19, 0x6A
  0xe148, // ldi r20, 0x18
  0x5021, // subi r18, 1
  0x4030, // sbci r19, 0
  0x4040, // sbci r20, 0
  0xf7e1, // brne back to subi
];

export const PROGRAMS = {
  /** Toggles pin 13 every half second. */
  blink: [
    0x9a25, // sbi DDRB, 5
    0x9a1d, // loop: sbi PINB, 5 (toggles the pin)
    ...HALF_SECOND,
    0xcff7, // rjmp loop
  ],
  /** Counts in binary on pins 8 to 13, one step every half second. */
  counter: [
    0xe30f, // ldi r16, 0x3F
    0xb904, // out DDRB, r16
    0x9513, // loop: inc r17
    0xb915, // out PORTB, r17
    ...HALF_SECOND,
    0xcff6, // rjmp loop
  ],
  /** Pin 13 follows pin 2. */
  echo: [
    0x9a25, // sbi DDRB, 5
    0x9b4a, // loop: sbis PIND, 2
    0xc002, // rjmp off
    0x9a2d, // sbi PORTB, 5
    0xcffc, // rjmp loop
    0x982d, // off: cbi PORTB, 5
    0xcffa, // rjmp loop
  ],
};

export type ProgramName = keyof typeof PROGRAMS;

const FLASH_BYTES = 0x8000;

/**
 * A program that cannot be loaded. The engine has no translations: `code` and `params` say what went wrong so the page can say it in
 * its language, and the message is the English text, for anything that only logs it.
 */
export class ProgramError extends Error {
  constructor(
    readonly code: 'notHex' | 'damaged' | 'noProgram' | 'tooBig',
    message: string,
    readonly params: Record<string, string | number> = {},
  ) {
    super(message);
    this.name = 'ProgramError';
  }
}

/** Reads an Intel HEX file, as produced by the Arduino IDE, into flash words. */
export function parseHex(text: string): number[] {
  const flash = new Uint8Array(FLASH_BYTES);
  let end = 0;
  let base = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (!/^:([0-9a-fA-F]{2}){5,}$/.test(line.trim())) throw new ProgramError('notHex', 'Not an Intel HEX file');
    const bytes = line.trim().slice(1).match(/../g)!.map((b) => parseInt(b, 16));
    const [count, high, low, type] = bytes;
    if (bytes.length !== count + 5 || bytes.reduce((a, b) => a + b, 0) % 256) throw new ProgramError('damaged', 'Damaged HEX file');
    const data = bytes.slice(4, 4 + count);
    if (type === 1) break;
    if (type === 2) base = ((data[0] << 8) | data[1]) * 16;
    if (type === 4) base = ((data[0] << 8) | data[1]) * 65536;
    if (type !== 0) continue;
    const address = base + (high << 8) + low;
    if (address + count > FLASH_BYTES) throw new ProgramError('tooBig', 'The program does not fit in an Arduino Uno', { chip: 'Arduino Uno' });
    flash.set(data, address);
    end = Math.max(end, address + count);
  }
  if (!end) throw new ProgramError('noProgram', 'The HEX file has no program');
  return Array.from({ length: Math.ceil(end / 2) }, (_, i) => flash[i * 2] | (flash[i * 2 + 1] << 8));
}
