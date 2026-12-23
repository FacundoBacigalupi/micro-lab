// A DHT11 temperature and humidity sensor on one wire. The DHT sensor library (Adafruit) does the whole conversation: it
// holds DATA low for 20 ms to ask, lets go, and times the 40 pulses the sensor answers with (a short high is a 0 bit,
// a long one is a 1). The sensor can be asked once a second at most, so the sketch reads every two seconds. D13 turns on
// above 30 degrees.
#include <DHT.h>

const int DATA = 2;
const int LED = 13;

DHT dht(DATA, DHT11);

void setup() {
  Serial.begin(9600);
  pinMode(LED, OUTPUT);
  dht.begin();
}

void loop() {
  delay(2000);
  float humidity = dht.readHumidity();
  float celsius = dht.readTemperature();
  if (isnan(humidity) || isnan(celsius)) {
    Serial.println("Read failed");
    return;
  }
  Serial.print("Humidity: ");
  Serial.print((int)humidity);
  Serial.print(" %  Temperature: ");
  Serial.print((int)celsius);
  Serial.println(" C");
  digitalWrite(LED, celsius > 30);
}
