// The master of an SPI link between two ATtiny85, through the USI in three-wire mode. DO (PB1) is MOSI, DI (PB0) is MISO and
// USCK (PB2) is the clock. The chip on the other end is the slave of sketches/tiny-spi-slave.ino: it answers each byte with the
// one it got before, plus one. Twice a second the master sends 0x5A or 0x11 in turns, then a zero to clock the answer out, and
// lights PB4 when 0x5A comes back as 0x5B: the two lights blink together.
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
  static bool on = false;
  on = !on;
  delay(500);
  byte value = on ? 0x5A : 0x11;
  transfer(value);
  delayMicroseconds(50);  // time for the slave to read the byte and prepare the answer
  byte answer = transfer(0x00);
  digitalWrite(4, on && answer == 0x5B);
}
