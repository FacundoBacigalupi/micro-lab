// The Raspberry Pi Pico has 26 pins you can use; GP25 is the light on the board. delay() puts the chip to sleep,
// which the emulator skips over, so this runs at full speed. Serial1 is UART0, on GP0 and GP1.
void setup() {
  pinMode(25, OUTPUT);
  Serial1.begin(9600);
}

void loop() {
  digitalWrite(25, HIGH);
  Serial1.println("on");
  delay(500);
  digitalWrite(25, LOW);
  Serial1.println("off");
  delay(500);
}
