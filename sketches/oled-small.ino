// The same single dots on the small SSD1306 module (128x32, address 0x3C). It has 4 pages of 128 columns instead of 8, so the
// buffer is half as big and the rows go from 0 to 31. A page the module does not have would be ignored by the screen.
#include <Wire.h>

const byte ADDRESS = 0x3C;
byte buffer[128 * 4];  // 4 pages of 128 columns; bit 0 of a byte is the top dot of its page

void command(byte value) {
  Wire.beginTransmission(ADDRESS);
  Wire.write(0x00);  // what follows is a command
  Wire.write(value);
  Wire.endTransmission();
}

// Lights (or turns off) the dot at column x, row y, and sends the byte that holds it.
void setPixel(int x, int y, bool on) {
  int at = (y >> 3) * 128 + x;
  if (on) buffer[at] |= 1 << (y & 7);
  else buffer[at] &= ~(1 << (y & 7));
  command(0xB0 | (y >> 3));          // page
  command(x & 0x0F);                 // column, low half
  command(0x10 | (x >> 4));          // column, high half
  Wire.beginTransmission(ADDRESS);
  Wire.write(0x40);                  // what follows is picture data
  Wire.write(buffer[at]);
  Wire.endTransmission();
}

void setup() {
  Wire.begin();
  command(0xAE);                     // display off
  command(0x20); command(0x02);      // page addressing
  command(0xA1);                     // flip columns, as the usual libraries do
  command(0xC8);                     // flip rows
  command(0x8D); command(0x14);      // charge pump on
  command(0xAF);                     // display on
  // A frame of single dots around the screen.
  for (int x = 0; x < 128; x++) {
    setPixel(x, 0, true);
    setPixel(x, 31, true);
  }
  for (int y = 0; y < 32; y++) {
    setPixel(0, y, true);
    setPixel(127, y, true);
  }
  // A wave, one dot per column.
  for (int x = 2; x < 126; x++) {
    setPixel(x, 10 + (int)(7 * sin(x * 0.1)), true);
  }
}

int x = 10, y = 24, dx = 1, dy = 1;

void loop() {
  // A dot that bounces below the wave: the old dot goes off and the new one on.
  setPixel(x, y, false);
  x += dx;
  y += dy;
  if (x <= 2 || x >= 125) dx = -dx;
  if (y <= 21 || y >= 29) dy = -dy;
  setPixel(x, y, true);
  delay(20);
}
