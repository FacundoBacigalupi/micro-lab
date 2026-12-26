// A drum kit on eight pads wired as a keypad, with a buzzer and an 8x8 matrix. While the BEAT switch is on it plays a rhythm by
// itself, and the pads play over it.
//
// Write your own rhythm here: a line for each drum, with a 1 on each of the 16 steps of the bar where it sounds. The buzzer makes
// one sound at a time, so a rhythm is clearer when each step has a single drum.
const unsigned int BEAT[8] = {
  0b1000000100100000,  // kick
  0b0000100000001000,  // snare
  0b0010001010000011,  // hi-hat
  0b0000000000000000,  // crash
  0b0000000000000000,  // tom 1
  0b0000000000000000,  // tom 2
  0b0000000000000000,  // tom 3
  0b0000000000000000,  // ride
};
// Every fourth bar is this one, which goes down the toms.
const unsigned int FILL[8] = {
  0b1000000100000000,  // kick
  0b0000100011000000,  // snare
  0b0010001000000000,  // hi-hat
  0b0000000000000000,  // crash
  0b0000000000110000,  // tom 1
  0b0000000000001100,  // tom 2
  0b0000000000000011,  // tom 3
  0b0000000000000000,  // ride
};
const int STEP = 140;  // how long a step lasts, in ms: less is faster

const int COLUMNS[4] = {2, 3, 4, 5};
const int ROWS[2] = {6, 7};
const int BUZZER = 10;
const int DIN = 11, CS = 12, CLK = 13;  // 8x8 matrix (MAX7219)
const int SWITCH = A0;

// A drum begins with a tone that falls (kick, toms, the knock of the snare) and goes on as noise (snare, cymbals): pulses of a
// different length each time. `fastest` is the shortest pulse as a frequency; `spread` is how much longer one can be, in half
// microseconds (a power of two, less one). The more spread, the rougher; the faster, the brighter.
struct Drum { int from, to, toneMs, fastest, spread, noiseMs; };
const Drum DRUMS[8] = {
  {170, 45, 200, 0, 0, 0},      {260, 170, 30, 4500, 1023, 190}, {0, 0, 0, 9500, 127, 70},  {0, 0, 0, 8000, 511, 900},
  {330, 190, 220, 0, 0, 0},     {240, 135, 260, 0, 0, 0},        {165, 85, 320, 0, 0, 0},   {0, 0, 0, 10000, 63, 550},
};
// The buzzer makes one sound at a time: when several drums fall on the same step, the first of this list is heard.
const byte ORDER[8] = {0, 1, 6, 5, 4, 3, 7, 2};

int sounding = -1;          // the drum that sounds, or -1
unsigned long hitAt;        // when it was hit
unsigned long stepAt;       // when the last step began
byte step_ = 0;             // 0 to 15
byte bar = 0;               // 0 to 3
byte held = 0;              // the pads that are down, a bit for each
bool playing = false;

void send(byte address, byte data) {
  digitalWrite(CS, LOW);
  shiftOut(DIN, CLK, MSBFIRST, address);
  shiftOut(DIN, CLK, MSBFIRST, data);
  digitalWrite(CS, HIGH);  // the matrix stores it here
}

bool written(byte drum, byte step) {
  return (bar == 3 ? FILL : BEAT)[drum] & (0x8000 >> step);
}

// A row for each drum. With the beat on, the half of the bar that is playing and the step it is at; otherwise, the drum that was hit.
void draw() {
  for (byte drum = 0; drum < 8; drum++) {
    byte line = 0;
    if (playing) {
      unsigned int steps = (bar == 3 ? FILL : BEAT)[drum];
      line = (step_ < 8 ? steps >> 8 : steps & 255) ^ (128 >> (step_ & 7));
    }
    if (drum == sounding) line = 255;
    send(drum + 1, line);
  }
}

void hit(int drum) {
  sounding = drum;
  hitAt = millis();
  draw();
}

// Timer 1 makes the pulses on D10, and this runs at the start of each one to choose the next. A narrow pulse is quieter than a
// wide one of the same pitch, which is how a drum fades on a pin that only knows on and off.
volatile unsigned int period_ = 2000;  // in half microseconds
volatile unsigned int spread_ = 0;
volatile byte volume_ = 0;             // 255: half of the period, the loudest
unsigned int next_;                    // the length of the next pulse
unsigned int noise_ = 1;               // a shift register that goes through its values without apparent order

ISR(TIMER1_OVF_vect) {
  noise_ = (noise_ >> 1) ^ (-(noise_ & 1) & 0xB400);
  // The timer takes a new length now, but a new width only when the next pulse starts: the width is set one pulse ahead.
  ICR1 = next_;
  next_ = period_ + (noise_ & spread_);
  OCR1B = ((unsigned long)next_ * volume_) >> 9;
}

void sound(unsigned int hertz, unsigned int spread, byte volume) {
  unsigned int period = 2000000UL / hertz;
  noInterrupts();
  period_ = period;
  spread_ = spread;
  volume_ = volume;
  interrupts();
  if (TCCR1B) return;
  TCNT1 = 0;
  ICR1 = next_ = period;
  OCR1B = ((unsigned long)period * volume) >> 9;
  TIMSK1 = _BV(TOIE1);
  TCCR1A = _BV(COM1B1) | _BV(WGM11);              // pulses on D10
  TCCR1B = _BV(WGM13) | _BV(WGM12) | _BV(CS11);  // as long as ICR1 says, 2 counts per microsecond
}

void silence() {
  TCCR1B = 0;
  TCCR1A = 0;
  TIMSK1 = 0;
  digitalWrite(BUZZER, LOW);
}

// From 255 to 0 along `length`: fast at first and slowly at the end, as the sound of anything that is struck.
int fall(long time, long length) {
  long left = 255 * (length - time) / length;
  return left * left / 255;
}

// Moves the sound of the drum along; it is called about once a millisecond.
void play() {
  if (sounding < 0) return;
  const Drum &drum = DRUMS[sounding];
  long time = millis() - hitAt;
  long length = drum.toneMs + drum.noiseMs;
  if (time >= length) {
    silence();
    sounding = -1;
    draw();
    return;
  }
  byte volume = max(fall(time, length), 4);
  if (time < drum.toneMs) sound(drum.to + (long)(drum.from - drum.to) * fall(time, drum.toneMs) / 255, 0, volume);
  else sound(drum.fastest, drum.spread, volume);
}

// The pads that are down, a bit for each.
byte scan() {
  byte found = 0;
  for (int c = 0; c < 4; c++) {
    pinMode(COLUMNS[c], OUTPUT);
    digitalWrite(COLUMNS[c], LOW);
    delayMicroseconds(10);
    for (int r = 0; r < 2; r++)
      if (digitalRead(ROWS[r]) == LOW) found |= 1 << (r * 4 + c);
    pinMode(COLUMNS[c], INPUT);
  }
  return found;
}

void setup() {
  for (int pin : ROWS) pinMode(pin, INPUT_PULLUP);
  pinMode(BUZZER, OUTPUT);
  silence();
  for (int pin = DIN; pin <= CLK; pin++) pinMode(pin, OUTPUT);
  digitalWrite(CS, HIGH);
  send(12, 1);  // leave shutdown mode
  send(11, 7);  // use the 8 rows
  send(9, 0);   // no digit decoding
  draw();
}

void loop() {
  bool on = digitalRead(SWITCH);
  if (on != playing) {
    playing = on;
    step_ = 15;  // the next step is the first one
    bar = 3;
    stepAt = millis() - STEP;
    draw();
  }
  byte down = scan();
  int struck = -1;
  for (int drum = 0; drum < 8; drum++)
    if (down & ~held & (1 << drum)) struck = drum;
  held = down;
  if (playing && millis() - stepAt >= STEP) {
    stepAt += STEP;
    step_ = (step_ + 1) & 15;
    if (step_ == 0) bar = (bar + 1) & 3;
    draw();
    // A pad that was just hit is heard over the rhythm.
    for (byte drum : ORDER)
      if (struck < 0 && written(drum, step_)) struck = drum;
  }
  if (struck >= 0) hit(struck);
  play();
  delay(1);
}
