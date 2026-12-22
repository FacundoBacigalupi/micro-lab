// A real-time clock (DS1307, address 0x68) on I2C, on the Pico. The sketch sets 28 February 2024, 23:59:50, then reads
// the time and the date every second: at midnight the date goes to the 29th (2024 is a leap year).
// The clock keeps its numbers in BCD: two decimal digits, four bits each (so 59 is 0x59, not 0x3B).
#include <Wire.h>

const byte CLOCK = 0x68;
const int LED = 25;  // the light on the board

byte toBcd(int value) { return ((value / 10) << 4) | (value % 10); }
int fromBcd(byte value) { return (value >> 4) * 10 + (value & 0x0F); }

void two(int value) {
  if (value < 10) Serial.print('0');
  Serial.print(value);
}

void setup() {
  Serial.begin(9600);
  Wire.begin();
  pinMode(LED, OUTPUT);
  Wire.beginTransmission(CLOCK);
  Wire.write(0);            // start at register 0: seconds, minutes, hours, weekday, date, month, year
  Wire.write(toBcd(50));
  Wire.write(toBcd(59));
  Wire.write(toBcd(23));
  Wire.write(toBcd(3));
  Wire.write(toBcd(28));
  Wire.write(toBcd(2));
  Wire.write(toBcd(24));
  Wire.endTransmission();
}

void loop() {
  Wire.beginTransmission(CLOCK);
  Wire.write(0);            // point at register 0
  Wire.endTransmission(false);
  Wire.requestFrom((uint8_t)CLOCK, (size_t)7);
  int seconds = fromBcd(Wire.read() & 0x7F);
  int minutes = fromBcd(Wire.read());
  int hours = fromBcd(Wire.read() & 0x3F);
  Wire.read();              // the day of the week is not shown
  int date = fromBcd(Wire.read());
  int month = fromBcd(Wire.read());
  int year = fromBcd(Wire.read());
  Serial.print("20"); two(year); Serial.print('-'); two(month); Serial.print('-'); two(date); Serial.print(' ');
  two(hours); Serial.print(':'); two(minutes); Serial.print(':'); two(seconds); Serial.println();
  digitalWrite(LED, seconds % 2);   // the light follows the seconds
  delay(1000);
}
