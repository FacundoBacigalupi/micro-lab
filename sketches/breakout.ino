// A small Breakout game: a ball, a paddle and five rows of bricks on a 128x64 SSD1306 OLED (address 0x3C), with a game
// pad, a buzzer, three lights for the lives and a hex digit for the level. It shows how much a 2 KB board can do:
// the picture lives in a 1 KB buffer and only the bytes that changed are sent, so the I2C bus (100 kHz) keeps up.
#include <Wire.h>

const byte ADDRESS = 0x3C;
// The game pad is a keypad: its keys join a row and a column. A column is pulled low and the rows are read, low while pressed.
const int PAD_COLUMNS[4] = {2, 3, 4, 13};
const int PAD_ROWS[2] = {A0, A1};
const byte LEFT = 1 << 1, RIGHT = 1 << 2, START = 1 << 4, B = 1 << 5, A = 1 << 6;
const int BUZZER = 8;
const int LEVEL_PINS[] = {9, 10, 11, 12};            // the level, in binary, on a hex display
const int LIFE_PINS[] = {5, 6, 7};                   // one light for each life left

const int ROWS = 5, COLUMNS = 16;                    // bricks: 8 dots wide and 5 high, drawn 7 by 3
const int TOP = 8;                                   // first row of bricks
const int PADDLE_Y = 60, PADDLE_W = 20;

byte buffer[128 * 8];                                // 8 pages of 128 columns; bit 0 is the top dot of a page
byte dirtyFrom[8], dirtyTo[8];                       // the columns of each page that changed since the last send
uint16_t bricks[ROWS];                               // bit c of bricks[r] is 1 while that brick is there

int paddle, ballX, ballY, dx, dy, level, lives;
bool flying;

void plot(int x, int y, bool on) {
  if (x < 0 || x > 127 || y < 0 || y > 63) return;
  int page = y >> 3;
  byte mask = 1 << (y & 7);
  if (on) buffer[page * 128 + x] |= mask;
  else buffer[page * 128 + x] &= ~mask;
  if (x < dirtyFrom[page]) dirtyFrom[page] = x;
  if (x > dirtyTo[page]) dirtyTo[page] = x;
}

void rect(int x, int y, int w, int h, bool on) {
  for (int i = 0; i < w; i++)
    for (int j = 0; j < h; j++) plot(x + i, y + j, on);
}

// Sends the columns that changed, 16 bytes at a time (the Wire buffer holds 32).
void flush() {
  for (byte page = 0; page < 8; page++) {
    for (int x = dirtyFrom[page]; x <= dirtyTo[page]; x += 16) {
      int count = min(16, dirtyTo[page] - x + 1);
      Wire.beginTransmission(ADDRESS);
      Wire.write(0x00);                       // commands follow: page, then the column in two halves
      Wire.write(0xB0 | page);
      Wire.write(x & 0x0F);
      Wire.write(0x10 | (x >> 4));
      Wire.endTransmission();
      Wire.beginTransmission(ADDRESS);
      Wire.write(0x40);                       // picture data follows
      for (int i = 0; i < count; i++) Wire.write(buffer[page * 128 + x + i]);
      Wire.endTransmission();
    }
    dirtyFrom[page] = 255;
    dirtyTo[page] = 0;
  }
}

void command(byte value) {
  Wire.beginTransmission(ADDRESS);
  Wire.write(0x00);
  Wire.write(value);
  Wire.endTransmission();
}

void showStatus() {
  for (int i = 0; i < 4; i++) digitalWrite(LEVEL_PINS[i], (level >> i) & 1);
  for (int i = 0; i < 3; i++) digitalWrite(LIFE_PINS[i], i < lives);
}

void drawBrick(int row, int column, bool on) {
  rect(column * 8, TOP + row * 5, 7, 3, on);
}

void newLevel() {
  for (int r = 0; r < ROWS; r++) {
    bricks[r] = 0xFFFF;
    for (int c = 0; c < COLUMNS; c++) drawBrick(r, c, true);
  }
}

// The ball is erased by turning its four dots off, which also takes dots from a brick it was touching: put them back.
void restoreBricks(int x, int y) {
  for (int i = 0; i < 2; i++)
    for (int j = 0; j < 2; j++) {
      int cy = y + j - TOP, cx = x + i;
      if (cy >= 0 && cy < ROWS * 5 && cy % 5 < 3 && cx % 8 < 7 && (bricks[cy / 5] & (1 << (cx / 8)))) plot(cx, y + j, true);
    }
}

void putBallOnPaddle() {
  flying = false;
  ballX = paddle + PADDLE_W / 2 - 1;
  ballY = PADDLE_Y - 3;
  dx = 1;
  dy = -1;
}

void setup() {
  Wire.begin();
  for (int i = 0; i < 4; i++) pinMode(LEVEL_PINS[i], OUTPUT);
  for (int i = 0; i < 3; i++) pinMode(LIFE_PINS[i], OUTPUT);
  for (int pin : PAD_ROWS) pinMode(pin, INPUT_PULLUP);
  pinMode(BUZZER, OUTPUT);
  command(0xAE);                              // display off
  command(0x20); command(0x02);               // page addressing
  command(0xA1);                              // flip columns, as the usual libraries do
  command(0xC8);                              // flip rows
  command(0x8D); command(0x14);               // charge pump on
  command(0xAF);                              // display on
  for (byte page = 0; page < 8; page++) { dirtyFrom[page] = 0; dirtyTo[page] = 127; }
  flush();                                    // clears the screen
  level = 1;
  lives = 3;
  paddle = 54;
  newLevel();
  rect(paddle, PADDLE_Y, PADDLE_W, 2, true);
  putBallOnPaddle();
  rect(ballX, ballY, 2, 2, true);
  showStatus();
  flush();
}

// The keys of the game pad that are down, a bit for each.
byte readPad() {
  byte down = 0;
  for (int c = 0; c < 4; c++) {
    pinMode(PAD_COLUMNS[c], OUTPUT);
    digitalWrite(PAD_COLUMNS[c], LOW);
    delayMicroseconds(10);
    for (int r = 0; r < 2; r++)
      if (digitalRead(PAD_ROWS[r]) == LOW) down |= 1 << (r * 4 + c);
    pinMode(PAD_COLUMNS[c], INPUT);
  }
  return down;
}

// Waits until a key goes down, and until it is let go.
void waitFor(byte key) {
  while (!(readPad() & key)) delay(10);
  while (readPad() & key) delay(10);
}

void loseLife() {
  tone(BUZZER, 196, 300);
  lives--;
  showStatus();
  rect(ballX, ballY, 2, 2, false);
  if (lives == 0) {
    // Game over: the bricks stay as they are and a new game starts with A.
    delay(400);
    waitFor(A);
    for (int r = 0; r < ROWS; r++)
      for (int c = 0; c < COLUMNS; c++) drawBrick(r, c, false);
    level = 1;
    lives = 3;
    newLevel();
    showStatus();
  }
  putBallOnPaddle();
  rect(ballX, ballY, 2, 2, true);
  flush();
  delay(300);
}

void loop() {
  byte pad = readPad();
  if (pad & START) {
    // Paused until Start is pressed again.
    noTone(BUZZER);
    while (readPad() & START) delay(10);
    waitFor(START);
  }
  // The paddle moves 3 dots a tick while an arrow is held, and 5 with B held too.
  int fast = pad & B ? 5 : 3;
  int move = (pad & RIGHT ? fast : 0) - (pad & LEFT ? fast : 0);
  if (move) {
    rect(paddle, PADDLE_Y, PADDLE_W, 2, false);
    paddle = constrain(paddle + move, 0, 128 - PADDLE_W);
    rect(paddle, PADDLE_Y, PADDLE_W, 2, true);
  }
  rect(ballX, ballY, 2, 2, false);
  restoreBricks(ballX, ballY);
  if (!flying) {
    // The ball rides the paddle until A is pressed.
    ballX = paddle + PADDLE_W / 2 - 1;
    if (pad & A) { flying = true; tone(BUZZER, 660, 40); }
  } else {
    ballX += dx;
    ballY += dy;
    if (ballX <= 0) { ballX = 0; dx = 1; tone(BUZZER, 262, 15); }
    if (ballX >= 126) { ballX = 126; dx = -1; tone(BUZZER, 262, 15); }
    if (ballY <= 0) { ballY = 0; dy = 1; tone(BUZZER, 262, 15); }
    // The paddle sends the ball left or right depending on where it lands.
    if (dy > 0 && ballY + 2 >= PADDLE_Y && ballY < PADDLE_Y + 2 && ballX + 1 >= paddle && ballX <= paddle + PADDLE_W) {
      dy = -1;
      ballY = PADDLE_Y - 2;
      int where = ballX + 1 - paddle;
      if (where < PADDLE_W / 3) dx = -1;
      else if (where > 2 * PADDLE_W / 3) dx = 1;
      tone(BUZZER, 440, 25);
    }
    // A brick under the middle of the ball breaks and the ball turns around.
    int cy = ballY + 1 - TOP, cx = ballX + 1;
    if (cy >= 0 && cy < ROWS * 5 && cy % 5 < 3) {
      int row = cy / 5, column = cx / 8;
      if (column < COLUMNS && (bricks[row] & (1 << column))) {
        bricks[row] &= ~(1 << column);
        drawBrick(row, column, false);
        dy = -dy;
        tone(BUZZER, 880, 20);
        if (!(bricks[0] | bricks[1] | bricks[2] | bricks[3] | bricks[4])) {
          level = level % 15 + 1;
          showStatus();
          newLevel();
          putBallOnPaddle();
        }
      }
    }
    if (ballY >= 63) {
      loseLife();
      return;
    }
  }
  rect(ballX, ballY, 2, 2, true);
  flush();
  delay(max(2, 14 - 2 * level));
}
