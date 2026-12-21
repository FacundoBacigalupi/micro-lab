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

const WORDS: Record<string, string> = {};
const add = (kind: string, words: string) => words.split(' ').forEach((w) => (WORDS[w] = kind));
add('kw', 'if else for while do switch case default break continue return goto const static volatile struct class enum typedef sizeof new delete public private protected unsigned signed extern inline');
add('ty', 'void int long short char float double bool boolean byte word size_t String uint8_t uint16_t uint32_t int8_t int16_t int32_t');
add('co', 'HIGH LOW INPUT OUTPUT INPUT_PULLUP LED_BUILTIN true false null NULL A0 A1 A2 A3 A4 A5 PI');
add('fn', 'setup loop pinMode digitalWrite digitalRead analogRead analogWrite delay delayMicroseconds millis micros map constrain min max abs pow sqrt random randomSeed tone noTone shiftOut shiftIn pulseIn attachInterrupt Serial Servo');

const TOKEN = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|(^[ \t]*#[^\n]*)|(\b(?:0[xX][0-9a-fA-F]+|0[bB][01]+|\d+\.?\d*(?:[eE][+-]?\d+)?)[uUlLfF]*\b)|([A-Za-z_]\w*)/gm;

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** HTML of a sketch with its comments, strings, numbers and words wrapped in `<span class="tk-…">`. */
export function highlight(source: string): string {
  let html = '';
  let last = 0;
  for (const m of source.matchAll(TOKEN)) {
    const kind = m[1] ? 'cm' : m[2] ? 'st' : m[3] ? 'pp' : m[4] ? 'nu' : WORDS[m[5]];
    html += escape(source.slice(last, m.index));
    html += kind ? `<span class="tk-${kind}">${escape(m[0])}</span>` : escape(m[0]);
    last = m.index! + m[0].length;
  }
  return html + escape(source.slice(last));
}
