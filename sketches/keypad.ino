// A 4x4 matrix keypad: sixteen keys, each one a switch between a row and a column. To find out which key is held down the
// sketch pulls one column low at a time and looks at the four rows (kept high by the pull-ups): a row that goes low
// means the key where that row and the column cross is down. A column that is not being scanned is let go (INPUT), so that
// it pulls nothing: the keypad only feels the column that is an output and low. D13 is on while any key is held.
const int COLUMNS[4] = {2, 3, 4, 5};
const int ROWS[4] = {6, 7, 8, 9};
const int LED = 13;
const char KEYS[16] = {'1', '2', '3', 'A', '4', '5', '6', 'B', '7', '8', '9', 'C', '*', '0', '#', 'D'};

char last = 0;

// The key that is held down, or 0 if none (the last one found if there are several).
char scan() {
  char found = 0;
  for (int c = 0; c < 4; c++) {
    pinMode(COLUMNS[c], OUTPUT);
    digitalWrite(COLUMNS[c], LOW);
    delayMicroseconds(10);
    for (int r = 0; r < 4; r++) {
      if (digitalRead(ROWS[r]) == LOW) found = KEYS[r * 4 + c];
    }
    pinMode(COLUMNS[c], INPUT);
  }
  return found;
}

void setup() {
  Serial.begin(9600);
  for (int r = 0; r < 4; r++) pinMode(ROWS[r], INPUT_PULLUP);
  for (int c = 0; c < 4; c++) pinMode(COLUMNS[c], INPUT);
  pinMode(LED, OUTPUT);
  Serial.println("Press a key");
}

void loop() {
  char key = scan();
  if (key != last) {
    last = key;
    if (key) {
      Serial.print("Key: ");
      Serial.println(key);
    }
  }
  digitalWrite(LED, key != 0);
  delay(10);
}
