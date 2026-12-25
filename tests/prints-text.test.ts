import { readFileSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';
import { printsText } from '../src/ui/code';

it('tells the sketches that print from the ones that do not, whatever their comments say', () => {
  const of = (name: string) => printsText(readFileSync(`sketches/${name}.ino`, 'utf8'));
  for (const name of ['serial', 'eeprom', 'pico-scan', 'tiny-serial']) expect(of(name), name).toBe(true);
  for (const name of ['tiny-spi', 'tiny-i2c', 'tiny-blink', 'fade', 'oled']) expect(of(name), name).toBe(false);
  for (const file of readdirSync('sketches')) if (/^\s*Serial\d?\./m.test(readFileSync(`sketches/${file}`, 'utf8'))) expect(of(file.replace('.ino', '')), file).toBe(true);
  expect(printsText('// Serial.println("no")\n/* Serial.begin(9600); */ void loop() {}')).toBe(false);
});
