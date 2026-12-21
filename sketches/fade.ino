// analogWrite gives in-between brightness by switching the pin very fast (PWM).
void setup() {
  pinMode(9, OUTPUT);
}

void loop() {
  for (int level = 0; level <= 255; level += 5) {
    analogWrite(9, level);
    delay(20);
  }
  for (int level = 255; level >= 0; level -= 5) {
    analogWrite(9, level);
    delay(20);
  }
}
