// A KY-040 rotary encoder: A and B are two square waves a quarter of a turn apart, and which one changes first tells the
// direction. This sketch reads both on every pass of loop() and looks up each change in a table: +1 for a step clockwise,
// -1 for one counter clockwise, 0 for no change (or for a jump that skips a step, which is a bounce). Four steps make
// one detent, the click you feel. The switch (SW) is low while the knob is pushed; D13 follows it.
const int PIN_A = 2;
const int PIN_B = 3;
const int PIN_SW = 4;
const int LED = 13;

// Index: (old state << 2) | new state, where a state is (A << 1) | B.
const int8_t STEP[16] = {0, -1, 1, 0, 1, 0, 0, -1, -1, 0, 0, 1, 0, 1, -1, 0};

byte last;
int steps = 0;
long detents = 0;
bool pressed = false;

byte state() {
  return (digitalRead(PIN_A) << 1) | digitalRead(PIN_B);
}

void setup() {
  Serial.begin(9600);
  pinMode(PIN_A, INPUT_PULLUP);
  pinMode(PIN_B, INPUT_PULLUP);
  pinMode(PIN_SW, INPUT_PULLUP);
  pinMode(LED, OUTPUT);
  last = state();
  Serial.println("Turn the knob");
}

void loop() {
  byte now = state();
  if (now != last) {
    steps += STEP[(last << 2) | now];
    last = now;
    if (steps >= 4 || steps <= -4) {
      detents += steps / 4;
      steps = 0;
      Serial.print("Position: ");
      Serial.println(detents);
    }
  }
  bool down = digitalRead(PIN_SW) == LOW;
  if (down != pressed) {
    pressed = down;
    digitalWrite(LED, down);
    Serial.println(down ? "Pushed" : "Released");
  }
}
