// A short melody on a buzzer wired to pin 8: tone() makes the pulses and the page plays them.
const int BUZZER = 8;
const int NOTES[] = {262, 294, 330, 349, 392, 349, 330, 294, 262};  // C D E F G F E D C, in Hz

void setup() {
  pinMode(BUZZER, OUTPUT);
}

void loop() {
  for (int i = 0; i < 9; i++) {
    tone(BUZZER, NOTES[i], 250);  // a note for 250 ms
    delay(300);
  }
  delay(1000);
}
