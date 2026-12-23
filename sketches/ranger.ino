// An HC-SR04 ultrasonic distance sensor: a 10 microsecond pulse on TRIG makes it send a burst of sound; ECHO then stays high
// for as long as the sound takes to go to the object and come back, which is about 58 microseconds for each centimetre.
// pulseIn measures that time. The LED on pin 13 turns on when something is closer than 30 cm.
const int TRIG = 8;
const int ECHO = 9;
const int LED = 13;

void setup() {
  Serial.begin(9600);
  pinMode(TRIG, OUTPUT);
  pinMode(ECHO, INPUT);
  pinMode(LED, OUTPUT);
}

void loop() {
  digitalWrite(TRIG, LOW);
  delayMicroseconds(2);
  digitalWrite(TRIG, HIGH);
  delayMicroseconds(10);
  digitalWrite(TRIG, LOW);
  long time = pulseIn(ECHO, HIGH, 30000);  // microseconds; 0 if nothing came back
  long cm = time / 58;
  Serial.print("Distance: ");
  Serial.print(cm);
  Serial.println(" cm");
  digitalWrite(LED, time > 0 && cm < 30);
  delay(100);
}
