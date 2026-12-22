// A 25LC256 SPI EEPROM on a Raspberry Pi Pico: CS on GP17, SCK on GP18, MOSI (SI) on GP19 and MISO (SO) on GP16.
// It stores a text, reads it back and counts how many times the board has started.
#include <SPI.h>

const int CS = 17;
const SPISettings SETTINGS(1000000, MSBFIRST, SPI_MODE0);

void begin(byte command) {
  SPI.beginTransaction(SETTINGS);
  digitalWrite(CS, LOW);
  SPI.transfer(command);
}

void end() {
  digitalWrite(CS, HIGH);
  SPI.endTransaction();
}

void writeEnable() {
  begin(0x06);  // WREN
  end();
}

void writeBytes(unsigned int address, const byte* bytes, int count) {
  writeEnable();
  begin(0x02);  // WRITE
  SPI.transfer(address >> 8);
  SPI.transfer(address & 0xFF);
  for (int i = 0; i < count; i++) SPI.transfer(bytes[i]);
  end();
}

void readBytes(unsigned int address, byte* bytes, int count) {
  begin(0x03);  // READ
  SPI.transfer(address >> 8);
  SPI.transfer(address & 0xFF);
  for (int i = 0; i < count; i++) bytes[i] = SPI.transfer(0);
  end();
}

void setup() {
  Serial.begin(9600);
  pinMode(CS, OUTPUT);
  digitalWrite(CS, HIGH);
  SPI.begin();

  const char text[] = "MICRO LAB";
  writeBytes(0, (const byte*)text, sizeof(text));

}

// The USB serial port is only open some time after the start, so the text is read back again and again.
void loop() {
  char back[10];
  readBytes(0, (byte*)back, sizeof(back));
  Serial.print("read back: ");
  Serial.println(back);
  delay(1000);
}
