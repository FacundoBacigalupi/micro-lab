// An SSD1327 OLED screen of 128x128 pixels in 16 levels of gray on the Pico, drawn with the Adafruit SSD1327 and GFX libraries.
// begin() first checks that the screen answers (an empty write on the bus), then sends its start-up commands.
// Sixteen bars, one for each level of gray, a diagonal ramp, a disc and some text.
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1327.h>

Adafruit_SSD1327 display(128, 128, &Wire, -1, 400000);
bool ready = false;

void setup() {
  Serial.begin(9600);
  Wire.begin();
  if (!display.begin(0x3D)) return;
  ready = true;
  display.clearDisplay();
  for (int n = 0; n < 16; n++) display.fillRect(n * 8, 0, 8, 32, n);
  for (int y = 32; y < 64; y++)
    for (int x = 0; x < 128; x++) display.drawPixel(x, y, ((x + y) >> 2) & 15);
  for (int r = 15; r > 0; r--) display.fillCircle(64, 96, r * 2, 15 - r);
  display.setTextSize(1);
  display.setTextColor(SSD1327_WHITE);
  display.setCursor(2, 36);
  display.print("PICO");
  display.display();
}

void loop() {
  // The message is repeated because the first lines can go out before the computer is listening.
  Serial.println(ready ? "Screen found" : "No screen");
  if (!ready) {
    delay(1000);
    return;
  }
  // The contrast goes down and up, so the screen breathes.
  for (int c = 0x30; c < 0xFF; c += 0x10) {
    display.setContrast(c);
    delay(60);
  }
  for (int c = 0xFF; c > 0x30; c -= 0x10) {
    display.setContrast(c);
    delay(60);
  }
}
