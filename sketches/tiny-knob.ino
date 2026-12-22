// An ATtiny85 with a knob (a potentiometer) on A1, which is the pin PB2. analogRead gives 0 to 1023 and analogWrite
// takes 0 to 255, so the knob sets how bright the light on PB0 is (PWM on timer 0); PB1 turns on in the upper half.
void setup() {
  pinMode(0, OUTPUT);
  pinMode(1, OUTPUT);
}

void loop() {
  int knob = analogRead(A1);
  analogWrite(0, knob / 4);
  digitalWrite(1, knob > 511);
}
