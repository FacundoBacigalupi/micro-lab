# Limitations

Micro Lab is finished: nothing here is planned. These are the things it does not do, or that could not be checked.

## No comparison with hardware

No part of the simulator was compared with a real chip, module or board. Everything comes from datasheets, application notes, the emulation libraries and the project's own tests. «What is verified and what is an approximation», at the end of [usage](usage.md), says which points were checked against which document and which are approximations.

Where the documents say nothing, or say it only in a figure, the simulator picks a behaviour that may differ from the real chip:

- **ATtiny85 timer 1:** the compare output in normal mode toggles, clears or sets the pin although the datasheet says OC1A is not connected there, and it starts low. The complementary outputs, the EEPROM registers and the `INTERNAL2V56` reference come from the datasheet only. The PLL cannot be the system clock, `PCKE` set before `PLOCK` takes effect at once, PWM edges on PCK and the dead time are counted in whole CPU cycles, the synchronization delay of the flags is not emulated, and `FOC1x` needs the timer clock running.
- **ATtiny85 USI:** USCK does not move on a timer 0 compare match, and the start detector holds SCL at once.
- **OLED chips:** the scroll frame rate is fixed at 104 Hz, and what the SSD1309 content scroll leaves in the freed column and the speed code 111b of the SSD1305 are guesses.
- **Raspberry Pi Pico:** a few behaviours follow the chip and not the `rp2040js` library (`blx lr`, reading back an output pin, bit 0 of the program counter after an exception). Flash writes beyond 2 MB are ignored instead of wrapping. A pin the circuit also drives reads the chip's level.

## Raspberry Pi Pico

- A first step, not the whole board: the second core is not emulated.
- A program that never sleeps may run slower than real time (see [usage](usage.md)). Speed was measured only on a slow, busy machine.
- `LittleFS` does not mount: the page compiles with no file system partition, which leaves all the flash to the program. Only the 2 MB board is modelled.

## Debugger

- Only the Arduino Uno and the ATtiny85: the Raspberry Pi Pico has no debugger yet.
- The compiler optimises the sketch, as it does for the real board: a line may be merged with another, run in pieces (it can stop twice, or once before the loop starts) or have no instructions of its own.
- Only the global and `static` variables are shown. The local ones, the ones that never change and the objects of the libraries are not, except `String`.
- Breakpoints last while the page is open; a tab that is left does not stop at them.

## Compiling

The sketch filter (`server/source-filter.ts`) is best-effort and is not a security boundary: read a sketch from someone else before compiling it (see [extensions](extensions.md)). It was checked against the real compilers on Windows only.

The compiler inside the page (`npm run browser-compiler`) does not use that filter: it only sees its own files in memory. It builds without link-time optimisation, so programs are usually 3 to 25 % bigger than with `arduino-cli` and their timing is a little different, and it warns about nothing. It is not in the published page: its WebAssembly tools are GPL programs built by somebody else ([@horang-corp/avr-gcc-wasm](https://www.npmjs.com/package/@horang-corp/avr-gcc-wasm)) without publishing the sources of that build, which have to be offered to publish them.

## Editor

Speed was measured only on a slow, busy machine, and not on boards with a very large number of parts.
