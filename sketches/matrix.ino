// A heart and a face on an 8x8 matrix (MAX7219). The knob sets the speed.
const int DIN = 11, CS = 10, CLK = 13;

const byte heart[8] = {0x00, 0x66, 0xFF, 0xFF, 0x7E, 0x3C, 0x18, 0x00};
const byte face[8] = {0x3C, 0x42, 0xA5, 0x81, 0xA5, 0x99, 0x42, 0x3C};

void send(byte address, byte data) {
  digitalWrite(CS, LOW);
  shiftOut(DIN, CLK, MSBFIRST, address);
  shiftOut(DIN, CLK, MSBFIRST, data);
  digitalWrite(CS, HIGH);  // the matrix stores it here
}

void show(const byte *picture) {
  for (int row = 0; row < 8; row++) send(row + 1, picture[row]);
}

void setup() {
  pinMode(DIN, OUTPUT);
  pinMode(CS, OUTPUT);
  pinMode(CLK, OUTPUT);
  send(12, 1);  // leave shutdown mode
  send(11, 7);  // use the 8 rows
  send(9, 0);   // no digit decoding
}

void loop() {
  show(heart);
  delay(analogRead(A0) + 100);
  show(face);
  delay(analogRead(A0) + 100);
}
