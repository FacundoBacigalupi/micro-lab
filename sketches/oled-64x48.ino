// The same single dots on the 64x48 SSD1306 module (address 0x3C). It has 6 pages and shows the middle 64 of the 128 columns
// of memory, so every column address is moved by 32 (OFFSET).
#include <Wire.h>

const byte ADDRESS = 0x3C;
const int OFFSET = 32;  // the first column of memory that the screen shows
byte buffer[64 * 6];  // 6 pages of 64 columns; bit 0 of a byte is the top dot of its page

void command(byte value) {
  Wire.beginTransmission(ADDRESS);
  Wire.write(0x00);  // what follows is a command
  Wire.write(value);
  Wire.endTransmission();
}

// Lights (or turns off) the dot at column x, row y, and sends the byte that holds it.
void setPixel(int x, int y, bool on) {
  int at = (y >> 3) * 64 + x;
  if (on) buffer[at] |= 1 << (y & 7);
  else buffer[at] &= ~(1 << (y & 7));
  command(0xB0 | (y >> 3));          // page
  command((x + OFFSET) & 0x0F);      // column, low half
  command(0x10 | ((x + OFFSET) >> 4));  // column, high half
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
  for (int x = 0; x < 64; x++) {
    setPixel(x, 0, true);
    setPixel(x, 47, true);
  }
  for (int y = 0; y < 48; y++) {
    setPixel(0, y, true);
    setPixel(63, y, true);
  }
  // A wave, one dot per column, in the top half.
  for (int x = 2; x < 62; x++) {
    setPixel(x, 12 + (int)(8 * sin(x * 0.2)), true);
  }
}

int x = 10, y = 32, dx = 1, dy = 1;

void loop() {
  // A dot that bounces in the bottom half: the old dot goes off and the new one on.
  setPixel(x, y, false);
  x += dx;
  y += dy;
  if (x <= 2 || x >= 61) dx = -dx;
  if (y <= 24 || y >= 45) dy = -dy;
  setPixel(x, y, true);
  delay(20);
}
