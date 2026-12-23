// An ATtiny85 talking to a 25LC256 SPI EEPROM through the USI in three-wire mode, which is its SPI master.
// DI (PB0) is MISO, DO (PB1) is MOSI and USCK (PB2) is the clock; CS is PB3 and the light is on PB4.
// The sketch stores a text, reads it back and lights PB4 if what came back is what it wrote.
const byte CS_PIN = 3;
const byte LIGHT = 4;

// Three-wire mode, clock from the software strobe: each write of USITC toggles USCK and counts one edge, and the register
// shifts on the rising one. Sixteen edges make a byte, and then the flag USIOIF is raised.
const byte STROBE = (1 << USIWM0) | (1 << USICS1) | (1 << USICLK) | (1 << USITC);

byte transfer(byte value) {
  USIDR = value;
  USISR = (1 << USIOIF);
  do {
    USICR = STROBE;
  } while (!(USISR & (1 << USIOIF)));
  return USIDR;
}

void begin(byte command) {
  digitalWrite(CS_PIN, LOW);
  transfer(command);
}

void end() {
  digitalWrite(CS_PIN, HIGH);
}

void writeBytes(unsigned int address, const byte* bytes, int count) {
  begin(0x06);  // WREN
  end();
  begin(0x02);  // WRITE
  transfer(address >> 8);
  transfer(address & 0xFF);
  for (int i = 0; i < count; i++) transfer(bytes[i]);
  end();
}

void readBytes(unsigned int address, byte* bytes, int count) {
  begin(0x03);  // READ
  transfer(address >> 8);
  transfer(address & 0xFF);
  for (int i = 0; i < count; i++) bytes[i] = transfer(0);
  end();
}

void setup() {
  pinMode(CS_PIN, OUTPUT);
  digitalWrite(CS_PIN, HIGH);
  pinMode(2, OUTPUT);  // USCK
  pinMode(1, OUTPUT);  // DO
  pinMode(0, INPUT);   // DI
  pinMode(LIGHT, OUTPUT);

  const char text[] = "MICRO LAB";
  writeBytes(0, (const byte*)text, sizeof(text));

  char back[sizeof(text)];
  readBytes(0, (byte*)back, sizeof(text));
  bool same = true;
  for (unsigned int i = 0; i < sizeof(text); i++) same = same && back[i] == text[i];
  digitalWrite(LIGHT, same);
}

void loop() {}
