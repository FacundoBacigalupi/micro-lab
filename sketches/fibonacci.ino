// The computer made of gates does the sums; this board only watches and shows.
// Each time the computer stores a number in its RAM one of the two write lines goes high: the sketch then reads the 8 bits
// of the accumulator, writes the number on the screen, adds a bar to the matrix and plays a note.
#include <LiquidCrystal.h>

LiquidCrystal screen(8, 9, 10, 11, 12, 13);         // RS, E, D4, D5, D6, D7
const int DIN = 5, CS = 6, CLK = 7;                 // 8x8 matrix (MAX7219)
const int BUZZER = 4;
const int WRITE[2] = {2, 3};                        // the write lines of RAM 0 and RAM 1
const int ACC[8] = {A0, A1, A2, A3, A4, A5, 0, 1};  // the accumulator, bit 0 to bit 7

// A pentatonic scale, in Hz: each Fibonacci number is one step higher.
const int NOTES[13] = {131, 147, 165, 196, 220, 262, 294, 330, 392, 440, 523, 587, 659};

byte history[8];  // the last eight numbers, the newest at the end
byte count = 0;
bool before[2];

void send(byte address, byte data) {
  digitalWrite(CS, LOW);
  shiftOut(DIN, CLK, MSBFIRST, address);
  shiftOut(DIN, CLK, MSBFIRST, data);
  digitalWrite(CS, HIGH);  // the matrix stores it here
}

// How many bits a number takes: 1 takes one and 233 takes all eight.
int bitsOf(byte value) {
  int bits = 0;
  for (; value; value >>= 1) bits++;
  return bits;
}

// A bar for each number, as tall as the bits it takes.
void drawBars() {
  for (int row = 0; row < 8; row++) {
    byte line = 0;
    for (int i = 0; i < 8; i++)
      if (bitsOf(history[i]) >= 8 - row) line |= 128 >> i;
    send(row + 1, line);
  }
}

void drawText(int word, int value) {
  char text[24];
  snprintf(text, sizeof text, "RAM %d = %-8d", word, value);
  screen.setCursor(0, 0);
  screen.print(text);
  // The newest numbers that fit in the 16 characters of the line.
  String line;
  for (int i = 7; i >= 8 - count; i--) {
    String next = String(history[i]) + (line.length() ? " " : "") + line;
    if (next.length() > 16) break;
    line = next;
  }
  while (line.length() < 16) line += ' ';
  screen.setCursor(0, 1);
  screen.print(line);
}

void play(int value) {
  int step = 0;
  for (int a = 1, b = 2; b <= value && step < 12; step++) {
    int next = a + b;
    a = b;
    b = next;
  }
  tone(BUZZER, NOTES[step], 180);
}

void setup() {
  pinMode(DIN, OUTPUT);
  pinMode(CS, OUTPUT);
  pinMode(CLK, OUTPUT);
  pinMode(BUZZER, OUTPUT);
  for (int pin : WRITE) pinMode(pin, INPUT);
  for (int pin : ACC) pinMode(pin, INPUT);
  send(12, 1);  // leave shutdown mode
  send(11, 7);  // use the 8 rows
  send(9, 0);   // no digit decoding
  drawBars();
  screen.begin(16, 2);
  screen.print("Waiting...");
}

void loop() {
  for (int word = 0; word < 2; word++) {
    bool now = digitalRead(WRITE[word]);
    if (now && !before[word]) {
      int value = 0;
      for (int bit = 0; bit < 8; bit++) value |= digitalRead(ACC[bit]) << bit;
      for (int i = 0; i < 7; i++) history[i] = history[i + 1];
      history[7] = value;
      if (count < 8) count++;
      play(value);
      drawBars();
      drawText(word, value);
    }
    before[word] = now;
  }
}
