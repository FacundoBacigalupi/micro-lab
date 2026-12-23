// A 74HC595 shift register gives the board eight more outputs for three pins. shiftOut sends a byte one bit at a time on
// DATA, each bit with a pulse on CLOCK; when the latch pin goes high the register shows the byte on its outputs.
// Here one light runs back and forth along the eight outputs.
const int DATA = 8;    // SER
const int CLOCK = 9;   // SRCLK
const int LATCH = 10;  // RCLK

void show(byte value) {
  digitalWrite(LATCH, LOW);
  shiftOut(DATA, CLOCK, MSBFIRST, value);
  digitalWrite(LATCH, HIGH);
}

void setup() {
  pinMode(DATA, OUTPUT);
  pinMode(CLOCK, OUTPUT);
  pinMode(LATCH, OUTPUT);
}

void loop() {
  for (int i = 0; i < 8; i++) {
    show(1 << i);
    delay(120);
  }
  for (int i = 6; i > 0; i--) {
    show(1 << i);
    delay(120);
  }
}
