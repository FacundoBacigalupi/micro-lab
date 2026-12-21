// Turn the potentiometer to change how fast the light blinks.
void setup() {
  pinMode(13, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  int knob = analogRead(A0);  // 0 to 1023
  Serial.println(knob);
  digitalWrite(13, HIGH);
  delay(knob / 2 + 20);
  digitalWrite(13, LOW);
  delay(knob / 2 + 20);
}
