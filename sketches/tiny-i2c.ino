// I2C on an ATtiny85, which has no TWI: the USI (universal serial interface) shifts the bits and the sketch strobes the
// clock, as the TinyWireM library does. SDA is PB0 and SCL is PB2. The sketch turns on an OLED screen (0x3C), draws a few
// bytes on it and reads a temperature sensor (LM75, 0x48): PB1 lights from 30 degrees up.
const byte SDA_PIN = 0;
const byte SCL_PIN = 2;

// The count the status register starts from: 0 for eight bits (16 edges) and 14 for one bit (2 edges).
const byte EIGHT_BITS = (1 << USISIF) | (1 << USIOIF) | (1 << USIPF) | (1 << USIDC);
const byte ONE_BIT = EIGHT_BITS | (0x0E << USICNT0);
// Two-wire mode, clock from the software strobe: writing USITC toggles SCL and counts an edge.
const byte STROBE = (1 << USIWM1) | (1 << USICS1) | (1 << USICLK) | (1 << USITC);

byte transfer(byte status) {
  USISR = status;
  do {
    delayMicroseconds(5);
    USICR = STROBE;                          // SCL goes up
    while (!(PINB & (1 << SCL_PIN))) {}
    delayMicroseconds(5);
    USICR = STROBE;                          // SCL goes down
  } while (!(USISR & (1 << USIOIF)));
  delayMicroseconds(5);
  byte data = USIDR;
  USIDR = 0xFF;
  DDRB |= (1 << SDA_PIN);
  return data;
}

void start() {
  PORTB |= (1 << SCL_PIN);
  while (!(PORTB & (1 << SCL_PIN))) {}
  delayMicroseconds(5);
  PORTB &= ~(1 << SDA_PIN);                  // SDA falls while SCL is high
  delayMicroseconds(5);
  PORTB &= ~(1 << SCL_PIN);
  PORTB |= (1 << SDA_PIN);
}

void stop() {
  PORTB &= ~(1 << SDA_PIN);
  PORTB |= (1 << SCL_PIN);
  delayMicroseconds(5);
  PORTB |= (1 << SDA_PIN);                   // SDA rises while SCL is high
  delayMicroseconds(5);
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

void command(byte value) {
  start();
  send(0x3C << 1);
  send(0x00);
  send(value);
  stop();
}

void setup() {
  pinMode(1, OUTPUT);
  PORTB |= (1 << SDA_PIN) | (1 << SCL_PIN);
  DDRB |= (1 << SDA_PIN) | (1 << SCL_PIN);
  USIDR = 0xFF;
  USICR = (1 << USIWM1) | (1 << USICS1) | (1 << USICLK);
  USISR = EIGHT_BITS;
  command(0xAF);                             // screen on
  start();
  send(0x3C << 1);
  send(0x40);                                // picture data follows
  for (byte i = 0; i < 16; i++) send(0xFF);  // a bar in the top left
  stop();
}

void loop() {
  start();
  send(0x48 << 1);
  send(0x00);                                // register 0: the temperature
  start();                                   // a repeated start
  send((0x48 << 1) | 1);
  byte whole = receive(false);
  receive(true);
  stop();
  digitalWrite(1, whole >= 30);
  delay(100);
}
