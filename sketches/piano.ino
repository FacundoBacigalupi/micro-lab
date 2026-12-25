// A piano on sixteen keys wired as a 4x4 keypad and a buzzer, which also plays a song by itself while the SONG switch is on.
//
// Write your own song here: a letter for each note (C D E F G A B), and after it, if you want:
//   -  the octave below         +  the octave above        #  a semitone higher
//   a number: how long it lasts, in eighth notes (2 if there is none)
// R is a rest. Spaces do not matter.
const char SONG[] =
  "E E F G  G F E D  C C D E  E3 D1 D4 "
  "E E F G  G F E D  C C D E  D3 C1 C4 "
  "D D E C  D E1 F1 E C  D E1 F1 E D  C D G-4 "
  "E E F G  G F E D  C C D E  D3 C1 C4 R4";  // Ode to Joy, by Beethoven
const int EIGHTH = 200;  // how long an eighth note lasts, in ms: less is faster

#include <LiquidCrystal.h>

LiquidCrystal screen(12, 13, A1, A2, A3, A4);  // RS, E, D4, D5, D6, D7
const int COLUMNS[4] = {2, 3, 4, 5};
const int ROWS[4] = {6, 7, 8, 9};
const int BUZZER = 10;
const int PLAY = A0;  // the SONG switch

// Notes are counted in semitones from C0, so that C4 is 48. The sixteen keys go up one semitone each, from C4.
const int FIRST = 48;
const char LETTERS[] = "CDEFGAB";
const char *const NAMES[7] = {"Do", "Re", "Mi", "Fa", "Sol", "La", "Si"};
const int SEMITONES[7] = {0, 2, 4, 5, 7, 9, 11};  // the white keys of an octave; the others are black

const char *next = SONG;       // the note of the song that comes next
unsigned long noteEnds = 0;    // when the one that sounds is over
bool wasPlaying = false;
int lastKey = -1;              // the key that sounds, or -1
unsigned int heldKeys = 0;     // the ones that are down, a bit for each

// The keys that are down, a bit for each.
unsigned int scan() {
  unsigned int found = 0;
  for (int c = 0; c < 4; c++) {
    pinMode(COLUMNS[c], OUTPUT);
    digitalWrite(COLUMNS[c], LOW);
    delayMicroseconds(10);
    for (int r = 0; r < 4; r++)
      if (digitalRead(ROWS[r]) == LOW) found |= 1u << (r * 4 + c);
    pinMode(COLUMNS[c], INPUT);
  }
  return found;
}

// The highest of some keys, or -1 if there is none.
int highest(unsigned int keys) {
  int key = -1;
  for (; keys; keys >>= 1) key++;
  return key;
}

void title(const char *text) {
  screen.setCursor(0, 0);
  screen.print(text);
}

int hertzOf(int note) {
  return round(261.63 * pow(2, (note - FIRST) / 12.0));
}

// Writes a note, such as "Sol (G4) 392 Hz".
void show(int note) {
  int letter = 6;
  while (SEMITONES[letter] > note % 12) letter--;
  bool sharp = SEMITONES[letter] != note % 12;
  char text[28];
  snprintf(text, sizeof text, "%s%s (%c%d) %d Hz        ", NAMES[letter], sharp ? "#" : "", LETTERS[letter], note / 12, hertzOf(note));
  text[16] = 0;
  screen.setCursor(0, 1);
  screen.print(text);
}

void clearNote() {
  screen.setCursor(0, 1);
  screen.print("                ");
}

// Reads one note of the song and plays it.
void playNext() {
  while (*next == ' ') next++;
  if (!*next) next = SONG;
  char letter = *next++;
  int octave = 4, length = 0;
  bool sharp = false;
  for (; *next == '-' || *next == '+' || *next == '#'; next++) {
    if (*next == '-') octave--;
    if (*next == '+') octave++;
    if (*next == '#') sharp = true;
  }
  while (isDigit(*next)) length = length * 10 + (*next++ - '0');
  int time = (length ? length : 2) * EIGHTH;
  noteEnds = millis() + time;
  const char *found = strchr(LETTERS, letter);
  if (!found) {  // a rest
    clearNote();
    return;
  }
  int note = octave * 12 + SEMITONES[found - LETTERS] + sharp;
  tone(BUZZER, hertzOf(note), time - 45);  // a little silence, to tell two equal notes apart
  show(note);
}

void setup() {
  for (int pin : ROWS) pinMode(pin, INPUT_PULLUP);
  pinMode(PLAY, INPUT);
  pinMode(BUZZER, OUTPUT);
  screen.begin(16, 2);
  title("Piano: hold keys");
}

void loop() {
  bool playing = digitalRead(PLAY);
  if (playing != wasPlaying) {
    wasPlaying = playing;
    noTone(BUZZER);
    clearNote();
    title(playing ? "Song            " : "Piano: hold keys");
    next = SONG;
    noteEnds = millis();
    lastKey = -1;
  }
  if (playing) {
    if ((long)(millis() - noteEnds) >= 0) playNext();
    return;
  }
  // The last key that went down is the one that sounds: the buzzer plays one note at a time.
  unsigned int down = scan();
  int key = lastKey;
  if (down & ~heldKeys) key = highest(down & ~heldKeys);
  else if (key < 0 || !(down >> key & 1)) key = highest(down);
  heldKeys = down;
  if (key != lastKey) {
    lastKey = key;
    if (key < 0) {
      noTone(BUZZER);
      clearNote();
    } else {
      tone(BUZZER, hertzOf(FIRST + key));
      show(FIRST + key);
    }
  }
  delay(5);
}
