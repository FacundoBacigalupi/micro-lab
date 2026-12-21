// A message and the seconds since the board started, on a 16x2 screen.
#include <LiquidCrystal.h>

LiquidCrystal screen(12, 11, 5, 4, 3, 2);  // RS, E, D4, D5, D6, D7

void setup() {
  screen.begin(16, 2);
  screen.print("Hello, Micro Lab");
}

void loop() {
  screen.setCursor(0, 1);
  screen.print(millis() / 1000);
  screen.print(" seconds");
  delay(200);
}
