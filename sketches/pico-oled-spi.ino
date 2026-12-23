// An SSD1306 OLED screen (128x64) on SPI, wired to a Raspberry Pi Pico: SCK on GP18, MOSI on GP19, CS on GP17, DC on GP20 and
// RES (reset, active low) on GP21. DC says what each byte is: low a command, high picture data. SPI.transfer talks to it with
// plain bytes, so no library is needed.
#include <SPI.h>

const int CS = 17;
const int DC = 20;
const int RES = 21;

// 5x7 glyphs, one byte per column, bit 0 at the top: space, 0-9, ':', then A B C E H I L M O R S T.
const char GLYPHS[] = " 0123456789:ABCEHILMORST";
const byte FONT[][5] = {
  {0x00, 0x00, 0x00, 0x00, 0x00}, {0x3E, 0x51, 0x49, 0x45, 0x3E}, {0x00, 0x42, 0x7F, 0x40, 0x00}, {0x42, 0x61, 0x51, 0x49, 0x46},
  {0x21, 0x41, 0x45, 0x4B, 0x31}, {0x18, 0x14, 0x12, 0x7F, 0x10}, {0x27, 0x45, 0x45, 0x45, 0x39}, {0x3C, 0x4A, 0x49, 0x49, 0x30},
  {0x01, 0x71, 0x09, 0x05, 0x03}, {0x36, 0x49, 0x49, 0x49, 0x36}, {0x06, 0x49, 0x49, 0x29, 0x1E}, {0x00, 0x36, 0x36, 0x00, 0x00},
  {0x7E, 0x11, 0x11, 0x11, 0x7E}, {0x7F, 0x49, 0x49, 0x49, 0x36}, {0x3E, 0x41, 0x41, 0x41, 0x22}, {0x7F, 0x49, 0x49, 0x49, 0x41},
  {0x7F, 0x08, 0x08, 0x08, 0x7F}, {0x00, 0x41, 0x7F, 0x41, 0x00}, {0x7F, 0x40, 0x40, 0x40, 0x40}, {0x7F, 0x02, 0x0C, 0x02, 0x7F},
  {0x3E, 0x41, 0x41, 0x41, 0x3E}, {0x7F, 0x09, 0x19, 0x29, 0x46}, {0x46, 0x49, 0x49, 0x49, 0x31}, {0x01, 0x01, 0x7F, 0x01, 0x01},
};

// The Pico's SPI library only transfers inside a transaction (the settings say the speed and the mode).
const SPISettings SETTINGS(4000000, MSBFIRST, SPI_MODE0);

void command(byte value) {
  SPI.beginTransaction(SETTINGS);
  digitalWrite(DC, LOW);   // what follows is a command
  digitalWrite(CS, LOW);
  SPI.transfer(value);
  digitalWrite(CS, HIGH);
  SPI.endTransaction();
}

// Writes bytes into the screen memory.
void data(const byte* bytes, int count) {
  SPI.beginTransaction(SETTINGS);
  digitalWrite(DC, HIGH);  // what follows is picture data
  digitalWrite(CS, LOW);
  for (int i = 0; i < count; i++) SPI.transfer(bytes[i]);
  digitalWrite(CS, HIGH);
  SPI.endTransaction();
}

void moveTo(byte page, byte column) {
  command(0xB0 | page);
  command(column & 0x0F);
  command(0x10 | (column >> 4));
}

void print(byte page, byte column, const char* text) {
  moveTo(page, column);
  for (; *text; text++) {
    const char* at = strchr(GLYPHS, *text);
    byte glyph[6] = {0, 0, 0, 0, 0, 0};
    if (at) memcpy(glyph, FONT[at - GLYPHS], 5);
    data(glyph, 6);
  }
}

void setup() {
  pinMode(CS, OUTPUT);
  pinMode(DC, OUTPUT);
  pinMode(RES, OUTPUT);
  digitalWrite(CS, HIGH);
  // A pulse on RES starts the controller from its defaults, as the modules need after power up.
  digitalWrite(RES, LOW);
  delay(10);
  digitalWrite(RES, HIGH);
  delay(10);
  SPI.begin();
  command(0xAE);        // display off
  command(0x20); command(0x02);  // page addressing
  command(0xA1);        // flip columns, as the usual libraries do
  command(0xC8);        // flip rows
  command(0x8D); command(0x14);  // charge pump on
  command(0xAF);        // display on
  byte blank[16] = {0};
  for (byte page = 0; page < 8; page++) {
    moveTo(page, 0);
    for (int i = 0; i < 128; i += 16) data(blank, 16);
  }
  print(0, 4, "MICRO LAB");
  print(2, 4, "HELLO");
}

void loop() {
  int seconds = millis() / 1000;
  char text[12] = "TIME 00:00";
  text[5] = '0' + (seconds / 600) % 10;
  text[6] = '0' + (seconds / 60) % 10;
  text[8] = '0' + (seconds % 60) / 10;
  text[9] = '0' + seconds % 10;
  print(4, 4, text);
  // A bar that grows with the seconds in the minute.
  moveTo(6, 4);
  byte bar[120];
  for (int i = 0; i < 120; i++) bar[i] = (i <= (seconds % 60) * 2) ? 0x3C : 0x00;
  data(bar, 120);
  delay(250);
}
