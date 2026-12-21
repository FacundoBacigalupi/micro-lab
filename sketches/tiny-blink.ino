// An ATtiny85 has no serial port. Pins 0 to 4 are PB0 to PB4, and millis() runs on timer 0.
void setup() {
  pinMode(0, OUTPUT);
  pinMode(1, OUTPUT);
}

void loop() {
  digitalWrite(0, (millis() / 500) % 2); // changes every 500 ms
  digitalWrite(1, (millis() / 300) % 2); // changes every 300 ms
}
