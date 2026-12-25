// An I2C scanner on the Pico: it asks every address from 1 to 126 with an empty write and lists the ones that answer, on the serial
// monitor and, if there is an SSD1306 screen among them (0x3C), on the screen too.
// arduino-pico does the empty write by hand on the SDA and SCL pins (the controller cannot send it), which is how
// the Adafruit libraries check that their device is there too.
#include <Wire.h>

const byte SCREEN = 0x3C;

// What usually answers at some addresses: it is only a guess, the bus does not say what a device is.
const char* usual(byte address) {
  if (address == 0x3C || address == 0x3D) return "OLED";
  if (address == 0x48) return "LM75";
  if (address == 0x68) return "DS1307";
  return "";
}

// 5x7 glyphs, one byte per column, bit 0 at the top, only for the characters that are written.
const char GLYPHS[] = " 0123456789ABCDEFILMNOSUx";
const byte FONT[][5] = {
  {0x00, 0x00, 0x00, 0x00, 0x00}, {0x3E, 0x51, 0x49, 0x45, 0x3E}, {0x00, 0x42, 0x7F, 0x40, 0x00}, {0x42, 0x61, 0x51, 0x49, 0x46},
  {0x21, 0x41, 0x45, 0x4B, 0x31}, {0x18, 0x14, 0x12, 0x7F, 0x10}, {0x27, 0x45, 0x45, 0x45, 0x39}, {0x3C, 0x4A, 0x49, 0x49, 0x30},
  {0x01, 0x71, 0x09, 0x05, 0x03}, {0x36, 0x49, 0x49, 0x49, 0x36}, {0x06, 0x49, 0x49, 0x29, 0x1E}, {0x7E, 0x11, 0x11, 0x11, 0x7E},
  {0x7F, 0x49, 0x49, 0x49, 0x36}, {0x3E, 0x41, 0x41, 0x41, 0x22}, {0x7F, 0x41, 0x41, 0x22, 0x1C}, {0x7F, 0x49, 0x49, 0x49, 0x41},
  {0x7F, 0x09, 0x09, 0x09, 0x01}, {0x00, 0x41, 0x7F, 0x41, 0x00}, {0x7F, 0x40, 0x40, 0x40, 0x40}, {0x7F, 0x02, 0x0C, 0x02, 0x7F},
  {0x7F, 0x04, 0x08, 0x10, 0x7F}, {0x3E, 0x41, 0x41, 0x41, 0x3E}, {0x46, 0x49, 0x49, 0x49, 0x31}, {0x3F, 0x40, 0x40, 0x40, 0x3F},
  {0x44, 0x28, 0x10, 0x28, 0x44},
};

void command(byte value) {
  Wire.beginTransmission(SCREEN);
  Wire.write(0x00);  // what follows is a command
  Wire.write(value);
  Wire.endTransmission();
}

// Writes a line of 21 characters (a page of the screen, 8 dots high), and spaces after the text.
void line(byte page, const char* text) {
  command(0xB0 | page);
  command(0x02);  // from column 2
  command(0x10);
  for (int i = 0; i < 21; i++) {
    const char* at = *text ? strchr(GLYPHS, *text++) : nullptr;
    Wire.beginTransmission(SCREEN);
    Wire.write(0x40);  // what follows is picture data
    for (int column = 0; column < 5; column++) Wire.write(at ? FONT[at - GLYPHS][column] : 0);
    Wire.write(0);
    Wire.endTransmission();
  }
}

// The screen may have been wired a moment ago: it is prepared every time.
void showOnScreen(const byte* addresses, int found) {
  command(0x20); command(0x02);  // page addressing
  command(0xA1);                 // flip columns, as the usual libraries do
  command(0xC8);                 // flip rows
  command(0x8D); command(0x14);  // charge pump on
  char text[22];
  snprintf(text, sizeof text, "%d FOUND", found);
  line(0, text);
  line(1, "");
  // One line for each device, as many as fit.
  for (int i = 0; i < 6; i++) {
    text[0] = 0;
    if (i < found) snprintf(text, sizeof text, "0x%02X %s", addresses[i], usual(addresses[i]));
    line(2 + i, text);
  }
  command(0xAF);  // display on
}

void setup() {
  Serial.begin(9600);
  Wire.begin();
}

void loop() {
  byte addresses[127];
  int found = 0;
  bool screen = false;
  Serial.println("Scanning...");
  for (byte address = 1; address < 127; address++) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0) {
      Serial.print("Found 0x");
      if (address < 16) Serial.print('0');
      Serial.println(address, HEX);
      addresses[found++] = address;
      if (address == SCREEN) screen = true;
    }
  }
  Serial.print("Done, ");
  Serial.print(found);
  Serial.println(" found");
  if (screen) showOnScreen(addresses, found);
  delay(2000);
}
