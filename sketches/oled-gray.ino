// An SSD1327 OLED screen of 128x128 pixels in 16 levels of gray (I2C, address 0x3C). Every pixel is four bits and a byte holds two
// of them, so a whole picture is 8 KB: more than the Uno has. The sketch works out each pair of pixels while it sends them, row by row.
// Plain Wire, no library. At the top, sixteen bars, one for each level of gray, and a diagonal ramp; below, a disc that fades out.
#include <Wire.h>

const byte ADDRESS = 0x3C;

void command(byte value) {
  Wire.beginTransmission(ADDRESS);
  Wire.write(0x00);  // what follows is a command
  Wire.write(value);
  Wire.endTransmission();
}

// The level of gray (0 to 15) of the pixel at column x, row y.
byte level(int x, int y) {
  if (y < 32) return x >> 3;                 // sixteen bars
  if (y < 64) return ((x + y) >> 2) & 15;    // diagonal ramp
  long dx = x - 64, dy = y - 96;
  long d2 = dx * dx + dy * dy;
  return d2 < 900 ? 15 - d2 * 15 / 900 : 0;  // a disc, bright in the middle
}

void setup() {
  Wire.begin();
  command(0xFD);  // unlock the commands
  command(0x12);
  command(0xAE);  // display off while it is set up
  command(0xA0);  // re-map: the setting the usual libraries send, which puts the picture upright
  command(0x51);
  command(0x81);  // contrast
  command(0x80);
  command(0xA4);  // show the memory (not all on, not all off)
  command(0xAF);  // display on
  // The window is the whole screen: 64 columns of two pixels and 128 rows.
  command(0x15);
  command(0);
  command(63);
  command(0x75);
  command(0);
  command(127);
  for (int y = 0; y < 128; y++) {
    for (int x = 0; x < 128; x += 32) {
      Wire.beginTransmission(ADDRESS);
      Wire.write(0x40);  // what follows is picture data
      for (int i = 0; i < 32; i += 2) Wire.write((level(x + i, y) << 4) | level(x + i + 1, y));
      Wire.endTransmission();
    }
  }
}

void loop() {
  // The contrast goes down and up, so the screen breathes.
  for (int c = 0x30; c < 0xFF; c += 0x10) {
    command(0x81);
    command(c);
    delay(60);
  }
  for (int c = 0xFF; c > 0x30; c -= 0x10) {
    command(0x81);
    command(c);
    delay(60);
  }
}
