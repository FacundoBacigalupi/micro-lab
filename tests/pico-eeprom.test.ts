import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { compile, findCli } from '../server/compile';
import { PICO_TEST_BLINK, loadPico, wordsOf } from '../src/engine/pico';
import { Pico } from '../src/engine/pico-chip';
import { Simulator } from '../src/engine/simulator';
import type { Circuit } from '../src/engine/types';

function hasCompiler(): boolean {
  try {
    execFileSync(findCli(), ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const SKETCH = `
  #include <EEPROM.h>
  void setup() {
    Serial1.begin(115200);
    EEPROM.begin(256);
    if (EEPROM.read(0) != 0x5A) {
      Serial1.println("first boot");
      EEPROM.write(0, 0x5A);
      uint32_t v = 0x12345678;
      EEPROM.put(4, v);
      Serial1.print("commit="); Serial1.println(EEPROM.commit() ? "yes" : "no");
    } else {
      uint32_t v = 0; EEPROM.get(4, v);
      Serial1.print("second boot "); Serial1.println(v, HEX);
    }
  }
  void loop() { delay(1000); }`;

const flashOf = (chip: Pico) => (chip as unknown as { chip: { flash: Uint8Array } }).chip.flash;

describe.skipIf(!hasCompiler())('EEPROM.commit() on the Pico (arduino-pico keeps it in the last 4 kB of the flash)', () => {
  it('writes the flash through the ROM routines, so a reboot with the same flash reads it back', async () => {
    const result = await compile(SKETCH, 'pico');
    // Without the Pico core installed there is nothing to compile with: not a failure of the emulator.
    if (!('bin' in result)) return;
    await loadPico();
    const code = wordsOf(Uint8Array.from(atob(result.bin), (c) => c.charCodeAt(0)));
    const first = new Pico(code, 0);
    first.run(300);
    expect(first.serial).toBe('first boot\r\ncommit=yes\r\n');
    // The data is in the flash, in the sector the board exposes as its EEPROM.
    expect([...first.eeprom.slice(0, 8)]).toEqual([0x5a, 0xff, 0xff, 0xff, 0x78, 0x56, 0x34, 0x12]);
    // A reboot: a new chip with the flash the old one had.
    const second = new Pico(code, 0);
    flashOf(second).set(flashOf(first));
    second.run(300);
    expect(second.serial).toBe('second boot 12345678\r\n');

    // Another program on the same board keeps it, as the chip keeps its flash (the simulator copies it over).
    const board = (program: number[]): Circuit => ({ parts: [{ id: 'u', type: 'pico', x: 0, y: 0, program: 'custom', code: program }], wires: [] });
    const sim = new Simulator(board(code), () => undefined);
    sim.advance(300);
    expect(sim.serial('u')).toBe('first boot\r\ncommit=yes\r\n');
    const other = new Simulator(board(PICO_TEST_BLINK), () => undefined, sim);
    const kept = (other as unknown as { boards: { arduino: { eeprom: Uint8Array } }[] }).boards[0].arduino.eeprom;
    expect([kept[0], kept[4]]).toEqual([0x5a, 0x78]);
  }, 300_000);
});

// What the ROM stubs do with the arguments, called the way the stub does (the library does not model the flash chip, so there is nothing to compare with
// but the data sheet of the chip: whole 4 kB sectors, 256-byte pages that wrap, bits only go from 1 to 0, 2 MB of flash).
describe('flash_range_erase and flash_range_program with odd arguments', () => {
  const SIO = 0xd0000000;
  const erase = (chip: Pico, offset: number, count: number) => {
    const inner = chip as unknown as { chip: { writeUint32(address: number, value: number): void } };
    inner.chip.writeUint32(SIO + 0x1f0, offset);
    inner.chip.writeUint32(SIO + 0x1f4, count);
  };
  const program = (chip: Pico, offset: number, data: number[]) => {
    const inner = chip as unknown as { chip: { writeUint32(address: number, value: number): void; sram: Uint8Array } };
    inner.chip.sram.set(data, 0x1000);
    inner.chip.writeUint32(SIO + 0x200, offset);
    inner.chip.writeUint32(SIO + 0x204, 0x20001000);
    inner.chip.writeUint32(SIO + 0x208, data.length);
  };
  const make = async () => {
    await loadPico();
    const chip = new Pico(PICO_TEST_BLINK, 0);
    flashOf(chip).fill(0x00, 0x100000, 0x104000);
    return chip;
  };

  it('erases the sector that holds the address, not the next one, when the address is not aligned', async () => {
    const chip = await make();
    erase(chip, 0x101800, 4096);
    const flash = flashOf(chip);
    expect(flash[0x100fff]).toBe(0);
    expect(flash[0x101000]).toBe(0xff);
    expect(flash[0x101fff]).toBe(0xff);
    expect(flash[0x102000]).toBe(0);
  });

  it('erases the sector a count that is not a multiple of 4 kB ends in', async () => {
    const chip = await make();
    erase(chip, 0x100000, 4097);
    const flash = flashOf(chip);
    expect(flash[0x101fff]).toBe(0xff);
    expect(flash[0x102000]).toBe(0);
    erase(chip, 0x102000, 1);
    expect(flash[0x102000]).toBe(0xff);
    expect(flash[0x103000]).toBe(0);
  });

  it('leaves alone what is beyond the 2 MB of the board, and cuts a range that crosses the end', async () => {
    const chip = await make();
    const flash = flashOf(chip);
    flash.fill(0x00, 0x1ff000, 0x201000);
    erase(chip, 0x1ff000, 0xffffffff);
    expect(flash[0x1ff000]).toBe(0xff);
    expect(flash[0x1fffff]).toBe(0xff);
    expect(flash[0x200000]).toBe(0);
    erase(chip, 0x200000, 4096);
    expect(flash[0x200000]).toBe(0);
    erase(chip, 0xffffffff, 4096);
    expect(flash[0x200000]).toBe(0);
  });

  it('programs only clear bits, keep to the 2 MB and do nothing for a count of 0', async () => {
    const chip = await make();
    const flash = flashOf(chip);
    erase(chip, 0x100000, 4096);
    program(chip, 0x100000, [0xf0, 0xff, 0x3c]);
    program(chip, 0x100000, [0x3c, 0x0f]);
    expect([flash[0x100000], flash[0x100001], flash[0x100002]]).toEqual([0x30, 0x0f, 0x3c]);
    program(chip, 0x100010, []);
    expect(flash[0x100010]).toBe(0xff);
    flash[0x200000] = 0xff;
    program(chip, 0x200000, [0x00]);
    expect(flash[0x200000]).toBe(0xff);
    program(chip, 0x1fffff, [0x00, 0x00]);
    expect(flash[0x200000]).toBe(0xff);
  });

  it('wraps the bytes of a page that starts inside it, as the chip does', async () => {
    const chip = await make();
    const flash = flashOf(chip);
    erase(chip, 0x100000, 4096);
    const page = Array.from({ length: 256 }, (_, i) => i);
    program(chip, 0x100080, page);
    expect(flash[0x100080]).toBe(0);
    expect(flash[0x1000ff]).toBe(127);
    expect(flash[0x100000]).toBe(128);
    expect(flash[0x10007f]).toBe(255);
    expect(flash[0x100100]).toBe(0xff);
  });

  it('drops what the fast path decoded and compiled when the code is erased, and keeps it when the sector is not part of the program', async () => {
    await loadPico();
    const chip = new Pico(PICO_TEST_BLINK, 0);
    const inner = chip as unknown as { fastPath: { blocks: unknown[] } };
    chip.run(20);
    const made = () => inner.fastPath.blocks.filter((b) => b !== undefined).length;
    const before = made();
    expect(before).toBeGreaterThan(0);
    // A sector far from the image (the board's EEPROM, for one) changes nothing that was compiled.
    erase(chip, 0x1ff000, 4096);
    expect(made()).toBe(before);
    // The first sector holds the program: nothing compiled from it may stay.
    erase(chip, 0, 4096);
    expect(made()).toBe(0);
  });
});
