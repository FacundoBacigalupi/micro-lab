// The same single dots on an SH1106 module (128x64, address 0x3C). This chip keeps 132 columns of memory and shows the 128
// from the third one, so every column address is moved by 2 (OFFSET). Without it the picture would be shifted on the screen.
#include <Wire.h>

const byte ADDRESS = 0x3C;
const int OFFSET = 2;  // the first column of memory that the screen shows
byte buffer[128 * 8];  // 8 pages of 128 columns; bit 0 of a byte is the top dot of its page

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
  command((x + OFFSET) & 0x0F);      // column, low half
  command(0x10 | ((x + OFFSET) >> 4));  // column, high half
  Wire.beginTransmission(ADDRESS);
  Wire.write(0x40);                  // what follows is picture data
  Wire.write(buffer[at]);
  Wire.endTransmission();
}

void setup() {
  Wire.begin();
  command(0xAE);                     // display off (the SH1106 has only the page addressing mode)
  command(0xA1);                     // flip columns, as the usual libraries do
  command(0xC8);                     // flip rows
  command(0x8D); command(0x14);      // charge pump on
  command(0xAF);                     // display on
  // A frame of single dots around the screen.
  for (int x = 0; x < 128; x++) {
    setPixel(x, 0, true);
    setPixel(x, 63, true);
  }
  for (int y = 0; y < 64; y++) {
    setPixel(0, y, true);
    setPixel(127, y, true);
  }
  // A wave, one dot per column, in the top half.
  for (int x = 2; x < 126; x++) {
    setPixel(x, 17 + (int)(12 * sin(x * 0.1)), true);
  }
}

int x = 10, y = 42, dx = 1, dy = 1;

void loop() {
  // A dot that bounces in the bottom half: the old dot goes off and the new one on.
  setPixel(x, y, false);
  x += dx;
  y += dy;
  if (x <= 2 || x >= 125) dx = -dx;
  if (y <= 36 || y >= 61) dy = -dy;
  setPixel(x, y, true);
  delay(20);
}
