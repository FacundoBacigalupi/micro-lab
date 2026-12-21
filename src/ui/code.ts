export const DEFAULT_SKETCH = `// Pins 2 to 13 are wired to the board on screen.
void setup() {
  pinMode(13, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  digitalWrite(13, HIGH);
  Serial.println("on");
  delay(500);
  digitalWrite(13, LOW);
  Serial.println("off");
  delay(500);
}
`;

/** Asks the dev server to compile a sketch; returns the HEX file or the compiler's complaint. */
export async function compileSketch(source: string): Promise<{ hex?: string; error?: string }> {
  try {
    const response = await fetch('/api/compile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source }),
    });
    return (await response.json()) as { hex?: string; error?: string };
  } catch {
    return {};
  }
}
