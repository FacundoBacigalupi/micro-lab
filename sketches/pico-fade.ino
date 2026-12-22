// analogWrite gives in-between brightness by switching the pin very fast (PWM). The Pico has a PWM block that does
// it by itself, so the sketch only says how bright: GP16 goes from off to full and back.
void setup() {
  pinMode(16, OUTPUT);
}

void loop() {
  for (int level = 0; level <= 255; level += 5) {
    analogWrite(16, level);
    delay(20);
  }
  for (int level = 255; level >= 0; level -= 5) {
    analogWrite(16, level);
    delay(20);
  }
}
