// The slave of an I2C link between two ATtiny85: the USI in two-wire mode, with the interrupts doing the work (the same state
// machine as the application note AVR312). It answers at address 0x20: a byte written to it is kept, and a read gives it back
// plus one. SDA is PB0 and SCL is PB2; the master is sketches/tiny-i2c-master.ino.
//
// How the USI helps: the start detector raises USISIF (and holds SCL low until the sketch is ready); the register shifts the
// bits by itself on the clock of the master, and after eight bits or the acknowledge the counter overflows and raises USIOIF.
// In the mode with USIWM0 set, SCL stays low after an overflow until the flag is cleared: that is clock stretching.
// PB4 is on once a byte has been written to it.
const byte SDA_PIN = 0;
const byte SCL_PIN = 2;
const byte ADDRESS = 0x20;

// Two-wire mode, external clock on the rising edge; waiting for a start, or in the middle of a byte.
const byte WAIT_START = (1 << USISIE) | (1 << USIWM1) | (1 << USICS1);
const byte IN_BYTE = WAIT_START | (1 << USIOIE) | (1 << USIWM0);
const byte CLEAR = (1 << USISIF) | (1 << USIOIF) | (1 << USIPF) | (1 << USIDC);
const byte ONE_BIT = CLEAR & ~(1 << USISIF) | (0x0E << USICNT0);

enum State : byte { CHECK_ADDRESS, SEND_DATA, REQUEST_ACK, CHECK_ACK, RECEIVE_DATA, STORE_AND_ACK };
volatile State state = CHECK_ADDRESS;
volatile byte stored = 0;

void sendAck() {
  USIDR = 0;
  DDRB |= (1 << SDA_PIN);
  USISR = ONE_BIT;
}

void readAck() {
  DDRB &= ~(1 << SDA_PIN);
  USIDR = 0;
  USISR = ONE_BIT;
}

void sendData() {
  DDRB |= (1 << SDA_PIN);
  USISR = CLEAR & ~(1 << USISIF);
}

void readData() {
  DDRB &= ~(1 << SDA_PIN);
  USISR = CLEAR & ~(1 << USISIF);
}

void waitForStart() {
  USICR = WAIT_START;
  USISR = CLEAR;
}

ISR(USI_START_vect) {
  state = CHECK_ADDRESS;
  DDRB &= ~(1 << SDA_PIN);
  // The start is over when SCL goes low (or SDA goes up again: then it was a stop).
  while ((PINB & (1 << SCL_PIN)) && !(PINB & (1 << SDA_PIN))) {}
  USICR = (PINB & (1 << SDA_PIN)) ? WAIT_START : IN_BYTE;
  USISR = CLEAR;
}

ISR(USI_OVF_vect) {
  switch (state) {
    case CHECK_ADDRESS:
      if ((USIDR >> 1) == ADDRESS) {
        state = (USIDR & 1) ? SEND_DATA : RECEIVE_DATA;
        delayMicroseconds(5000);  // busy for a while: the master has to wait, SCL is held low meanwhile
        sendAck();
      } else {
        waitForStart();
      }
      break;
    case CHECK_ACK:
      if (USIDR) {  // not acknowledged: the master has had enough
        waitForStart();
        break;
      }
      // fall through
    case SEND_DATA:
      USIDR = stored + 1;
      state = REQUEST_ACK;
      sendData();
      break;
    case REQUEST_ACK:
      state = CHECK_ACK;
      readAck();
      break;
    case RECEIVE_DATA:
      state = STORE_AND_ACK;
      readData();
      break;
    case STORE_AND_ACK:
      stored = USIDR;
      state = RECEIVE_DATA;
      sendAck();
      break;
  }
}

void setup() {
  pinMode(4, OUTPUT);
  PORTB |= (1 << SDA_PIN) | (1 << SCL_PIN);
  DDRB |= (1 << SCL_PIN);   // an output, so that the start detector can hold SCL low
  DDRB &= ~(1 << SDA_PIN);
  waitForStart();
  sei();
}

void loop() {
  digitalWrite(4, stored != 0);
}
