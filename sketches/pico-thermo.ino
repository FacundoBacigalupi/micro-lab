// A temperature sensor (LM75, address 0x48) read over I2C. The sketch first writes the register it wants (0, the
// temperature), then asks for two bytes: the whole degrees, and in the top bit of the second one the half degree.
#include <Wire.h>

const byte SENSOR = 0x48;
const int LED = 25;  // the light on the board

void setup() {
  Serial.begin(9600);
  Wire.begin();
  pinMode(LED, OUTPUT);
}

void loop() {
  Wire.beginTransmission(SENSOR);
  Wire.write(0);                    // point at register 0: the temperature
  Wire.endTransmission(false);      // no stop: the next thing is a read
  Wire.requestFrom((uint8_t)SENSOR, (size_t)2);
  int whole = Wire.read();
  int half = Wire.read() >> 7;
  Serial.print("Temperature: ");
  Serial.print(whole);
  Serial.println(half ? ".5 C" : ".0 C");
  digitalWrite(LED, whole >= 30);   // a warning light from 30 degrees up
  delay(500);
}
