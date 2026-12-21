// Type 1 or 0 in the serial monitor to switch the light.
void setup() {
  pinMode(13, OUTPUT);
  Serial.begin(9600);
  Serial.println("Type 1 to turn the light on, 0 to turn it off");
}

void loop() {
  if (Serial.available()) {
    char c = Serial.read();
    if (c == '1') {
      digitalWrite(13, HIGH);
      Serial.println("on");
    }
    if (c == '0') {
      digitalWrite(13, LOW);
      Serial.println("off");
    }
  }
}
