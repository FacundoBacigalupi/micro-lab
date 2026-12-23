// A 28BYJ-48 stepper motor with a ULN2003 driver: each input of the driver powers one coil of the motor. Powering the coils
// in order moves the rotor one step at a time; one coil and then two (a half step) gives 4096 steps for a turn of the shaft.
// The sketch turns once one way, waits, and turns back.
const int PINS[4] = {8, 9, 10, 11};  // IN1 to IN4
// IN1 is bit 0: coil 1, coils 1 and 2, coil 2, coils 2 and 3...
const byte HALF_STEPS[8] = {0b0001, 0b0011, 0b0010, 0b0110, 0b0100, 0b1100, 0b1000, 0b1001};

void energize(int index) {
  for (int coil = 0; coil < 4; coil++) digitalWrite(PINS[coil], (HALF_STEPS[index] >> coil) & 1);
}

// Turns the shaft by `steps` half steps (negative: the other way), with a millisecond between each.
void turn(int steps) {
  static int index = 0;
  int direction = steps > 0 ? 1 : -1;
  for (int i = 0; i < abs(steps); i++) {
    index = (index + direction + 8) % 8;
    energize(index);
    delay(1);
  }
}

void setup() {
  for (int coil = 0; coil < 4; coil++) pinMode(PINS[coil], OUTPUT);
}

void loop() {
  turn(4096);
  delay(1000);
  turn(-4096);
  delay(1000);
}
