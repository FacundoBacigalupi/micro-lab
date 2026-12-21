// The Raspberry Pi Pico has 26 pins you can use; GP25 is the light on the board. Serial is the USB port, which the
// page answers as a computer would; Serial1 is UART0, on GP0 and GP1. delay() puts the chip to sleep, which the
// emulator skips over, so this runs at full speed.
void setup() {
  pinMode(25, OUTPUT);
  Serial.begin(115200);
}

void loop() {
  digitalWrite(25, HIGH);
  Serial.println("on");
  delay(500);
  digitalWrite(25, LOW);
  Serial.println("off");
  delay(500);
}
