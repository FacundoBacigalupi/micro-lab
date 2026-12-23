// The master of an I2C link between two ATtiny85. SDA is PB0 and SCL is PB2; the USI shifts the bits and the sketch strobes
// the clock, as TinyWireM does. The chip on the other end (sketches/tiny-i2c-slave.ino) is a device at address 0x20 that keeps
// the byte it is sent and gives it back plus one. The master writes 0x3C, reads a byte and lights PB4 if it is 0x3D.
//
// Every step waits two milliseconds: the simulator runs the chips one millisecond at a time, so a bus at 100 kHz would be over
// before the other chip looked at it. The master also waits for SCL to really go up, which a slave can hold down (clock stretching).
const byte SDA_PIN = 0;
const byte SCL_PIN = 2;
const byte ADDRESS = 0x20;

const byte EIGHT_BITS = (1 << USISIF) | (1 << USIOIF) | (1 << USIPF) | (1 << USIDC);
const byte ONE_BIT = EIGHT_BITS | (0x0E << USICNT0);
const byte STROBE = (1 << USIWM1) | (1 << USICS1) | (1 << USICLK) | (1 << USITC);

byte transfer(byte status) {
  USISR = status;
  do {
    delay(2);
    USICR = STROBE;                          // SCL goes up
    while (!(PINB & (1 << SCL_PIN))) {}      // unless the slave holds it down
    delay(2);
    USICR = STROBE;                          // SCL goes down
  } while (!(USISR & (1 << USIOIF)));
  delay(2);
  byte data = USIDR;
  USIDR = 0xFF;
  DDRB |= (1 << SDA_PIN);
  return data;
}

void start() {
  PORTB |= (1 << SCL_PIN);
  while (!(PINB & (1 << SCL_PIN))) {}
  delay(2);
  PORTB &= ~(1 << SDA_PIN);                  // SDA falls while SCL is high
  delay(2);
  PORTB &= ~(1 << SCL_PIN);
  PORTB |= (1 << SDA_PIN);
}

void stop() {
  PORTB &= ~(1 << SDA_PIN);
  PORTB |= (1 << SCL_PIN);
  delay(2);
  PORTB |= (1 << SDA_PIN);                   // SDA rises while SCL is high
  delay(2);
}

// Sends a byte and returns true if the device acknowledged it.
bool send(byte value) {
  PORTB &= ~(1 << SCL_PIN);
  USIDR = value;
  transfer(EIGHT_BITS);
  DDRB &= ~(1 << SDA_PIN);                   // let go of SDA: the device answers
  return (transfer(ONE_BIT) & 1) == 0;
}

// Reads a byte; `last` says there will be no more (not acknowledged).
byte receive(bool last) {
  DDRB &= ~(1 << SDA_PIN);
  byte value = transfer(EIGHT_BITS);
  USIDR = last ? 0xFF : 0x00;
  transfer(ONE_BIT);
  return value;
}

void setup() {
  pinMode(4, OUTPUT);
  PORTB |= (1 << SDA_PIN) | (1 << SCL_PIN);
  DDRB |= (1 << SDA_PIN) | (1 << SCL_PIN);
  USIDR = 0xFF;
  USICR = (1 << USIWM1) | (1 << USICS1) | (1 << USICLK);
  USISR = EIGHT_BITS;
}

void loop() {
  delay(100);
  start();
  bool sent = send(ADDRESS << 1) && send(0x3C);
  stop();
  start();
  bool found = send((ADDRESS << 1) | 1);
  byte back = receive(true);
  stop();
  digitalWrite(4, sent && found && back == 0x3D);
}
