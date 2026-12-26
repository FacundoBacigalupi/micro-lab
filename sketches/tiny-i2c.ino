// I2C on an ATtiny85, which has no TWI: the USI (universal serial interface) shifts the bits and the sketch strobes the
// clock, as the TinyWireM library does. SDA is PB0 and SCL is PB2. The sketch reads a temperature sensor (LM75, 0x48) ten times
// a second and writes the degrees on an OLED screen (0x3C) in large digits: PB1 lights from 30 degrees up.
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

// The digits, five columns each; the last two are the minus sign and the C. The low bit is the top dot.
const byte FONT[12][5] PROGMEM = {
  {0x3E, 0x51, 0x49, 0x45, 0x3E}, {0x00, 0x42, 0x7F, 0x40, 0x00}, {0x42, 0x61, 0x51, 0x49, 0x46}, {0x21, 0x41, 0x45, 0x4B, 0x31},
  {0x18, 0x14, 0x12, 0x7F, 0x10}, {0x27, 0x45, 0x45, 0x45, 0x39}, {0x3C, 0x4A, 0x49, 0x49, 0x30}, {0x01, 0x71, 0x09, 0x05, 0x03},
  {0x36, 0x49, 0x49, 0x49, 0x36}, {0x06, 0x49, 0x49, 0x29, 0x1E}, {0x08, 0x08, 0x08, 0x08, 0x08}, {0x3E, 0x41, 0x41, 0x41, 0x22},
};
const byte MINUS = 10, LETTER_C = 11, BLANK = 12;

// Starts to send picture data to a page (a row 8 dots high) from a column on. It ends with stop().
void drawAt(byte page, byte column) {
  command(0xB0 | page);
  command(column & 0x0F);
  command(0x10 | (column >> 4));
  start();
  send(0x3C << 1);
  send(0x40);
}

// Draws the same bits in a stretch of a page.
void fill(byte page, byte column, byte count, byte bits) {
  drawAt(page, column);
  while (count--) send(bits);
  stop();
}

// Draws a character four times its size, on the pages 2 to 5.
void big(byte column, byte which) {
  for (byte page = 0; page < 4; page++) {
    drawAt(2 + page, column);
    for (byte x = 0; x < 5; x++) {
      byte dots = which == BLANK ? 0 : pgm_read_byte(&FONT[which][x]) >> (page * 2);
      byte bits = (dots & 1 ? 0x0F : 0) | (dots & 2 ? 0xF0 : 0);  // each dot is four dots high...
      for (byte i = 0; i < 4; i++) send(bits);                    // ...and four wide
    }
    stop();
  }
}

// The temperature in large digits and, below, a bar of two dots for each degree.
void show(int8_t degrees) {
  byte value = degrees < 0 ? -degrees : degrees;
  big(8, degrees < 0 ? MINUS : value >= 100 ? 1 : BLANK);
  big(32, value >= 10 ? value / 10 % 10 : BLANK);
  big(56, value % 10);
  big(92, LETTER_C);
  byte length = degrees <= 0 ? 0 : value >= 64 ? 128 : value * 2;
  fill(7, 0, length, 0x7E);
  fill(7, length, 128 - length, 0);
}

int8_t readDegrees() {
  start();
  send(0x48 << 1);
  send(0x00);                                // register 0: the temperature
  start();                                   // a repeated start
  send((0x48 << 1) | 1);
  int8_t whole = receive(false);
  receive(true);
  stop();
  return whole;
}

void setup() {
  pinMode(1, OUTPUT);
  PORTB |= (1 << SDA_PIN) | (1 << SCL_PIN);
  DDRB |= (1 << SDA_PIN) | (1 << SCL_PIN);
  USIDR = 0xFF;
  USICR = (1 << USIWM1) | (1 << USICS1) | (1 << USICLK);
  USISR = EIGHT_BITS;
  command(0x8D); command(0x14);              // charge pump on
  command(0x20); command(0x02);              // page addressing
  command(0xA1); command(0xC8);              // column 0 on the left and page 0 at the top
  for (byte page = 0; page < 8; page++) fill(page, 0, 128, 0);
  command(0xAF);                             // screen on
}

void loop() {
  static int8_t shown = -128;
  static byte mark = 0;
  int8_t degrees = readDegrees();
  digitalWrite(1, degrees >= 30);
  if (degrees != shown) {                    // the digits are only sent again when they change
    show(degrees);
    shown = degrees;
  }
  fill(0, mark, 8, 0);                       // a mark that takes a step with every reading
  mark = (mark + 8) & 127;
  fill(0, mark, 8, 0x3C);
  delay(100);
}
