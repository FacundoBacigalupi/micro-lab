// The scroll commands of an SSD1306 OLED screen (128x64, address 0x3C): the chip moves the picture by itself, with no more
// data from the sketch. The sketch draws a frame, a wave and a few dots once, then every few seconds it sets up another
// kind of scroll (0x26 right, 0x27 left, 0x29 and 0x2A diagonal, 0xA3 a still band at the top) and starts it with 0x2F.
#include <Wire.h>

const byte ADDRESS = 0x3C;

void command(byte value) {
  Wire.beginTransmission(ADDRESS);
  Wire.write(0x00);  // what follows is a command
  Wire.write(value);
  Wire.endTransmission();
}

void command(byte a, byte b) { command(a); command(b); }

// One byte of picture: 8 dots of column x in page `page` (bit 0 is the top dot).
void column(byte page, byte x, byte bits) {
  command(0xB0 | page);
  command(x & 0x0F);
  command(0x10 | (x >> 4));
  Wire.beginTransmission(ADDRESS);
  Wire.write(0x40);  // what follows is picture data
  Wire.write(bits);
  Wire.endTransmission();
}

// Sets the scroll up (the chip keeps it until 0x2F starts it) and runs it for a while.
// `code` is 0x26, 0x27, 0x29 or 0x2A; `speed` is the time between steps (0 is the fastest of the 8 steps, 7 the slowest).
void scrollFor(byte code, byte speed, byte vertical, unsigned long ms) {
  command(0x2E);                  // stop whatever was scrolling
  command(code);
  command(0x00);                  // dummy byte
  command(0x00);                  // first page
  command(speed);
  command(0x07);                  // last page
  if (code == 0x29 || code == 0x2A) command(vertical);       // rows moved vertically at each step
  else { command(0x00); command(0xFF); }                     // dummy bytes
  command(0x2F);                  // start
  delay(ms);
}

void setup() {
  Wire.begin();
  command(0xAE);                  // display off
  command(0x20, 0x02);            // page addressing
  command(0xA1);                  // flip columns, as the usual libraries do
  command(0xC8);                  // flip rows
  command(0x8D, 0x14);            // charge pump on
  command(0xAF);                  // display on
  // A frame of 8 pages: the top and bottom dots of the screen, and the left and right columns.
  for (byte x = 0; x < 128; x += 1) {
    column(0, x, 0x01);
    column(7, x, 0x80);
  }
  for (byte page = 0; page < 8; page++) {
    column(page, 0, 0xFF);
    column(page, 127, 0xFF);
  }
  // A wave in pages 2 to 4, one column at a time, and a block in page 5 that makes the direction easy to see.
  for (byte x = 2; x < 126; x++) {
    int y = 28 + (int)(10 * sin(x * 0.1));
    column(y >> 3, x, 1 << (y & 7));
  }
  for (byte x = 20; x < 36; x++) column(5, x, 0xFF);
}

void loop() {
  scrollFor(0x26, 0x04, 0, 4000);   // right, one column at a time
  scrollFor(0x27, 0x04, 0, 4000);   // left
  scrollFor(0x29, 0x04, 1, 4000);   // right and up one row at each step
  scrollFor(0x2A, 0x04, 1, 4000);   // left and up
  command(0x2E);                    // stopped: the picture stays where the scroll left it
  delay(2000);
}
