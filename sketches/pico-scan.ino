// An I2C scanner on the Pico: it asks every address from 1 to 126 with an empty write and prints the ones that answer.
// arduino-pico does the empty write by hand on the SDA and SCL pins (the controller cannot send it), which is how
// the Adafruit libraries check that their device is there too.
#include <Wire.h>

void setup() {
  Serial.begin(9600);
  Wire.begin();
}

void loop() {
  int found = 0;
  Serial.println("Scanning...");
  for (byte address = 1; address < 127; address++) {
    Wire.beginTransmission(address);
    if (Wire.endTransmission() == 0) {
      Serial.print("Found 0x");
      if (address < 16) Serial.print('0');
      Serial.println(address, HEX);
      found++;
    }
  }
  Serial.print("Done, ");
  Serial.print(found);
  Serial.println(" found");
  delay(2000);
}
