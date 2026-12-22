// A real-time clock (DS1307, address 0x68) on I2C. The sketch sets the time to 23:59:50, then reads it every second.
// The clock keeps hours, minutes and seconds in BCD: two decimal digits, four bits each (so 59 is 0x59, not 0x3B).
#include <Wire.h>

const byte CLOCK = 0x68;

byte toBcd(int value) { return ((value / 10) << 4) | (value % 10); }
int fromBcd(byte value) { return (value >> 4) * 10 + (value & 0x0F); }

void two(int value) {
  if (value < 10) Serial.print('0');
  Serial.print(value);
}

void setup() {
  Serial.begin(9600);
  Wire.begin();
  pinMode(13, OUTPUT);
  Wire.beginTransmission(CLOCK);
  Wire.write(0);            // start at register 0: seconds, then minutes, then hours
  Wire.write(toBcd(50));
  Wire.write(toBcd(59));
  Wire.write(toBcd(23));
  Wire.endTransmission();
}

void loop() {
  Wire.beginTransmission(CLOCK);
  Wire.write(0);            // point at register 0
  Wire.endTransmission(false);
  Wire.requestFrom(CLOCK, (byte)3);
  int seconds = fromBcd(Wire.read() & 0x7F);
  int minutes = fromBcd(Wire.read());
  int hours = fromBcd(Wire.read() & 0x3F);
  two(hours); Serial.print(':'); two(minutes); Serial.print(':'); two(seconds); Serial.println();
  digitalWrite(13, seconds % 2);   // the light follows the seconds
  delay(1000);
}
