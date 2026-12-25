// The slave of an SPI link between two ATtiny85, through the USI in three-wire mode with the clock coming from outside: the
// master (sketches/tiny-spi-master.ino) moves USCK (PB2). The USI shifts the bits by itself, and when eight have gone through
// it raises the overflow interrupt, which is where the sketch looks at the byte and prepares the answer: the byte plus one,
// which the master reads while it sends the next one. PB4 turns on when the byte 0x5A arrives and off when 0x11 does.
volatile byte received = 0;

ISR(USI_OVF_vect) {
  received = USIDR;
  USIDR = received + 1;
  USISR = (1 << USIOIF);  // clears the flag, and the counter goes back to zero for the next byte
}

void setup() {
  pinMode(1, OUTPUT);  // DO: the answer goes out here
  pinMode(0, INPUT);   // DI
  pinMode(2, INPUT);   // USCK, driven by the master
  pinMode(4, OUTPUT);
  USIDR = 0;
  // Three-wire mode, external clock on the rising edge, interrupt when the counter overflows.
  USICR = (1 << USIWM0) | (1 << USICS1) | (1 << USIOIE);
  sei();
}

void loop() {
  if (received == 0x5A) digitalWrite(4, HIGH);
  if (received == 0x11) digitalWrite(4, LOW);
}
