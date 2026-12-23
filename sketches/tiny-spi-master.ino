// The master of an SPI link between two ATtiny85, through the USI in three-wire mode. DO (PB1) is MOSI, DI (PB0) is MISO and
// USCK (PB2) is the clock. The chip on the other end is the slave of sketches/tiny-spi-slave.ino: it answers each byte with the
// one it got before, plus one. The master sends 0x5A, then a zero to clock the answer out, and lights PB4 if it comes back as 0x5B.
//
// The clock is moved by software at full speed: the simulator runs two chips that are wired together in steps of a microsecond.
const byte STROBE = (1 << USIWM0) | (1 << USICS1) | (1 << USICLK) | (1 << USITC);

byte transfer(byte value) {
  USIDR = value;
  USISR = (1 << USIOIF);
  do {
    delayMicroseconds(5);
    USICR = STROBE;  // each write toggles USCK; the register shifts on the rising edge and the counter counts both
  } while (!(USISR & (1 << USIOIF)));
  return USIDR;
}

void setup() {
  pinMode(2, OUTPUT);  // USCK
  pinMode(1, OUTPUT);  // DO
  pinMode(0, INPUT);   // DI
  pinMode(4, OUTPUT);
}

void loop() {
  delay(100);
  transfer(0x5A);
  delayMicroseconds(50);  // time for the slave to read the byte and prepare the answer
  byte answer = transfer(0x00);
  digitalWrite(4, answer == 0x5B);
}
