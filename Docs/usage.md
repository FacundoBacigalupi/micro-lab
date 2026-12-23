# Usage

The interface is in Spanish or English, following the browser, and dark or light. Both are in the ⚙ menu at the top right, which only holds how the program looks. What it does is in the menu bar (File, Edit, View, Simulation, Help), and the buttons without text show what they do when the pointer rests on them.

## Panels

Click a title on the left panel to fold or unfold its list; it is remembered. The panel has «Favourites» and «Recent» (when they have something), «My circuits», «Parts» and «Examples», each split into smaller lists. Buttons on a row (open, delete, rename) show up when the pointer is over it, and everything is also in the right-click menu: add to the board, open in a tab, favourite, rename, move to a folder, delete. «+» next to «My circuits» makes a folder, and you type its name right there; drag a circuit onto a folder to file it, or onto the heading to take it out.

The serial monitor can be minimized (–) beside the board or closed (✕) when the code has a tab; the «Serial monitor» button in the code bar brings it back.

Drag the thin bars between the side panel, the board and the code (and above the analyzer and the serial monitor) to resize them; pressing a bar twice goes back to the default size. Sizes are remembered.

## Extensions

An extension is a pack of parts and examples: «Common logic gates», «Arduino Uno», «Peripherals», «Displays», «Wave analyzer»… Open «View → Extensions» (Ctrl+Shift+X, or the button next to the filter box), search them and turn them on or off. Only the ones that are on show up in the side panel, the right-click menu, the search and the key shortcuts. Parts already on a board keep working when their extension is off, and «Inputs and outputs» is always on. The choice is remembered. «Add from a file…» installs an extension someone shared, and «File → Export my circuits as an extension…» makes one from yours: see [Making your own extensions](extensions.md). «ATtiny85» adds that chip (see below). «Raspberry Pi Pico» adds that chip (see below). The box above the lists filters the panel as you type.

## Challenges

**View → Challenges** lists exercises. Some ask you to build a piece (NOT, AND, OR, NOR, XOR, a half adder, a full adder) using only NAND gates; others ask for a circuit that matches a truth table (a multiplexer, majority, parity, a comparator, a decoder). The first group is a tutorial in five steps, each one built from the last (a wire, a half adder, a full adder, a 2-bit adder and a 4-bit calculator); finishing a step starts the next. Pick any one with *Start* and a bar at the bottom shows the goal and the order of the pins: switches are the inputs and LEDs the outputs, both read from top to bottom. Build it in the current tab (chips from your library count, and their gates are checked too) and press *Check my circuit*. It tries every combination of inputs and, if one is wrong, tells you which. Some also cap the number of gates (counting those inside chips), and say so when a circuit works but is too big. One group gives you a circuit that is broken (a half adder, a full adder, a multiplexer, and a D latch and a D flip-flop that fail to remember): *Start* opens it in a new tab, and you find what is wrong and fix it before pressing *Check*. The last group holds circuits that remember (latches, flip-flops and two counters; a counter has an RST input, and the challenge gives a clock pulse while RST is on, so a reset that waits for the clock is fine): they are tried by changing one input at a time, in order, and some outputs only have to be right at certain steps. The ones you solve are remembered in this browser.

## Tabs

«File → New circuit» and «+» open a tab, so what you had stays where it was. «open» on an example or a chip shows it in the preview tab (title in italics), a single one that the next «open» replaces and that closes when you leave it, so your own tabs are never overwritten; changing the circuit or double clicking the tab keeps it. Close a tab with its ✕ or a middle click, drag it to put it somewhere else, and right click it for «Close others», «Keep open» and «Duplicate». Only the visible tab runs. The code of an Arduino can live in a tab of its own (⧉ in the code panel, or «Edit code in a tab» in the part's menu); ⇥ puts it back beside the board. The code is coloured as you type (comments, strings, numbers, keywords and the Arduino functions and constants).

## Building a circuit

Drag parts from the left panel (or click them) and pull a wire from one pin to another. A wire goes from an output to an input, and an input takes a single wire: a new one replaces it. Unconnected inputs read 0.
 Hovering a wire lights it up together with the other wires that leave the same output, so you can see where it goes without selecting it.
| Action | How |
|---|---|
| Turn a switch on or off | Click |
| Press a button | Hold the click |
| Select | Click, Shift+click or drag a box; Ctrl+A for all, Esc for none |
| Delete | Middle click, or Delete / Backspace |
| Duplicate | Ctrl+D |
| Undo | Ctrl+Z (changes to parts and wires, not switch positions) |
| Rename a switch, button, light or clock | Select it and edit «Name», or right click «Rename» |
| Menu | Right click on the board, a part or a wire (right drag moves the view) |
| Search | Ctrl+K, a button in the toolbar, or double click on the empty board: parts, circuits, examples and actions |
| Add a part with the keyboard | A, O, N, X (AND, OR, NOT, XOR), S, L, C, B (switch, light, clock, button) at the pointer; R repeats the last one |
| Side panel with the keyboard | Down from the filter box enters the panel; Up/Down, Home and End move between headings and entries; Right opens a list, Left closes it (or goes up to its heading); Enter adds the part |
| Add and connect | Drop a wire on empty board and type the part to connect it to |
| Insert a gate | Right click a wire |
| Copy, cut, paste | Ctrl+C, Ctrl+X, Ctrl+V |
| Redo | Ctrl+Y or Ctrl+Shift+Z |
| Align | Select several parts and right click one of them |
| Connect as a bus | Select two parts and right click one: output 0 of the left part goes to input 0 of the other, output 1 to input 1, and so on until one runs out (a board gives its digital pins in order, without the serial, analog and late ones, so D2 to D13 on the Uno; an input that already had a wire takes the new one) |
| Notes | The «Notes» list, right under «Inputs and outputs» and always on like them (it cannot be turned off); double click a note to edit its text |
| All the shortcuts | ? |
| Move the view | Right drag, Space+drag, or middle drag on the background; on a touch screen, one finger on the background |
| Zoom | Mouse wheel, or pinch with two fingers; «View → Fit» fits the circuit |
| Context menu | Right click, or hold a finger still on a part, a wire or the background |
| Select several | Shift+click or drag a box; on a touch screen, «Select several» in the hold menu, then tap each part (Esc or the same entry ends it). A tap on the bare board drops the selection |

The simulation can be paused, stepped (the ⏭ button, to the next clock edge) and run at ×0.25, ×0.5, ×1, ×2, ×5 or ×10 of real time; the same are in the «Simulation» menu. The speed changes how fast time passes for everything (the boards too, which always run at their real frequency in simulated time); at ×10 a busy board may not keep up with the page. Each «Clock» part has its own frequency in Hz (select it and change «Frequency (Hz)»; new clocks start at 1 Hz, and one without a value follows 1 Hz), so two clocks in a circuit can run at different rates.

## Arduino

Place an «Arduino Uno»: pins D2 to D13 are inputs or outputs as the program says with `pinMode`, pull-ups included. Select it to choose its program: one of the built-in ones, or a `.hex` compiled elsewhere with «Load .hex». «Edit code» opens the sketch: «Compile and load» (Ctrl+Enter) compiles it and restarts the board with it, and the serial monitor shows what it prints; what you type below it reaches `Serial.read()`, followed by a newline. Compiling needs `arduino-cli` on your machine and only works with `npm run dev`. A0 to A5 read with `analogRead`, which gives 0 to 1023 from a «Potentiometer» (turn it with the slider when selected, or the wheel over it) and 0 or 1023 from a digital wire. They also work as digital pins: after `pinMode(A0, OUTPUT)` a wire can start at them, and `digitalRead` sees what is wired in. D0 and D1 (the serial port) are wired too, at the bottom of the right side: with no `Serial.begin` they are ordinary pins; once the program turns the transmitter on, D1 carries the serial frame (start bit, eight bits low one first, stop bit, at the baud rate set), which a probe on the analyzer shows, while what a wire puts on D0 is not fed to `Serial.read()` (that comes only from the serial monitor). A pin set as output wins over whatever is wired into it, and between two boards a wire only carries from the pin where you started dragging.

## ATtiny85

Turn on the «ATtiny85» extension and place the chip from «Parts». It has pins PB0 to PB4 (drawn as in the package: PB3 and PB4 on the left, PB0 to PB2 on the right), runs at 8 MHz and has timer 0, so `delay()`, `millis()` and `analogWrite()` on PB0 and PB1 work. A1, A2 and A3 are the same pins as PB2, PB4 and PB3 (as in the Arduino core: `analogRead(1)` reads PB2) and give 0 to 1023 from a «Potentiometer». It has no serial port. I²C works through the USI, as the TinyWireM library uses it: two-wire mode with the clock strobed by software (`USICR` with `USIWM1`, `USICS1`, `USICLK` and `USITC`, the counter in `USISR` and the data in `USIDR`), SDA on PB0 and SCL on PB2. The screens and sensors wired to those two pins answer to it, and SDA and SCL can be watched on the analyzer bit by bit. The USI also works as the slave: with the external clock (`USICS1` set and `USICLK` clear) it shifts on the edges of the pin, and in two-wire mode it raises `USISIF` at a start and `USIPF` at a stop, holds SCL low after a start until `USISIF` is cleared and, with `USIWM0` too, after each counter overflow until `USIOIF` is cleared (clock stretching), as in the application note AVR312; `USIDC` and the other clock sources work too (the compare match of timer 0, with `USICS0`). When two chips are wired SDA to SDA and SCL to SCL, each pulls the line down only from its own side and reads it as both pull it, so wire each line both ways; the simulator runs the chips one millisecond at a time, so they see each other's lines at that pace and the examples of two chips wait two milliseconds per edge. SPI works through the USI in three-wire mode (`USIWM0`) as a master: DI (MISO) on PB0, DO (MOSI) on PB1 and USCK on PB2, with the clock strobed by software (`USICS1`, `USICLK` and `USITC`, sixteen edges for a byte, shifting on the rising one, or on the falling one with `USICS0`); the «SPI EEPROM memory» wired to those pins, with CS on any other pin, answers to it. The USI interrupts work (`USI_START_vect` on a start condition and `USI_OVF_vect` when the counter overflows, enabled by `USISIE` and `USIOIE` in `USICR`; both flags stay set until the sketch writes a one to them). The memory checks the SPI mode the sketch is in (the idle level of USCK and the edge that samples: it works in modes 0 and 3), and shows the first bit of its answer on DI before the first edge. The examples «ATtiny85: SPI between two chips» and «ATtiny85: I²C between two chips» wire two ATtiny85 together: the slave runs the USI interrupts (the overflow one for SPI; the start and overflow ones for I²C, with the master waiting while SCL is held low). Timer 1 is emulated only as PWM on PB4 (OC1B) and PB1 (OC1A), for sketches that set its registers: `TCCR1` for the prescaler, `OCR1C` for the top of the count, `OCR1B` and `OCR1A` for the compare values, `GTCCR` with `PWM1B` and `COM1B1` for PB4 and `TCCR1` with `PWM1A` and `COM1A1` for PB1 (or both `COM1` bits for the inverted mode); its interrupts work (`TIMER1_COMPA_vect`, `TIMER1_COMPB_vect` and `TIMER1_OVF_vect`, enabled in `TIMSK`), with the count going from 0 to `OCR1C` when `CTC1` or a PWM (`PWM1A`, `PWM1B`) is on and to 255 otherwise (the Arduino core starts with `PWM1B` on); a sketch can also poll the flags in `TIFR` (`OCF1A`, `OCF1B`, `TOV1`) and clear them by writing a one, as on the chip. The Arduino core for the chip does not use timer 1 for `analogWrite()`, so on PB4 it only writes high or low. Select it to pick a built-in program («Blink» or «Two lights taking turns») or load a `.hex`; in the code panel the editor starts with a sketch for it, and the «code with millis» example shows one that was compiled.

Compiling code for it needs another core for `arduino-cli`. When it is missing the page says so, and `npm run core -- attiny85` (or the question the page asks when you compile) installs it **after showing what it will download and from where and asking you**.

## Raspberry Pi Pico

Turn on the «Raspberry Pi Pico» extension and place the chip. It shows GP0 to GP22, GP25 (the light on the board, as GP25 (LED)) and the analog inputs GP26 to GP28, and it runs at 125 MHz. Compile code for it in the page, as with the Uno, or load a `.bin` flash image (the «open folder» button accepts `.hex` and `.bin`). The monitor shows what the program writes to `Serial` (the USB port, which the page answers as a computer would: lines printed before it finishes connecting are lost, as on a real board) and to `Serial1` (UART0, on GP0 and GP1), and what you type goes to both.

Compiling needs the core of the Pico for `arduino-cli`, which is a large download: `npm run core -- pico` shows what it fetches and asks first, and so does the page: pressing «Compile» with the core missing asks, saying what it is, the address and the folder, before installing it. A `delay()` puts the chip to sleep and the emulator skips over it, so such programs run at full speed; a loop that never sleeps is slower than real time (an empty `loop()` or a wait made of simple instructions takes about two seconds for each simulated one; one that reads or writes memory in the loop takes about six). `analogWrite()` works (the pin is switched by the PWM block of the chip, 1 kHz by default). I²C and SPI work through the OLED screen and the EEPROM.

## LED matrix

An 8×8 matrix with a MAX7219: wire DIN, CS and CLK to any three pins and send it bytes with `shiftOut`, as in the «Arduino: matrix» example. Registers 1 to 8 are the rows and 12 turns it off and on; brightness is ignored.

## Buzzer

The «Buzzer» (under the Arduino extension) sounds at the pitch of the pulses that reach its pin, which is what `tone()` makes: the part shows the frequency while it sounds and the page plays it, so a melody can be heard. Browsers only allow sound after you have clicked or pressed a key once in the page; pausing silences it, and **View → Buzzer sound** turns it off. It reads only pulses between 20 Hz and 20 kHz, so a slow blink on its pin makes no sound. The «Arduino: melody» example plays a scale.

## OLED screen and I²C

The «OLED screen 128×64» (under Peripherals) is an SSD1306 on I²C, address 0x3C, with two pins, SDA and SCL. Wire them to the bus of a chip: A4 (SDA) and A5 (SCL) on the Arduino Uno, or GP4 and GP5 (`Wire`) or GP6 and GP7 (`Wire1`) on the Pico. The wires are drawn as signals, at the speed of the bus (100 kHz): start, the eight bits of each byte, the acknowledge and stop, so a probe on SDA or SCL shows them on the analyzer (the OLED examples have one on each). When the program talks on the bus, the bytes go to the screen that is wired there, so several screens on different buses work, and a screen wired anywhere else shows nothing. It understands what the usual libraries send (display on and off, addressing modes, page and column, inverse, flips) and the picture written into its memory; it only listens, so reading from it finds nobody. The «Temperature sensor LM75» (under Peripherals) is on the same bus, address 0x48, with pins SDA, SCL and T. It is the first device that answers: the program writes the register it wants (0) and asks for two bytes, the whole degrees and, in the top bit of the second, the half degree. It also has the configuration register (1) and the limits Thyst (2) and Tos (3), which a program can write and read back (nothing acts on them, since the alarm pin is not drawn). Wire a knob to T: 0 to 1023 means 0 to 50 °C. The «temperature sensor» example prints it on the serial monitor. It works on the Uno and on the Pico (GP4 and GP5), each with an example. The «DS1307 clock» (under Peripherals) is on the same bus, address 0x68, with pins SDA and SCL. It counts seconds, minutes and hours by itself, in simulated time, and keeps them in registers 0 to 2 in BCD (two decimal digits of four bits each). Registers 3 to 6 hold the day of the week, the date, the month and the year (two digits), and they change at midnight, with the length of each month and leap years every fourth year. A program sets the time by writing from register 0 (or the date from register 3) and reads it by naming the register and asking for bytes; the part shows the time it holds. The «real-time clock» example sets 23:59:50 and prints the time every second, going past midnight. The Pico has its own example, which also sets the date and goes from 28 to 29 February. Every dot can be lit on its own: the screen keeps one bit per dot, and the example «single dots on the OLED» keeps a buffer, lights one dot at a time and moves a bouncing one. The «OLED screen» examples draw text with `Wire` alone, so no library is needed to compile them.

The scroll commands that run by themselves also work (right or left over some pages, or up and sideways at once with a vertical area, at the interval the command asks for, counted in the chip's frames of about 104 per second), and so does the display offset (command 0xD3), which moves the picture down and wraps it around. The scroll runs in simulated time and stops with the command that deactivates it.

Select an OLED screen and choose «Screen» in the bar: 128×64 (the default), 128×32, 64×48 (the 0.66" module: 6 pages, and it shows the middle 64 of the 128 columns of memory, so libraries for it write from column 32), or 128×64 SH1106, the cousin chip: it keeps 132 columns of memory and shows 128 from the third one, so a sketch for the SSD1306 looks shifted by two dots (as on a real module), it only has the page addressing mode and it has no scrolling commands. The smaller one keeps half the memory (four pages): what a program writes to the pages it does not have is ignored, and the offset and start line wrap at 32 rows. Changing the size starts the screen again, blank.

## SPI EEPROM

The «SPI EEPROM memory 25LC256» (with the Arduino Uno parts) is a 32 kB memory on SPI with three inputs, CS, SCK and SI, and an output, SO. Wire SCK to D13 and SI to D11 (the hardware SPI of the Uno, used by `SPI.h`), CS to any pin the sketch drives low to talk to it, and SO back to D12. The wires carry the real signals: while a byte is sent, SCK pulses eight times, SI shows its bits and SO the bits the memory answers, all at the speed the sketch asked for, so a wave analyzer probe on any of them shows the transfer. The bytes themselves are delivered to the memory whose CS is low, so SO and the wires from the memory are only for looking at (the chip reads MISO inside), and several memories with their own CS pins share the bus. It understands READ, WRITE (inside a 64-byte page, which wraps), WREN, WRDI and the status register; a write is instant, so it is never busy. The part shows its first 8 bytes (`FF` is empty, in grey). Everything is lost when the circuit is built again. On the Pico use the pins `SPI` has by default, SCK on GP18 and SI on GP19 (or GP14 and GP15 for `SPI1`), with CS on any pin. The ATtiny85 has no SPI module: it reaches the memory through the USI in three-wire mode, with SCK on PB2, SI on PB1 and SO back to PB0 (see the «ATtiny85: SPI with the USI» example).

## Screen, servo and brightness

The 16×2 screen is an HD44780 wired with four data lines, for the `LiquidCrystal` library (no custom characters or scrolling). The servo follows the pulses of the `Servo` library. Lights on the board show `analogWrite` as brightness. To compile sketches that use those libraries: `arduino-cli lib install Servo LiquidCrystal`.

## Signal propagation

By default a change reaches everything at once. In «Simulation → Signal propagation» you can give each gate a delay (5 to 300 ms of simulated time, in slow motion: real gates take nanoseconds). «Delay by kind of gate» makes each kind take its own time: an inverter is the fastest (0.5 times the delay), NAND and NOR 0.7, AND and OR 1 and XOR and XNOR the slowest (1.6). Changes then travel gate by gate, a pulse shorter than the delay does not get through, and a clock faster than the circuit can follow gives wrong results, as in hardware. Watch it on the wave analyzer. No two gates are exactly alike: «Variation between gates» (10 % by default) makes each one a little faster or slower than the nominal delay, always the same way for the same circuit, which is what breaks the symmetry of a latch. Select one or more gates to give them a delay of their own in the «Delay (ms)» box (empty uses the general one; a gate with its own delay works even when the general one is instant). The circuit starts already settled, and the choices are remembered.

**Delay in wires.** «Simulation → Delay in wires» (1 to 100 ms for every 100 px of wire, off by default) makes a signal take longer on a longer wire. It is a delay of its own, apart from «Signal propagation»: it works with instant gates too, and the gates keep their own time. Each wire into a gate waits a time that grows with the distance between the two parts, so moving a part closer speeds the circuit up. Wires inside chips count, and the lengths along a chain through chips add up. Wires that end at a gate, a light, a probe, a display, a screen or a board (its digital pins, except the I²C lines, which the board reads while it drives them) are delayed. Analog pins are not (an analog level is not a signal that travels), and neither are the I²C lines, which the board drives and reads itself. The warning about a clock that is too fast counts them too. Wires are not drawn with a pulse travelling along them: the wire shows the level at its source.

**Pulses along the wires.** «Simulation → Pulses travelling along wires» (off by default) draws a bright stretch that runs from the start of a wire to its end whenever the wire changes level: for the time the signal takes when there is a delay in wires, and for 300 ms otherwise. It is measured in simulated time, so it follows the speed of the simulation and stops when paused. The board is redrawn about 20 times a second while pulses are on their way, so leave it off in big circuits.

**Buses.** «Connect as a bus» (with two parts selected) joins them pin to pin and names the group «Bus». The wires of a bus are drawn as one thick line with its name and how many wires it carries, along the middle wire with a trunk at each end that joins the pins of every wire; the individual wires stay faint beside it. Click it to select the whole bus (Delete removes all of it). Right click it to «Name the bus…» or «Separate the wires of the bus»; to make a bus of wires you drew by hand, select them (they must go from one part to one other part) and right click one: «Group as a bus…». The name is saved with the wires.

**Computer with jumps.** In «A computer» (View → Extensions → Logic), «Computer with jumps» is the minimal computer with a program counter that can load an address. Each word of its 4-word memory is 6 bits in 6 switches: two of operation (00 load, 01 add, 10 jump, 11 jump if the accumulator is not zero) and four of number. Change the switches while it runs to write your own program; the one it comes with counts down from 5 and starts over. It is a big circuit: it is annotated and routed when you open it, which takes a couple of seconds.

**Computer with memory.** Next to it, «Computer with memory» has a program of 8 words in 56 switches (change them while it runs), a RAM of four 4-bit words (each a register, shown as a digit) and an accumulator. A word is 7 bits: three of operation (load, add, store to RAM, add from RAM, jump, jump if not zero) and four of number. The program it comes with keeps 3 and 7 in the RAM, adds them and starts over.

**Split editor.** «View → Split the editor in two» puts a second pane beside the board with another tab in it, running live (pick which tab in the bar at the bottom of the pane). In it you can toggle switches, press buttons, move the view and zoom; pressing any other part, pin or wire there, Shift+press (a box selection), a right click (the menus) or «Edit this one» makes that tab the one being edited and the other takes its place, so nothing moves on screen, and the press goes on as an edit (a drag moves the part). So both circuits can be edited by just pressing in the one you want. Whether it is split is kept between visits. The analyzer and the code panel belong to the main pane.

## More parts

The «Inputs and outputs» list also has «High (1)» and «Low (0)» constants and a seven-segment display with pins a to g (top, top right, bottom right, bottom, bottom left, top left, middle).

## Wave analyzer

Place «Probe» parts and connect them: the analyzer appears below the board with one channel per probe, ordered from top to bottom and named after it. The span can be 4, 10 or 30 seconds, and «Clear» empties it. Click the waves to put the cursors A and B (they stick to a nearby edge); the readout above the chart gives the time between them and its frequency. Pausing stops simulated time, so nothing new is drawn until «Run» or «Step».

## Speed limit with gate delay

With «Signal propagation» set to something other than instant, every gate answers after its delay (and a little more or less with variation), so a change takes time to cross a circuit. A circuit can only be clocked as fast as its longest path: if the next clock edge arrives before the signals have settled, the registers store half-changed values and a number like the one on the «Minimal computer» comes out wrong, as it would on a real chip. For example the computer needs a half-period of about 100 ms with 5 ms gates, so it stays right at 1 to 4 Hz and breaks at 8 Hz. Lower the clock frequency (or the delay) and it recovers. When a circuit has a clock and the slowest path through its gates is longer than half a period, the status bar says so, with both times. The path is an estimate: gates that feed each other (a latch, so a flip-flop or a register) count as memory, so it is measured from register to register and a chain of registers is not added up. It does not look at which clock reaches which register, so it can still warn at a speed where the numbers come out right.

## Notes in the examples

Every example opens with notes above the circuit that say what it does and how to try it. They follow the interface language. Select one and use the name box to edit it; once you change it, it becomes plain text in your copy.

### Frames and notes that point

Besides plain notes, there are two ways to say what is what on the board:

- **A note that points.** Right click a note and choose «Point at…», then click a part, or one of its pins, and an arrow joins them. «Remove the arrow» takes it away. The arrow follows the part when you move it. A note that points is shown in several short lines.
- **A frame.** Select some parts, right click and choose «Frame the selection»: a dashed frame with a title goes around them (change the title with the name box). Move it by its title or its border and resize it by the square that appears at its bottom right corner when it is selected. It sits behind the parts, so it never gets in the way of clicking them. The «Frame» part in the palette adds an empty one.

The examples use both: every part and pin that matters has a note that says what it is and what it does, and the frames group the inputs, the gates and the outputs. They are written for someone who knows nothing about the subject.

## A minimal computer

The «Minimal computer» example (under *A computer*, with the gates extension) is a small machine made only of the parts of this page. A three-bit counter points at one of eight words of the «Program memory»; each word has an operation bit and four bits of data, and says either «load this number into the accumulator» or «add this number to it». The accumulator is a 4-bit register and the hex display shows it, so it counts 1, 4, 7, 10, 13, 0, 3, 6 and starts again; the three LEDs PC0 to PC2 show the counter (which word is being run). The display does not read the accumulator directly: a register copies it when the clock falls, as a real design would, so the number changes once per cycle (with gate delay a half-changed value can still show for the time of one gate, because the bits of the register do not switch at exactly the same moment). The «4-bit counter» does the same for its display, while its LEDs show the bits as they change. The counter moves when the clock falls and the accumulator takes its value when it rises, so the word is steady when it is used. To write another program, open the memory chip and change which lines feed each output: the words are the ones listed in `rom()` in `src/engine/examples.ts`.

## Chips

«Save» adds the board to «My circuits». Its switches and buttons become the inputs and its lights the outputs, ordered from top to bottom and named after them.

- «open» loads a chip on the board to see or edit it. Saving it again changes every circuit that uses it. Pins that already existed keep their position in the chip, and new ones are added last, so the wires of the circuits that use it stay connected.
- Saving an example makes your own copy.
- A chip cannot be placed inside itself, and cannot be deleted while another one uses it.
- Double click a chip on the board to see its insides live (read only, including the code and serial monitor of an Arduino in it). The names at the top go back.

## Saving

The board is kept automatically and your library is stored in the browser, so clearing the site's data erases both. «Export» downloads the library as a JSON file (not the unsaved board) and «Import» adds it, replacing chips with the same id.
