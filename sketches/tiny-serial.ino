// The ATtiny85 has no serial port, so this sketch makes one in software: it sets PB3 high or low by hand, one bit every 104
// microseconds (9600 baud, 8 data bits, no parity, one stop bit), which is what a serial port does. The page reads the frames
// on the pins and shows the text in the serial monitor. It only sends: the pin cannot be written to from the monitor.
// PB4 blinks once per line.
const byte TX = 3;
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

void print(const char* text) {
  while (*text) sendByte(*text++);
}

void setup() {
  pinMode(TX, OUTPUT);
  PORTB |= (1 << TX);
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
  delay(1000);
}
