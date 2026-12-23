// The ATtiny85 has no serial port, so this sketch makes one in software: it sets PB3 high or low by hand, one bit every 104
// microseconds (9600 baud, 8 data bits, no parity, one stop bit), which is what a serial port does. The page reads the frames
// on the pins and shows the text in the serial monitor (at any usual baud rate: it finds out which). What you type in the monitor
// arrives as frames on every input pin with nothing wired to it, and the sketch listens on PB2 (RX): it answers with the letter.
// PB4 blinks once per line.
const byte TX = 3;
const byte RX = 2;
const byte BIT_US = 103;  // 104 microseconds less what the instructions between two bits take

void sendByte(byte value) {
  noInterrupts();            // the timer of millis() must not stretch a bit
  PORTB &= ~(1 << TX);       // the start bit
  delayMicroseconds(BIT_US);
  for (byte i = 0; i < 8; i++) {
    if (value & 1) PORTB |= (1 << TX); else PORTB &= ~(1 << TX);
    value >>= 1;
    delayMicroseconds(BIT_US);
  }
  PORTB |= (1 << TX);        // the stop bit, and the line stays high
  delayMicroseconds(BIT_US * 2);
  interrupts();
}

// Waits up to `timeout` milliseconds for a frame on RX and returns its byte, or -1.
int readByte(unsigned int timeout) {
  unsigned long start = millis();
  while (PINB & (1 << RX)) {
    if (millis() - start > timeout) return -1;
  }
  noInterrupts();
  delayMicroseconds(BIT_US + BIT_US / 2 - 10);  // the middle of the first data bit
  byte value = 0;
  for (byte i = 0; i < 8; i++) {
    if (PINB & (1 << RX)) value |= (1 << i);
    delayMicroseconds(BIT_US);
  }
  interrupts();
  delayMicroseconds(BIT_US);                      // the stop bit
  return value;
}

void print(const char* text) {
  while (*text) sendByte(*text++);
}

void setup() {
  pinMode(TX, OUTPUT);
  PORTB |= (1 << TX);
  pinMode(RX, INPUT_PULLUP);
  pinMode(4, OUTPUT);
}

void loop() {
  static unsigned int count = 0;
  digitalWrite(4, HIGH);
  print("Hello from the ATtiny85, line ");
  char number[6];
  utoa(++count, number, 10);
  print(number);
  print("\n");
  digitalWrite(4, LOW);
  int typed = readByte(1000);   // waits a second for a letter
  if (typed >= 0) {
    print("You typed: ");
    sendByte(typed);
    print("\n");
  }
}
