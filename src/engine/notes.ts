import { CALLOUTS, GROUPS } from './annotations';
import type { Text } from './challenges';
import type { ChipDef, Part } from './types';

/**
 * Explanations that the examples carry as notes, one line each and in both languages of the interface,
 * by example id. A note's label is `note:<id>:<n>` and the page looks the text up when it draws it, so
 * that it follows the language and the examples do not need a key in the interface texts for each line.
 */
export const NOTES: Record<string, Text[]> = {
  'ex-half-adder': [
    { es: 'Medio sumador: suma dos bits. Prendé A y B con los interruptores y mirá S y C.', en: 'Half adder: adds two bits. Flip A and B with the switches and watch S and C.' },
    { es: 'S (suma) es 1 cuando A y B son distintos: lo da una XOR.', en: 'S (sum) is 1 when A and B differ: an XOR gives it.' },
    { es: 'C (acarreo) es 1 solo cuando los dos son 1: lo da una AND. 1 + 1 = 10 en binario.', en: 'C (carry) is 1 only when both are 1: an AND gives it. 1 + 1 = 10 in binary.' },
  ],
  'ex-full-adder': [
    { es: 'Sumador completo: suma A, B y el acarreo que viene de la columna anterior (Cin).', en: 'Full adder: adds A, B and the carry that comes from the previous column (Cin).' },
    { es: 'Son dos medios sumadores en fila: el primero suma A y B, el segundo le suma Cin.', en: 'It is two half adders in a row: the first adds A and B, the second adds Cin.' },
    { es: 'Si cualquiera de los dos genera acarreo, Cout se enciende (la OR de la derecha).', en: 'If either of them makes a carry, Cout turns on (the OR on the right).' },
  ],
  'ex-adder-4': [
    { es: 'Sumador de 4 bits: cuatro sumadores completos en cadena. A y B van de A0/B0 (el bit más chico) a A3/B3.', en: '4-bit adder: four full adders in a chain. A and B go from A0/B0 (the lowest bit) to A3/B3.' },
    { es: 'El acarreo de cada columna entra en la siguiente, como al sumar con lápiz y papel.', en: 'The carry of each column enters the next one, like adding with pencil and paper.' },
    { es: 'S0 a S3 es el resultado y Cout se enciende si no entró en 4 bits (por ejemplo 9 + 9).', en: 'S0 to S3 is the result and Cout turns on if it did not fit in 4 bits (for example 9 + 9).' },
  ],
  'ex-sr-latch': [
    { es: 'Latch SR: la memoria más chica, de un bit. Son dos NOR que se miran entre sí.', en: 'SR latch: the smallest memory, one bit. It is two NOR gates that feed each other.' },
    { es: 'Apretá S (set) para que Q quede en 1 y R (reset) para que quede en 0.', en: 'Press S (set) to make Q 1 and R (reset) to make it 0.' },
    { es: 'Soltando los dos botones Q recuerda el último valor. No aprietes los dos a la vez.', en: 'With both buttons released Q remembers the last value. Do not press both at once.' },
  ],
  'ex-d-latch': [
    { es: 'Latch D: guarda el bit D cuando E (enable) está en 1.', en: 'D latch: stores the bit D while E (enable) is 1.' },
    { es: 'Con E encendido Q copia a D todo el tiempo. Apagá E y Q se queda con el último valor.', en: 'While E is on, Q copies D all the time. Turn E off and Q keeps the last value.' },
    { es: 'Es un latch SR con dos NAND adelante, para que no haya que pensar en set y reset.', en: 'It is an SR latch with two NANDs in front, so there is no need to think about set and reset.' },
  ],
  'ex-d-flip-flop': [
    { es: 'Flip-flop D: toma D solo en el instante en que CLK pasa de 0 a 1 (flanco de subida).', en: 'D flip-flop: takes D only at the moment CLK goes from 0 to 1 (rising edge).' },
    { es: 'Son dos latches D en fila: el primero (maestro) está abierto con CLK en 0, el segundo con CLK en 1.', en: 'It is two D latches in a row: the first (master) is open with CLK at 0, the second with CLK at 1.' },
    { es: 'Así la salida cambia una sola vez por pulso. Cambiá D con CLK en 1: Q no se entera.', en: 'So the output changes once per pulse. Change D while CLK is 1: Q does not notice.' },
  ],
  'ex-register-4': [
    { es: 'Registro de 4 bits: cuatro flip-flops D que comparten el mismo CLK.', en: '4-bit register: four D flip-flops that share the same CLK.' },
    { es: 'Poné un número en D0 a D3 y subí CLK: queda guardado en Q0 a Q3 hasta el próximo pulso.', en: 'Put a number on D0 to D3 and raise CLK: it stays stored in Q0 to Q3 until the next pulse.' },
  ],
  'ex-shift-4': [
    { es: 'Registro de desplazamiento: los bits se corren un lugar por cada pulso de CLK.', en: 'Shift register: the bits move one place on each CLK pulse.' },
    { es: 'Cada flip-flop toma lo que tenía el anterior; el primero toma IN. Probá IN en 1 y apretá CLK varias veces.', en: 'Each flip-flop takes what the previous one had; the first takes IN. Try IN at 1 and press CLK several times.' },
  ],
  'ex-counter-4': [
    { es: 'Contador de 4 bits: cuenta los pulsos del reloj, de 0 a 15, y vuelve a 0.', en: '4-bit counter: counts the clock pulses, from 0 to 15, and starts again at 0.' },
    { es: 'Cada flip-flop se invierte en cada pulso de entrada y le pasa su caída al siguiente: divide la frecuencia a la mitad.', en: 'Each flip-flop flips on every input pulse and hands its falling edge to the next: it halves the frequency.' },
    { es: 'El display hex muestra la cuenta. Subí la frecuencia para verlo correr; con retardo en las compuertas, si es muy alta se salta números.', en: 'The hex display shows the count. Raise the frequency to watch it run; with gate delay, if it is too high it skips numbers.' },
    { es: 'Los LEDs muestran los bits tal cual cambian (con retardo se ve un bit antes que otro). El display pasa por un registro que copia la cuenta cuando el reloj baja, ya asentada: cambia una vez por ciclo y los valores a medias duran apenas una compuerta.', en: 'The LEDs show the bits as they change (with delay one bit moves before another). The display goes through a register that copies the count when the clock falls, once it has settled: it changes once per cycle and half-changed values last barely one gate.' },
  ],
  'ex-waves': [
    { es: 'El mismo contador, con sondas para ver las ondas abajo en el analizador.', en: 'The same counter, with probes to see the waves in the analyzer below.' },
    { es: 'Cada bit tiene la mitad de la frecuencia del anterior: pulsá las ondas para medir con los cursores A y B.', en: 'Each bit has half the frequency of the one before: click the waves to measure with cursors A and B.' },
  ],
  'ex-mux-4': [
    { es: 'Multiplexor 4 a 1: elige cuál de las cuatro entradas I0 a I3 sale por Y.', en: '4-to-1 multiplexer: picks which of the four inputs I0 to I3 comes out of Y.' },
    { es: 'S0 y S1 forman un número del 0 al 3; solo la AND de ese número deja pasar su entrada.', en: 'S0 and S1 make a number from 0 to 3; only the AND for that number lets its input through.' },
    { es: 'Las tres OR de la derecha juntan las cuatro vías en una sola salida.', en: 'The three ORs on the right gather the four paths into one output.' },
  ],
  'ex-decoder-2': [
    { es: 'Decodificador 2 a 4: convierte un número de dos bits en una línea encendida de cuatro.', en: '2-to-4 decoder: turns a two-bit number into one lit line out of four.' },
    { es: 'A1 A0 = 00 enciende Y0, 01 enciende Y1, 10 enciende Y2 y 11 enciende Y3.', en: 'A1 A0 = 00 lights Y0, 01 lights Y1, 10 lights Y2 and 11 lights Y3.' },
  ],
  'ex-ram-4': [
    { es: 'Memoria de 4 bits: cuatro latches D, uno por dirección (A1 A0).', en: '4-bit memory: four D latches, one per address (A1 A0).' },
    { es: 'Para escribir: elegí la dirección, poné el dato en D y subí WE. El decodificador abre solo esa celda.', en: 'To write: choose the address, put the data on D and raise WE. The decoder opens only that cell.' },
    { es: 'Para leer: cambiá la dirección; el multiplexor muestra en Q lo guardado en esa celda.', en: 'To read: change the address; the multiplexer shows in Q what that cell holds.' },
  ],
  'ex-alu-bit': [
    { es: 'ALU de 1 bit: una unidad aritmético-lógica. OP1 OP0 elige la operación: 00 suma, 01 resta, 10 AND, 11 OR.', en: '1-bit ALU: an arithmetic-logic unit. OP1 OP0 picks the operation: 00 add, 01 subtract, 10 AND, 11 OR.' },
    { es: 'Se calculan todas a la vez y un multiplexor deja pasar solo la elegida.', en: 'All are computed at once and a multiplexer lets only the chosen one through.' },
    { es: 'Restar es sumar con B invertido (la XOR) y Cin en 1: así se resta con el mismo sumador.', en: 'Subtracting is adding with B inverted (the XOR) and Cin at 1: that is how the same adder subtracts.' },
  ],
  'ex-alu-4': [
    { es: 'ALU de 4 bits: cuatro ALU de 1 bit en cadena, con el acarreo pasando de una a la otra.', en: '4-bit ALU: four 1-bit ALUs in a chain, with the carry passing from one to the next.' },
    { es: 'Poné A y B, elegí la operación con OP0 y OP1 y leé el resultado en el display hex.', en: 'Set A and B, choose the operation with OP0 and OP1 and read the result on the hex display.' },
    { es: 'Para restar, OP = 01 y el acarreo de entrada se pone en 1 solo (OP0 va a Cin del primer bit).', en: 'To subtract, OP = 01 and the carry in is set to 1 by itself (OP0 goes to Cin of the first bit).' },
  ],
  'ex-rom-8': [
    { es: 'Memoria de programa: 8 palabras de 5 bits que no se pueden cambiar (ROM), hecha solo con compuertas.', en: 'Program memory: 8 words of 5 bits that cannot be changed (ROM), made only of gates.' },
    { es: 'Las tres entradas A0 a A2 eligen una palabra: las ANDs la detectan y cada salida es la OR de las palabras que tienen ese bit en 1.', en: 'The three inputs A0 to A2 choose a word: the ANDs detect it and each output is the OR of the words that have that bit at 1.' },
    { es: 'La salida op dice qué hacer (0 cargar, 1 sumar) y D0 a D3 es el número.', en: 'The op output says what to do (0 load, 1 add) and D0 to D3 is the number.' },
  ],
  'ex-cpu': [
    { es: 'Computador mínimo: un contador de programa (PC), una memoria de programa, un sumador y un acumulador. En cada ciclo el PC (PC0 a PC2) elige una palabra de la memoria.', en: 'Minimal computer: a program counter (PC), a program memory, an adder and an accumulator. On each cycle the PC (PC0 to PC2) picks a word of the memory.' },
    { es: 'Si la operación es «cargar», el acumulador toma el número; si es «sumar», se lo suma. El número grande es el acumulador: 1, 4, 7, 10, 13, 0, 3, 6... (de a 3, da la vuelta en 16).', en: 'If the operation is "load" the accumulator takes the number; if it is "add" the number is added to it. The big number is the accumulator: 1, 4, 7, 10, 13, 0, 3, 6... (adds 3, wraps at 16).' },
    { es: 'El PC avanza cuando el reloj baja y el acumulador toma su valor cuando sube, así no se pisan. Un registro más copia el valor cuando el reloj baja: el número cambia una vez por ciclo.', en: 'The PC moves when the clock falls and the accumulator takes its value when it rises, so they do not collide. One more register copies the value when the clock falls: the number changes once per cycle.' },
    { es: 'Con retardo en las compuertas, la señal tarda en recorrer el circuito: si el reloj es más rápido que eso el número sale cualquiera, como en un chip real. Bajá la frecuencia.', en: 'With gate delay the signal takes time to cross the circuit: if the clock is faster than that the number comes out wrong, as on a real chip. Lower the frequency.' },
  ],
  'ex-cpu-jump': [
    { es: 'Computador con saltos: como el mínimo, pero el programa puede volver atrás y repetir. El programa son los 24 interruptores de la izquierda (cámbialos mientras corre): cada columna es un bit de las cuatro palabras y la etiqueta dice palabra y bit. Una palabra tiene 6 bits: o1 o0 es la operación y d3 a d0 el número.', en: 'Computer with jumps: like the minimal one, but the program can go back and repeat. The program is the 24 switches on the left (change them while it runs): each column is one bit of the four words and the label says word and bit. A word has 6 bits: o1 o0 is the operation and d3 to d0 the number.' },
    { es: '00 carga, 01 suma, 10 salta a esa dirección y 11 salta solo si el acumulador no es cero. El de fábrica cuenta hacia atrás: carga 5, suma 15 (restar 1), salta atrás mientras no sea cero y al llegar a 0 vuelve a empezar.', en: '00 loads, 01 adds, 10 jumps to that address and 11 jumps only if the accumulator is not zero. The built-in one counts down: it loads 5, adds 15 (subtracting 1), jumps back while it is not zero and starts over at 0.' },
    { es: 'El reloj es lento a propósito; con retardo en las compuertas, bajá la frecuencia si el número sale cualquiera.', en: 'The clock is slow on purpose; with gate delay, lower the frequency if the number comes out wrong.' },
  ],
  'ex-cpu-ram': [
    { es: 'Computador con memoria: 8 palabras de programa (los 56 interruptores de la izquierda, cambialos mientras corre: cada columna es un bit de las ocho palabras), 4 palabras de RAM y un acumulador. Es el más grande de la serie.', en: 'Computer with memory: 8 words of program (the 56 switches on the left, change them while it runs: each column is one bit of the eight words), 4 words of RAM and an accumulator. It is the biggest of the series.' },
    { es: 'Una palabra tiene 7 bits: tres de operación y cuatro de número. 000 carga, 001 suma, 010 guarda el acumulador en la RAM, 011 suma una palabra de la RAM, 100 salta y 101 salta si no es cero. El de fábrica guarda 3 y 7 en la RAM, los suma, guarda el resultado y vuelve a empezar. El reloj es lento a propósito: con retardo en las compuertas, bajá la frecuencia si el número sale cualquiera.', en: 'A word has 7 bits: three of operation and four of number. 000 loads, 001 adds, 010 stores the accumulator in the RAM, 011 adds a word of the RAM, 100 jumps and 101 jumps if it is not zero. The built-in one stores 3 and 7 in the RAM, adds them, stores the result and starts over. The clock is slow on purpose: with gate delay, lower the frequency if the number comes out wrong.' },
  ],
  'ex-fibonacci': [
    { es: 'Prendé el interruptor ON y mirá: una computadora de 8 bits hecha solo con compuertas calcula la serie de Fibonacci (cada número es la suma de los dos anteriores) y un Arduino la muestra y la toca.', en: 'Turn on the ON switch and watch: an 8-bit computer made only of gates works out the Fibonacci series (each number is the sum of the two before it) and an Arduino shows it and plays it.' },
    { es: 'El programa (doble clic en su chip para verlo): 0 carga 1 · 1 guarda en RAM 1 · 2 guarda en RAM 0 · 3 suma RAM 1 · 4 guarda en RAM 1 · 5 suma RAM 0 · 6 si no se pasó, salta a 2 · 7 salta a 0.', en: 'The program (double click its chip to see it): 0 load 1 · 1 store in RAM 1 · 2 store in RAM 0 · 3 add RAM 1 · 4 store in RAM 1 · 5 add RAM 0 · 6 if it did fit, jump to 2 · 7 jump to 0.' },
    { es: 'Con 8 bits se llega hasta 255: después del 233 la suma se pasa, se prende OVER y la serie vuelve a empezar desde 1.', en: '8 bits reach 255: after 233 the sum goes over, OVER turns on and the series starts again from 1.' },
  ],
  'ex-rom-fibonacci': [
    { es: 'Una memoria de solo lectura de 8 palabras de 7 bits: la dirección A2 A1 A0 prende una de ocho líneas, y cada salida junta con OR las líneas de las palabras que tienen ese bit en 1.', en: 'A read-only memory of 8 words of 7 bits: the address A2 A1 A0 turns on one of eight lines, and each output joins with ORs the lines of the words that have that bit set.' },
    { es: 'o2 a o0 son la operación y d3 a d0 el número. Contá con A0, A1 y A2 para leer el programa entero.', en: 'o2 to o0 are the operation and d3 to d0 the number. Count with A0, A1 and A2 to read the whole program.' },
  ],
  'ex-cpu-sum-8': [
    { es: 'Suma dos números de 8 bits: el acumulador (A, solo si keep es 1) y otro, que puede ser el número del programa (d, con imm) o una palabra de la RAM (con mem).', en: 'Adds two 8-bit numbers: the accumulator (A, only if keep is 1) and another one, which can be the number in the program (d, with imm) or a word of the RAM (with mem).' },
    { es: 'd0 elige la palabra: M (RAM 0) o N (RAM 1). C es el acarreo: se prende si el resultado pasa de 255.', en: 'd0 picks the word: M (RAM 0) or N (RAM 1). C is the carry: it turns on if the result goes over 255.' },
  ],
  'ex-cpu-carry': [
    { es: 'Recuerda si la última suma se pasó de 255. Solo mira cuando se suma algo (imm o mem) y el reloj sube.', en: 'Remembers whether the last sum went over 255. It only looks when something is added (imm or mem) and the clock rises.' },
    { es: 'over es 1 si se pasó y fits es 1 si entró: el salto condicional del programa usa fits.', en: 'over is 1 if it did and fits is 1 if it did not: the conditional jump of the program uses fits.' },
  ],
  'ex-register-8': [
    { es: 'Dos registros de 4 bits con el mismo reloj: cuando CLK sube, los ocho bits de D pasan a Q.', en: 'Two 4-bit registers with the same clock: when CLK rises, the eight bits of D go to Q.' },
  ],
  'ex-mux-8': [
    { es: 'Multiplexor 8 a 1: elige cuál de las ocho entradas I0 a I7 sale por Y.', en: '8-to-1 multiplexer: picks which of the eight inputs I0 to I7 comes out of Y.' },
    { es: 'Son dos multiplexores de 4 a 1 (uno para I0 a I3 y otro para I4 a I7) y una última elección entre los dos con S2.', en: 'It is two 4-to-1 multiplexers (one for I0 to I3 and one for I4 to I7) and a last choice between the two with S2.' },
  ],
  'ex-cpu-pc': [
    { es: 'Contador de programa con salto: tres flip-flops que guardan la dirección de la palabra que se ejecuta y cambian cuando el reloj baja (nclk).', en: 'Program counter with jump: three flip-flops that hold the address of the word being run and change when the clock falls (nclk).' },
    { es: 'Si take es 0 la dirección sube uno; si es 1 carga los tres bits d0 a d2 de la palabra (el destino del salto).', en: 'If take is 0 the address goes up by one; if it is 1 it loads the three bits d0 to d2 of the word (the jump target).' },
  ],
  'ex-cpu-control': [
    { es: 'Unidad de control: mira la operación (o2 o1 o0) y dice qué hacer. keep conserva el acumulador, imm suma el número de la palabra, mem suma una palabra de la RAM.', en: 'Control unit: it looks at the operation (o2 o1 o0) and says what to do. keep holds the accumulator, imm adds the number of the word, mem adds a word of the RAM.' },
    { es: 'store avisa que hay que guardar, y G0 a G3 dan el reloj solo a la palabra de la RAM elegida. take es 1 cuando el salto se cumple (siempre en 100, solo si el acumulador no es cero en 101).', en: 'store says to store, and G0 to G3 give the clock only to the chosen word of the RAM. take is 1 when the jump is taken (always for 100, only if the accumulator is not zero for 101).' },
  ],
  'ex-cpu-operands': [
    { es: 'Operandos: prepara los dos números del sumador. A es el acumulador (o cero si la operación es cargar).', en: 'Operands: it prepares the two numbers for the adder. A is the accumulator (or zero when the operation is load).' },
    { es: 'B es el número de la palabra (imm) o la palabra de la RAM que se lee (mem), o cero si no hay que sumar nada.', en: 'B is the number of the word (imm) or the word of the RAM that is read (mem), or zero when there is nothing to add.' },
  ],
  'ex-blink': [
    { es: 'Un Arduino Uno con su programa de fábrica: prende y apaga el pin 13 (el LED de la placa) cada medio segundo.', en: 'An Arduino Uno with its built-in program: it turns pin 13 (the on-board LED) on and off every half second.' },
    { es: 'La sonda de abajo dibuja la onda de ese pin en el analizador. Elegí la placa para cambiar de programa.', en: 'The probe below draws the wave of that pin in the analyzer. Select the board to change its program.' },
  ],
  'ex-tiny-alternate': [
    { es: 'Un ATtiny85, un microcontrolador chico de 8 pines, con un programa que alterna PB0 y PB1 cada medio segundo.', en: 'An ATtiny85, a small 8-pin microcontroller, running a program that alternates PB0 and PB1 every half second.' },
    { es: 'Las sondas muestran las dos ondas: una es lo contrario de la otra.', en: 'The probes show the two waves: one is the opposite of the other.' },
  ],
  'ex-tiny-code': [
    { es: 'Un ATtiny85 con un programa en C++ (abrí la pestaña de código): PB0 cambia cada 500 ms y PB1 cada 300 ms.', en: 'An ATtiny85 with a C++ sketch (open the code tab): PB0 changes every 500 ms and PB1 every 300 ms.' },
    { es: 'Usa millis(), que cuenta el tiempo con el timer 0 del chip. Las ondas muestran que no están sincronizadas.', en: 'It uses millis(), which counts time with the chip\'s timer 0. The waves show they are not in step.' },
  ],
  'ex-tiny-i2c': [
    { es: 'El ATtiny85 no tiene el módulo I²C (TWI) del Arduino Uno: tiene el USI, un registro de desplazamiento que el programa hace avanzar a mano. Es lo que usa la librería TinyWireM.', en: 'The ATtiny85 does not have the I²C module (TWI) of the Arduino Uno: it has the USI, a shift register that the sketch moves along by hand. It is what the TinyWireM library uses.' },
    { es: 'SDA es PB0 y SCL es PB2. El programa sube y baja el reloj escribiendo USITC, y cada dos pulsos el USI mueve un bit; al terminar el byte avisa con la bandera USIOIF.', en: 'SDA is PB0 and SCL is PB2. The sketch raises and lowers the clock by writing USITC, and every two strobes the USI moves one bit; when the byte is done it raises the flag USIOIF.' },
    { es: 'Dos dispositivos comparten las mismas dos líneas: la pantalla OLED (0x3C) y el sensor de temperatura LM75 (0x48). Cada uno responde solo cuando la dirección es la suya. Girá la perilla: cambia la temperatura del sensor, y la pantalla la muestra.', en: 'Two devices share the same two lines: the OLED screen (0x3C) and the LM75 temperature sensor (0x48). Each answers only when the address is its own. Turn the knob: the temperature of the sensor changes, and the screen shows it.' },
    { es: 'Mirá SDA y SCL en el analizador: ahí se ven los bits uno por uno, con el arranque, la dirección, el acuse de recibo y la parada. PB1 se enciende cuando la perilla marca 30 grados o más.', en: 'Watch SDA and SCL on the analyzer: there you see the bits one by one, with the start, the address, the acknowledge and the stop. PB1 turns on when the knob reads 30 degrees or more.' },
  ],
  'ex-tiny-spi': [
    { es: 'Un ATtiny85 habla con una memoria EEPROM de 32 kB por SPI. El chip no tiene el módulo SPI del Arduino Uno: usa el USI en modo de tres cables, otra vez con el reloj movido a mano.', en: 'An ATtiny85 talks to a 32 kB EEPROM over SPI. The chip does not have the SPI module of the Arduino Uno: it uses the USI in three-wire mode, again with the clock moved by hand.' },
    { es: 'DO (PB1) es MOSI, DI (PB0) es MISO y USCK (PB2) es el reloj. CS es PB3, un pin común que el programa baja y sube. El registro USIDR saca el bit de arriba por DO y mete el que llega por DI.', en: 'DO (PB1) is MOSI, DI (PB0) is MISO and USCK (PB2) is the clock. CS is PB3, a plain pin that the sketch pulls down and up. The register USIDR sends its top bit out on DO and takes in the one that arrives on DI.' },
    { es: 'Una vez por segundo el programa guarda otro texto («MICRO LAB» y «HELLO SPI», por turnos) y lo lee de vuelta: PB4 se apaga mientras trabaja y se prende si coincide. La memoria muestra sus primeros 8 bytes, que cambian. Mirá las tres sondas en el analizador: el reloj, lo que manda el chip y lo que contesta la memoria.', en: 'Once a second the sketch stores another text ("MICRO LAB" and "HELLO SPI" in turns) and reads it back: PB4 goes off while it works and turns on if it matches. The memory shows its first 8 bytes, which change. Watch the three probes on the analyzer: the clock, what the chip sends and what the memory answers.' },
  ],
  'ex-tiny-spi-link': [
    { es: 'Dos ATtiny85 hablan por SPI usando el USI: el de la izquierda es el maestro y el de la derecha el esclavo. El maestro mueve el reloj (USCK, PB2) y manda por DO (PB1); el esclavo contesta por su DO, que vuelve a DI (PB0) del maestro.', en: 'Two ATtiny85 talk over SPI using the USI: the one on the left is the master and the one on the right is the slave. The master moves the clock (USCK, PB2) and sends on DO (PB1); the slave answers on its own DO, which comes back to the DI (PB0) of the master.' },
    { es: 'El esclavo no mueve nada: el USI desplaza los bits solo con el reloj que llega de afuera y, cuando pasó un byte entero, avisa con la interrupción de desborde (USI_OVF_vect). Ahí el programa lee el byte y prepara la respuesta: ese byte más uno.', en: 'The slave moves nothing: the USI shifts the bits by itself with the clock that arrives from outside and, when a whole byte has gone through, it raises the overflow interrupt (USI_OVF_vect). There the sketch reads the byte and prepares the answer: that byte plus one.' },
    { es: 'Dos veces por segundo el maestro manda un byte (0x5A y 0x11, por turnos) y después un cero para sacar la respuesta. Con 0x5A se prende la luz del esclavo y, si vuelve 0x5B, la del maestro; con 0x11 se apagan. Por eso parpadean juntas. Mientras dos chips están conectados entre sí, el simulador los corre en pasos de un microsegundo para que se vean los bits.', en: 'Twice a second the master sends a byte (0x5A and 0x11 in turns) and then a zero to clock the answer out. With 0x5A the light of the slave turns on and, if 0x5B comes back, so does the one of the master; with 0x11 they go off. That is why they blink together. While two chips are wired to each other the simulator runs them in steps of a microsecond so that they see the bits.' },
  ],
  'ex-tiny-i2c-link': [
    { es: 'Dos ATtiny85 por I²C: el de la izquierda es el maestro y el de la derecha un dispositivo en la dirección 0x20. SDA (PB0) y SCL (PB2) están conectadas en los dos sentidos: cada chip tira de la línea hacia abajo desde su lado, y la línea está baja si cualquiera de los dos tira.', en: 'Two ATtiny85 over I²C: the one on the left is the master and the one on the right is a device at address 0x20. SDA (PB0) and SCL (PB2) are wired both ways: each chip pulls a line down from its own side, and the line is low if either of them pulls.' },
    { es: 'El esclavo usa el USI con interrupciones, como la nota AVR312: la de arranque (USI_START_vect) lo despierta cuando el maestro baja SDA con SCL alta, y la de desborde (USI_OVF_vect) cada vez que pasó un byte o el acuse. Mientras no termina, el USI mantiene SCL baja: es la espera del reloj (clock stretching), y el maestro la respeta.', en: 'The slave uses the USI with interrupts, like the note AVR312: the start one (USI_START_vect) wakes it when the master pulls SDA down with SCL high, and the overflow one (USI_OVF_vect) fires each time a byte or the acknowledge has gone through. While it has not finished, the USI holds SCL low: that is clock stretching, and the master waits for it.' },
    { es: 'El maestro escribe 0x3C y lo lee de vuelta: el esclavo guarda lo que le escriben y devuelve ese byte más uno (0x3D). Se prende la luz del maestro si coincide, y la del esclavo cuando ya guardó algo. Las cuatro sondas muestran cada línea desde cada lado: el acuse es el esclavo bajando SDA.', en: 'The master writes 0x3C and reads it back: the slave keeps what it is written and returns that byte plus one (0x3D). The light of the master turns on if it matches, and the one of the slave when it has stored something. The four probes show each line from each side: the acknowledge is the slave pulling SDA down.' },
  ],
  'ex-tiny-serial': [
    { es: 'El ATtiny85 no tiene puerto serie (UART), así que este programa lo hace a mano: sube y baja PB3 un bit cada 104 microsegundos, que es lo que hace un puerto serie a 9600 baudios (un bit de arranque en bajo, ocho bits de datos empezando por el más chico y un bit de parada en alto).', en: 'The ATtiny85 has no serial port (UART), so this sketch makes one by hand: it raises and lowers PB3 one bit every 104 microseconds, which is what a serial port does at 9600 baud (a low start bit, eight data bits from the smallest one and a high stop bit).' },
    { es: 'La página reconoce esas tramas en los pines y muestra el texto en el monitor serie, como con el Arduino Uno. Lo que escribís en el monitor llega como tramas a los pines de entrada sin cable, y el programa escucha en PB2 y contesta con la letra. La sonda muestra los pulsos de la línea en el analizador; PB4 parpadea una vez por línea.', en: 'The page recognizes those frames on the pins and shows the text in the serial monitor, as with the Arduino Uno. What you type in the monitor arrives as frames on the input pins with nothing wired to them, and the sketch listens on PB2 and answers with the letter. The probe shows the pulses of the line on the analyzer; PB4 blinks once per line.' },
  ],
  'ex-tiny-knob': [
    { es: 'Un ATtiny85 con una perilla (potenciómetro) en A1, que es el pin PB2. analogRead la convierte en un número de 0 a 1023.', en: 'An ATtiny85 with a knob (potentiometer) on A1, which is the pin PB2. analogRead turns it into a number from 0 to 1023.' },
    { es: 'El programa divide ese número por 4 (para que entre en 0 a 255) y lo manda con analogWrite a PB0: es PWM, pulsos rápidos cuyo ancho da el brillo.', en: 'The sketch divides that number by 4 (to fit 0 to 255) and sends it with analogWrite to PB0: it is PWM, fast pulses whose width sets the brightness.' },
    { es: 'PB1 se prende solo cuando la perilla pasa de la mitad. Girá la perilla y mirá las sondas.', en: 'PB1 turns on only when the knob goes past the middle. Turn the knob and watch the probes.' },
  ],
  'ex-pico-blink': [
    { es: 'Una Raspberry Pi Pico (chip RP2040) con un programa en C++ que parpadea GP25, el LED de la placa.', en: 'A Raspberry Pi Pico (RP2040 chip) with a C++ sketch that blinks GP25, the on-board LED.' },
    { es: 'También escribe «on» y «off» por Serial: abrí el monitor serie para leerlos.', en: 'It also writes "on" and "off" to Serial: open the serial monitor to read them.' },
  ],
  'ex-binary': [
    { es: 'Un Arduino con el programa «Contador»: cuenta en binario en cuatro pines, uno por bit.', en: 'An Arduino with the "Counter" program: it counts in binary on four pins, one per bit.' },
    { es: 'El display hex junta los cuatro bits en un número; las sondas muestran cada bit como una onda.', en: 'The hex display joins the four bits into a number; the probes show each bit as a wave.' },
  ],
  'ex-echo': [
    { es: 'Un botón en el pin D2 y un LED en el D13: el programa lee el botón y copia su estado al LED.', en: 'A button on pin D2 and an LED on D13: the program reads the button and copies its state to the LED.' },
    { es: 'Es lo más simple que puede hacer un microcontrolador: leer una entrada y escribir una salida.', en: 'It is the simplest thing a microcontroller can do: read an input and write an output.' },
  ],
  'ex-knob': [
    { es: 'Girá la perilla (el potenciómetro) en A0: el programa la lee con analogRead, de 0 a 1023.', en: 'Turn the knob (the potentiometer) on A0: the program reads it with analogRead, from 0 to 1023.' },
    { es: 'Cuanto más a la derecha, más lento parpadea el LED. El valor también sale por el monitor serie.', en: 'The further right, the slower the LED blinks. The value also goes out on the serial monitor.' },
  ],
  'ex-serial': [
    { es: 'Abrí el monitor serie y escribí 1 o 0: el programa lee cada letra con Serial.read() y prende o apaga el LED.', en: 'Open the serial monitor and type 1 or 0: the program reads each letter with Serial.read() and turns the LED on or off.' },
    { es: 'Así una computadora le da órdenes a la placa por el cable USB.', en: 'This is how a computer gives orders to the board over the USB cable.' },
  ],
  'ex-matrix': [
    { es: 'Una matriz de LEDs de 8×8 con el chip MAX7219: el Arduino le manda cada fila como un byte por tres cables (DIN, CS, CLK).', en: 'An 8×8 LED matrix with the MAX7219 chip: the Arduino sends each row as a byte over three wires (DIN, CS, CLK).' },
    { es: 'Alterna un corazón y una cara. La perilla en A0 regula la velocidad.', en: 'It alternates a heart and a face. The knob on A0 sets the speed.' },
  ],
  'ex-fade': [
    { es: 'analogWrite sube y baja el brillo del LED en el pin 9 con PWM: prende y apaga el pin muy rápido.', en: 'analogWrite raises and lowers the LED brightness on pin 9 with PWM: it switches the pin on and off very fast.' },
    { es: 'Cuanto más tiempo está prendido en cada ciclo, más brilla. La sonda de abajo lo muestra como una onda cada vez más ancha.', en: 'The longer it is on in each cycle, the brighter it is. The probe below shows it as a wave that gets wider.' },
  ],
  'ex-servo': [
    { es: 'Un servo en el pin 9 y una perilla en A0: el programa convierte 0 a 1023 en un ángulo de 0 a 180 grados.', en: 'A servo on pin 9 and a knob on A0: the program turns 0 to 1023 into an angle from 0 to 180 degrees.' },
    { es: 'Girá la perilla (potenciómetro) y mirá el brazo del servo seguirla.', en: 'Turn the knob (potentiometer) and watch the servo arm follow it.' },
  ],
  'ex-buzzer': [
    { es: 'Un zumbador en el pin 8 y un programa que toca una escala con tone(): do, re, mi, fa, sol y de vuelta.', en: 'A buzzer on pin 8 and a sketch that plays a scale with tone(): C, D, E, F, G and back down.' },
    { es: 'tone() hace pulsos con la frecuencia de cada nota (los genera el timer 2) y el zumbador suena a ese tono.', en: 'tone() makes pulses at the frequency of each note (timer 2 makes them) and the buzzer sounds at that pitch.' },
    { es: 'Se oye en la página mientras corre (clic en cualquier lado la primera vez); en Ver podés apagar el sonido.', en: 'You hear it in the page while it runs (click anywhere the first time); in View you can turn the sound off.' },
    { es: 'La sonda de abajo muestra los pulsos: cuanto más agudo el tono, más juntos están.', en: 'The probe below shows the pulses: the higher the pitch, the closer together they are.' },
  ],
  'ex-oled-spi': [
    { es: 'La pantalla OLED con el chip SSD1306, esta vez por SPI: SCK en D13, MOSI en D11, CS en D10 y DC en D9.', en: 'The OLED screen with the SSD1306 chip, this time on SPI: SCK on D13, MOSI on D11, CS on D10 and DC on D9.' },
    { es: 'A diferencia de I²C no hay dirección: la pantalla escucha cuando CS está en bajo. El pin DC dice si el byte que llega es una orden o un dato de imagen.', en: 'Unlike I²C there is no address: the screen listens while CS is low. The DC pin says whether the byte that arrives is a command or picture data.' },
    { es: 'El programa y el dibujo son los del ejemplo de I²C; solo cambian las dos funciones que mandan los bytes.', en: 'The sketch and the drawing are those of the I²C example; only the two functions that send the bytes change.' },
  ],
  'ex-piano': [
    { es: 'Un piano: las teclas blancas son las letras A S D F G H J K L (do, re, mi, fa, sol, la, si, do, re), y las negras W E T Y U O P. También se toca con el mouse. Suena una nota por vez, la última que apretaste. Por dentro es un teclado matricial de 4×4.', en: 'A piano: the white keys are the letters A S D F G H J K L (C, D, E, F, G, A, B, C, D), and the black ones W E T Y U O P. The mouse plays it too. One note sounds at a time, the last one you pressed. Inside it is a 4×4 matrix keypad.' },
    { es: 'Prendé SONG y toca sola el Himno a la Alegría, de Beethoven. Tocá la página una vez para activar el sonido.', en: 'Turn on SONG and it plays the Ode to Joy, by Beethoven, by itself. Click the page once to turn the sound on.' },
    { es: 'Para escribir tu canción: clic derecho en el Arduino → Editar código, cambiá las letras de SONG (C D E F G A B son do re mi fa sol la si) y compilá.', en: 'To write your own song: right click the Arduino → Edit code, change the letters of SONG (C D E F G A B) and compile.' },
  ],
  'ex-drums': [
    { es: 'Una batería: espacio es el bombo, S la caja, A el hi-hat, Q el crash, W E D los toms y R el ride. También se toca con el mouse. Por dentro es un teclado matricial de 4×4 con otro dibujo, hecho con «Personalizar panel…».', en: 'A drum kit: space is the kick, S the snare, A the hi-hat, Q the crash, W E D the toms and R the ride. The mouse plays it too. Inside it is a 4×4 matrix keypad with another drawing, made with «Customize panel…».' },
    { es: 'Prendé BEAT y suena un ritmo solo; podés tocar encima. La matriz tiene una fila por tambor y una columna por paso: el compás tiene 16 pasos y se ve la mitad que está sonando. Cada cuatro compases hay un relleno con los toms. Tocá la página una vez para activar el sonido.', en: 'Turn on BEAT and a rhythm plays by itself; you can play over it. The matrix has a row for each drum and a column for each step: the bar has 16 steps, and the half that is playing is shown. Every fourth bar is a fill on the toms. Click the page once to turn the sound on.' },
    { es: 'El bombo y los toms son un tono que cae rápido; la caja y los platillos son ruido: pulsos de distinto largo cada vez. Para cambiar el ritmo: clic derecho en el Arduino → Editar código, cambiá los unos y ceros de BEAT y compilá.', en: 'The kick and the toms are a tone that falls quickly; the snare and the cymbals are noise: pulses of a different length each time. To change the rhythm: right click the Arduino → Edit code, change the ones and zeros of BEAT and compile.' },
  ],
  'ex-oled': [
    { es: 'Una pantalla OLED de 128×64 puntos, controlada con el chip SSD1306, en el bus I²C del Arduino: SDA en A4 y SCL en A5.', en: 'A 128×64 dot OLED screen, driven by the SSD1306 chip, on the I²C bus of the Arduino: SDA on A4 and SCL on A5.' },
    { es: 'El programa le habla con la librería Wire: le manda comandos (encender, modo de direcciones) y luego los bytes de cada columna de 8 puntos.', en: 'The sketch talks to it with the Wire library: it sends commands (turn on, addressing mode) and then the bytes of each 8-dot column.' },
    { es: 'I²C usa solo dos cables para muchos dispositivos: cada uno responde a una dirección (esta pantalla, la 0x3C).', en: 'I²C uses just two wires for many devices: each answers to an address (this screen, 0x3C).' },
    { es: 'Dibuja letras con una fuente chica que está en el propio programa, y el reloj de abajo se actualiza cada cuarto de segundo.', en: 'It draws letters with a small font kept in the sketch itself, and the clock below updates every quarter second.' },
  ],
  'ex-rtc': [
    { es: 'Un reloj de tiempo real DS1307 en el bus I²C del Arduino (SDA en A4, SCL en A5): un chip que sigue contando la hora por su cuenta.', en: 'A DS1307 real-time clock on the Arduino I²C bus (SDA on A4, SCL on A5): a chip that keeps counting the time on its own.' },
    { es: 'Aquí el dispositivo recibe y contesta: el programa escribe la hora 23:59:50 en sus registros 0, 1 y 2 y después la lee una vez por segundo.', en: 'Here the device both takes and answers: the sketch writes the time 23:59:50 into its registers 0, 1 and 2 and then reads it once a second.' },
    { es: 'Los registros guardan los números en BCD: dos dígitos decimales de cuatro bits cada uno, así que 59 se guarda como 0x59.', en: 'The registers keep the numbers in BCD: two decimal digits of four bits each, so 59 is stored as 0x59.' },
    { es: 'Mirá el monitor serie: pasa de 23:59:59 a 00:00:00. El LED de D13 sigue los segundos.', en: 'Watch the serial monitor: it goes from 23:59:59 to 00:00:00. The LED on D13 follows the seconds.' },
  ],
  'ex-thermo': [
    { es: 'Un sensor de temperatura LM75 en el bus I²C del Arduino (SDA en A4, SCL en A5). Su pin T recibe la perilla: es «qué tan caliente está».', en: 'An LM75 temperature sensor on the Arduino I²C bus (SDA on A4, SCL on A5). Its pin T takes the knob: it is "how hot it is".' },
    { es: 'Hasta ahora los dispositivos I²C solo escuchaban. Este también habla: la placa pregunta y el sensor responde con dos bytes.', en: 'Until now the I²C devices only listened. This one talks too: the board asks and the sensor answers with two bytes.' },
    { es: 'El programa le dice qué registro quiere (el 0, la temperatura) y pide dos bytes: los grados enteros y, en el bit más alto del segundo, el medio grado.', en: 'The sketch says which register it wants (0, the temperature) and asks for two bytes: the whole degrees and, in the top bit of the second, the half degree.' },
    { es: 'Escribe la temperatura por el monitor serie y prende el LED de D13 desde los 30 grados. Girá la perilla y mirá el SDA en el analizador.', en: 'It writes the temperature on the serial monitor and turns on the LED on D13 from 30 degrees up. Turn the knob and watch SDA on the analyzer.' },
  ],
  'ex-shift': [
    { es: 'Un registro de desplazamiento 74HC595 le da al Arduino ocho salidas más usando solo tres pines: D8 es el dato (SER), D9 el reloj (SRCLK) y D10 el cerrojo (RCLK).', en: 'A 74HC595 shift register gives the Arduino eight more outputs using only three pins: D8 is the data (SER), D9 the clock (SRCLK) and D10 the latch (RCLK).' },
    { es: 'shiftOut manda un byte de a un bit: pone el bit en el dato y da un pulso al reloj, ocho veces. Cada pulso corre los bits un lugar; el primero que se mandó termina en Q7.', en: 'shiftOut sends a byte one bit at a time: it puts the bit on the data pin and pulses the clock, eight times. Each pulse moves the bits one place; the first one sent ends in Q7.' },
    { es: 'Las salidas no cambian mientras entran los bits: recién cuando el cerrojo sube, el registro copia el byte a Q0–Q7. Por eso el programa baja el cerrojo antes y lo sube después.', en: 'The outputs do not change while the bits come in: only when the latch goes high does the register copy the byte to Q0–Q7. That is why the sketch lowers the latch before and raises it after.' },
    { es: 'OE (activo en bajo) y SRCLR (borra el registro al bajar) quedan sin conectar, que es lo mismo que OE en 0 y SRCLR en 1. Q7S es el bit que sale del final, para encadenar otro registro.', en: 'OE (active low) and SRCLR (clears the register when it goes low) are left unconnected, which counts as OE low and SRCLR high. Q7S is the bit that falls off the end, to chain another register.' },
  ],
  'ex-stepper': [
    { es: 'Un motor paso a paso 28BYJ-48 con su driver ULN2003: cada entrada (IN1 a IN4, en D8 a D11) alimenta una bobina del motor.', en: 'A 28BYJ-48 stepper motor with its ULN2003 driver: each input (IN1 to IN4, on D8 to D11) powers one coil of the motor.' },
    { es: 'El eje no gira libre como el de un servo: avanza un paso cada vez que el campo pasa a la bobina siguiente. Con una bobina y después dos (medio paso) son 4096 pasos por vuelta.', en: 'The shaft does not turn freely like a servo: it moves one step each time the field goes to the next coil. With one coil and then two (a half step) it takes 4096 steps for a turn.' },
    { es: 'El programa recorre la tabla de ocho patrones, uno por milisegundo: hacia adelante da una vuelta en 4 segundos, espera, y vuelve por la tabla al revés.', en: 'The sketch walks through the table of eight patterns, one per millisecond: forward it makes a turn in 4 seconds, waits, and goes back through the table the other way.' },
    { es: 'El número bajo el eje cuenta los pasos (negativo si fue hacia atrás). Mirá IN1 a IN4 en el analizador: cada vuelta repite el mismo patrón.', en: 'The number under the shaft counts the steps (negative if it went backwards). Watch IN1 to IN4 on the analyzer: each turn repeats the same pattern.' },
  ],
  'ex-ranger': [
    { es: 'Un sensor de distancia ultrasónico HC-SR04: manda un chirrido que el ojo no oye y mide cuánto tarda en volver el eco. La perilla en su pin DIST es la distancia al objeto, de 2 a 400 cm.', en: 'An HC-SR04 ultrasonic distance sensor: it sends a chirp you cannot hear and measures how long the echo takes to come back. The knob on its DIST pin is the distance to the object, from 2 to 400 cm.' },
    { es: 'El Arduino da un pulso de 10 microsegundos en TRIG (D8). El sensor responde subiendo ECHO (D9) durante un tiempo proporcional a la distancia: 58 microsegundos por centímetro.', en: 'The Arduino gives a 10 microsecond pulse on TRIG (D8). The sensor answers by raising ECHO (D9) for a time proportional to the distance: 58 microseconds for each centimetre.' },
    { es: 'pulseIn mide cuánto dura ese pulso y el programa divide por 58. Escribe la distancia por el monitor serie y prende D13 cuando el objeto está a menos de 30 cm.', en: 'pulseIn measures how long that pulse lasts and the sketch divides by 58. It writes the distance on the serial monitor and turns on D13 when the object is closer than 30 cm.' },
    { es: 'Mirá la sonda ECHO en el analizador mientras girás la perilla: el pulso se ensancha cuanto más lejos está el objeto.', en: 'Watch the ECHO probe on the analyzer while you turn the knob: the pulse gets wider the farther the object is.' },
  ],
  'ex-encoder': [
    { es: 'Un encoder rotativo KY-040, el que tienen las perillas de volumen sin tope: gira sin fin y cada «clic» (una muesca) manda una señal por A y otra por B.', en: 'A KY-040 rotary encoder, the kind in volume knobs with no end stop: it turns endlessly and each click (a detent) sends a signal on A and another on B.' },
    { es: 'A y B son dos ondas cuadradas desfasadas un cuarto de vuelta: si A cae primero giró hacia la derecha, y si cae primero B, hacia la izquierda. Mirá las dos sondas en el analizador.', en: 'A and B are two square waves a quarter of a turn apart: if A falls first it turned clockwise, and if B falls first, counter clockwise. Watch the two probes on the analyzer.' },
    { es: 'Para girarlo hacé clic en la mitad derecha del aro (a la derecha) o en la izquierda (hacia atrás), o usá la rueda del mouse sobre la pieza. Mantené apretado el centro para el pulsador SW.', en: 'To turn it, click on the right half of the ring (clockwise) or the left half (back), or use the mouse wheel over the part. Hold down the centre for the push switch SW.' },
    { es: 'El programa mira A y B todo el tiempo y busca cada cambio en una tabla: +1 o -1 por cada cuarto de clic, y cada cuatro cuartos suma una posición. D13 sigue al pulsador.', en: 'The sketch watches A and B all the time and looks up each change in a table: +1 or -1 for each quarter of a click, and every four quarters add one position. D13 follows the push switch.' },
  ],
  'ex-keypad': [
    { es: 'Un teclado matricial de 16 teclas con solo 8 cables: cada tecla es un interruptor entre una fila y una columna, y el Arduino averigua cuál está apretada.', en: 'A 16-key matrix keypad with only 8 wires: each key is a switch between a row and a column, and the Arduino works out which one is held down.' },
    { es: 'El programa baja una columna por vez (D2 a D5, que dejan de ser salida apenas se miran) y mira las cuatro filas (D6 a D9, con resistencia interna): la fila que baja es la de la tecla apretada.', en: 'The sketch pulls one column low at a time (D2 to D5, which stop being outputs as soon as they are scanned) and looks at the four rows (D6 to D9, with pull-ups): the row that goes low is the one of the held key.' },
    { es: 'Una columna que es entrada no tira nada hacia abajo: por eso el programa suelta cada columna con pinMode(INPUT) después de mirarla. Sin eso, todas las teclas parecerían apretadas.', en: 'A column that is an input pulls nothing down: that is why the sketch lets go of each column with pinMode(INPUT) after looking at it. Without that, every key would seem to be held.' },
    { es: 'Mantené apretada una tecla con el mouse: el monitor serie escribe cuál es y D13 se prende. Mirá en el analizador cómo la fila R1 baja solo mientras C1 está baja.', en: 'Hold a key down with the mouse: the serial monitor writes which one it is and D13 turns on. Watch on the analyzer how row R1 goes low only while C1 is low.' },
  ],
  'ex-dht11': [
    { es: 'Un sensor DHT11 de temperatura y humedad: da las dos medidas por un solo cable (DATA, en D2), que el Arduino y el sensor usan por turnos.', en: 'A DHT11 temperature and humidity sensor: it gives both readings over a single wire (DATA, on D2), which the Arduino and the sensor use in turns.' },
    { es: 'La biblioteca DHT baja DATA 20 ms para pedir una medida y la suelta. El sensor contesta tirando de la línea: un pulso de aviso y luego 40 bits, cada uno un pulso alto corto (0) o largo (1).', en: 'The DHT library pulls DATA low for 20 ms to ask for a reading and lets go. The sensor answers by pulling the line: a warning pulse and then 40 bits, each one a short high pulse (0) or a long one (1).' },
    { es: 'Los bits son la humedad, la temperatura y una suma de control. Mirá la sonda en DATA: el pedido, la respuesta y los 40 pulsos van uno detrás del otro cada dos segundos.', en: 'The bits are the humidity, the temperature and a checksum. Watch the probe on DATA: the request, the answer and the 40 pulses come one after the other every two seconds.' },
    { es: 'Las perillas T y H son la temperatura (0 a 50 °C) y la humedad (20 a 90 %) que mide el sensor. El programa las escribe por el monitor serie y D13 se prende arriba de 30 grados.', en: 'The knobs T and H are the temperature (0 to 50 °C) and the humidity (20 to 90 %) the sensor measures. The sketch writes them on the serial monitor and D13 turns on above 30 degrees.' },
  ],
  'ex-oled-gray': [
    { es: 'Una pantalla OLED SSD1327 de 128×128 puntos en 16 grises, en el bus I²C del Arduino (SDA en A4, SCL en A5). Cada punto usa 4 bits, de 0 (negro) a 15 (blanco), y un byte guarda dos puntos.', en: 'An SSD1327 OLED screen of 128×128 dots in 16 grays, on the I²C bus of the Arduino (SDA on A4, SCL on A5). Each dot takes 4 bits, from 0 (black) to 15 (white), and a byte holds two dots.' },
    { es: 'La imagen entera son 8 KB, más memoria que la del Uno: el programa calcula cada par de puntos justo antes de mandarlo, fila por fila, sin guardar la imagen.', en: 'The whole picture is 8 KB, more memory than the Uno has: the sketch works out each pair of dots just before sending it, row by row, without keeping the picture.' },
    { es: 'Arriba, dieciséis barras, una por cada nivel de gris, y una rampa en diagonal; abajo, un disco que se apaga hacia los bordes. El programa sube y baja el contraste (comando 0x81): la pantalla «respira».', en: 'At the top, sixteen bars, one for each level of gray, and a diagonal ramp; below, a disc that fades towards its edges. The sketch raises and lowers the contrast (command 0x81): the screen "breathes".' },
  ],
  'ex-breakout': [
    { es: 'Una consola de juegos con un Arduino Uno: un Breakout (rompe ladrillos) en la pantalla OLED. Se juega con el control: las flechas ← y → mueven la paleta, la barra espaciadora (A) suelta la pelota, X (B) la mueve más rápido y Enter (Start) pausa. También con el mouse. Por dentro el control es un teclado matricial de 4×4 con otro dibujo.', en: 'A game console on an Arduino Uno: a Breakout (brick breaker) on the OLED screen. It is played with the game pad: the arrows ← and → move the paddle, the space bar (A) releases the ball, X (B) moves it faster and Enter (Start) pauses. The mouse works too. Inside, the pad is a 4×4 matrix keypad with another drawing.' },
    { es: 'La imagen vive en un buffer de 1 KB (la mitad de la memoria del Uno). El programa solo manda por I²C los bytes que cambiaron, y por eso el bus de 100 kHz alcanza para jugar.', en: 'The picture lives in a 1 KB buffer (half the memory of the Uno). The sketch only sends the bytes that changed over I²C, which is why the 100 kHz bus is fast enough to play.' },
    { es: 'Tres luces muestran las vidas que quedan, el dígito hexadecimal es el nivel (la pelota va más rápido en cada uno) y el buzzer suena con cada rebote.', en: 'Three lights show the lives left, the hex digit is the level (the ball gets faster on each one) and the buzzer sounds at every bounce.' },
    { es: 'Ideas: agregá un puntaje con un display de 7 segmentos, un pote para mover la paleta, un segundo jugador, o cambiá la pantalla por una de otro tamaño. Doom no entra en un ATmega328P (32 KB de programa, 2 KB de memoria), pero juegos como este sí.', en: 'Ideas: add a score on a 7-segment display, a knob to move the paddle, a second player, or swap the screen for another size. Doom does not fit an ATmega328P (32 KB of program, 2 KB of memory), but games like this one do.' },
  ],
  'ex-oled-pixels': [
    { es: 'Cada punto de la pantalla se puede encender o apagar por separado: la OLED tiene 128×64 puntos y una memoria con un bit por cada uno.', en: 'Every dot of the screen can be turned on or off on its own: the OLED has 128×64 dots and a memory with one bit for each.' },
    { es: 'El programa guarda la imagen en un arreglo (buffer) y setPixel(x, y) cambia un bit y manda solo el byte que lo contiene: 8 puntos de una columna.', en: 'The sketch keeps the picture in an array (a buffer) and setPixel(x, y) changes one bit and sends only the byte that holds it: 8 dots of one column.' },
    { es: 'Dibuja un marco, una onda y un punto que rebota. Para mover el punto apaga el viejo y enciende el nuevo.', en: 'It draws a frame, a wave and a dot that bounces. To move the dot it turns the old one off and the new one on.' },
    { es: 'En el analizador se ven los bytes viajando por SDA y SCL: son muchos mensajes cortos, uno por punto.', en: 'The analyzer shows the bytes travelling on SDA and SCL: many short messages, one for each dot.' },
  ],
  'ex-oled-scroll': [
    { es: 'La pantalla OLED sabe desplazar la imagen sola: el programa la dibuja una vez (un marco, una onda y un bloque) y después solo le manda comandos; no vuelve a mandar ni un punto.', en: 'The OLED screen can scroll the picture by itself: the sketch draws it once (a frame, a wave and a block) and then only sends commands; it never sends another dot.' },
    { es: 'Cada 4 segundos cambia de desplazamiento: 0x26 a la derecha, 0x27 a la izquierda, 0x29 y 0x2A en diagonal (derecha o izquierda y un punto hacia arriba por paso). 0x2F lo arranca y 0x2E lo detiene.', en: 'Every 4 seconds it changes the scroll: 0x26 to the right, 0x27 to the left, 0x29 and 0x2A diagonal (right or left and one dot up at each step). 0x2F starts it and 0x2E stops it.' },
    { es: 'Al final se detiene: la imagen queda donde el desplazamiento la dejó, porque los puntos de la memoria nunca se movieron.', en: 'At the end it stops: the picture stays where the scroll left it, because the dots of the memory never moved.' },
  ],
  'ex-oled-64x48': [
    { es: 'La pantalla OLED más chica: 64×48 puntos (el módulo de 0,66"). Se elige en la barra con «Pantalla».', en: 'The smallest OLED screen: 64×48 dots (the 0.66" module). It is chosen in the bar with "Screen".' },
    { es: 'Su controlador tiene 128 columnas de memoria pero la pantalla muestra solo las 64 del medio: las columnas 32 a 95. Por eso el programa suma 32 (OFFSET) a cada columna antes de mandarla.', en: 'Its controller has 128 columns of memory but the screen shows only the middle 64: columns 32 to 95. That is why the sketch adds 32 (OFFSET) to every column before sending it.' },
    { es: 'Tiene 6 páginas de 8 filas. El programa dibuja un marco, una onda y un punto que rebota; si se le quita el OFFSET, el dibujo desaparece de la vista.', en: 'It has 6 pages of 8 rows. The sketch draws a frame, a wave and a bouncing dot; without the OFFSET the drawing would fall out of sight.' },
  ],
  'ex-oled-sh1106': [
    { es: 'Una pantalla con el controlador SH1106 (se elige en la barra con «Pantalla»): parece una SSD1306 pero guarda 132 columnas y muestra desde la tercera.', en: 'A screen with the SH1106 controller (chosen in the bar with "Screen"): it looks like an SSD1306 but keeps 132 columns and shows from the third one.' },
    { es: 'El programa suma 2 (OFFSET) a cada columna. Con un programa de SSD1306 sin ese ajuste, la imagen se vería corrida dos puntos, como en los módulos reales.', en: 'The sketch adds 2 (OFFSET) to every column. With an SSD1306 sketch without that adjustment, the picture would look shifted by two dots, as on real modules.' },
    { es: 'Solo entiende el modo de página (no tiene el comando 0x20) y no tiene los comandos de desplazamiento automático.', en: 'It only understands the page mode (it has no command 0x20) and has no automatic scrolling commands.' },
  ],
  'ex-oled-small': [
    { es: 'La pantalla OLED chica: 128×32 puntos, la mitad de alto que la común. Se elige en la barra con «Pantalla».', en: 'The small OLED screen: 128×32 dots, half the height of the usual one. It is chosen in the bar with "Screen".' },
    { es: 'Tiene 4 páginas de 8 filas en vez de 8, así que su memoria es la mitad: el buffer del programa es de 128×4 bytes y las filas van de 0 a 31.', en: 'It has 4 pages of 8 rows instead of 8, so its memory is half: the sketch buffer is 128×4 bytes and the rows go from 0 to 31.' },
    { es: 'Es el mismo programa de los puntos sueltos con otras medidas: un marco, una onda y un punto que rebota. Lo que se escriba en una página que no existe, la pantalla lo ignora.', en: 'It is the sketch of the single dots with other measures: a frame, a wave and a bouncing dot. What is written to a page that does not exist, the screen ignores.' },
  ],
  'ex-eeprom': [
    { es: 'Una memoria EEPROM de 32 kB (25LC256) en el bus SPI del Arduino: CS en el pin 10, SCK en el 13 y SI (MOSI) en el 11. Lo que contesta (SO, pin 12) vuelve solo al chip.', en: 'A 32 kB EEPROM (25LC256) on the SPI bus of the Arduino: CS on pin 10, SCK on 13 and SI (MOSI) on 11. What it answers (SO, pin 12) goes back to the chip by itself.' },
    { es: 'SPI usa un cable de selección (CS) por dispositivo: solo contesta el que lo tiene en bajo. Cada byte que sale por MOSI trae otro de vuelta por MISO.', en: 'SPI uses one select wire (CS) per device: only the one with it low answers. Every byte shifted out on MOSI brings another one back on MISO.' },
    { es: 'Para escribir hay que mandar antes WREN (0x06); después WRITE (0x02) con la dirección de 16 bits y los datos. Para leer, READ (0x03) y la dirección.', en: 'To write you first send WREN (0x06); then WRITE (0x02) with the 16-bit address and the data. To read, READ (0x03) and the address.' },
    { es: 'Una vez por segundo el programa guarda otro texto («MICRO LAB» y «HELLO SPI», por turnos) y lo lee de vuelta por el monitor serie; la pieza muestra sus primeros 8 bytes, que cambian.', en: 'Once a second the sketch stores another text ("MICRO LAB" and "HELLO SPI" in turns) and reads it back to the serial monitor; the part shows its first 8 bytes, which change.' },
  ],
  'ex-pico-eeprom': [
    { es: 'La misma memoria EEPROM en una Raspberry Pi Pico: SCK en GP18, SI (MOSI) en GP19 y CS en GP17. Son los pines por defecto de SPI en la Pico.', en: 'The same EEPROM on a Raspberry Pi Pico: SCK on GP18, SI (MOSI) on GP19 and CS on GP17. These are the default SPI pins on the Pico.' },
    { es: 'El programa casi no cambia respecto del Arduino: solo el pin de CS.', en: 'The sketch hardly changes from the Arduino one: only the CS pin.' },
  ],
  'ex-seg7': [
    { es: 'Dos displays de 7 segmentos: siete barritas que se prenden por separado y, juntas, dibujan los dígitos.', en: 'Two seven-segment displays: seven bars that light separately and, together, draw the digits.' },
    { es: 'El de la izquierda se maneja a mano: cada interruptor prende un segmento. Probá armar un 0, un 1 o una E.', en: 'The left one is driven by hand: each switch lights one segment. Try making a 0, a 1 or an E.' },
    { es: 'El de la derecha usa constantes: «alto» siempre vale 1 y «bajo» siempre vale 0, así que muestra un 2 que no cambia.', en: 'The right one uses constants: "high" is always 1 and "low" always 0, so it shows a 2 that never changes.' },
  ],
  'ex-ring': [
    { es: 'Tres NOT en círculo: cada una invierte lo que le manda la anterior, y la última vuelve a la primera.', en: 'Three NOTs in a circle: each inverts what the previous one sends, and the last goes back to the first.' },
    { es: 'Nunca se asienta: cuando una cambia, la siguiente cambia un instante después. Eso es un oscilador, un reloj hecho solo con compuertas.', en: 'It never settles: when one changes, the next changes a moment later. That is an oscillator, a clock made of gates alone.' },
    { es: 'Cada compuerta tarda 1 ms en responder (lo dice el cartel debajo). Tres compuertas, dos cambios por vuelta: la onda dura 6 ms.', en: 'Each gate takes 1 ms to answer (the label under it says so). Three gates, two changes per turn: the wave lasts 6 ms.' },
    { es: 'Probá seleccionar una NOT y cambiar su «Retardo (ms)»: la onda se hace más lenta o más rápida. Sin retardo no tendría tiempo de cambiar y no oscilaría.', en: 'Try selecting a NOT and changing its "Delay (ms)": the wave gets slower or faster. With no delay it would have no time to change and would not oscillate.' },
  ],
  'ex-pico-fade': [
    { es: 'Una Raspberry Pi Pico que sube y baja el brillo de un LED en GP16 con analogWrite.', en: 'A Raspberry Pi Pico that raises and lowers the brightness of an LED on GP16 with analogWrite.' },
    { es: 'Es PWM: el pin se prende y apaga muy rápido y el LED muestra el promedio. La Pico tiene un bloque de hardware que lo hace solo.', en: 'It is PWM: the pin switches on and off very fast and the LED shows the average. The Pico has a hardware block that does it by itself.' },
  ],
  'ex-pico-thermo': [
    { es: 'El mismo sensor de temperatura LM75 en una Raspberry Pi Pico: SDA en GP4 y SCL en GP5. La perilla en T es el calor.', en: 'The same LM75 temperature sensor on a Raspberry Pi Pico: SDA on GP4 and SCL on GP5. The knob on T is the heat.' },
    { es: 'El programa pregunta el registro 0 y lee dos bytes; escribe la temperatura por USB serie (abrí el monitor) y prende el LED de la placa desde los 30 grados.', en: 'The sketch asks for register 0 and reads two bytes; it writes the temperature on USB serial (open the monitor) and turns on the board light from 30 degrees up.' },
  ],
  'ex-pico-rtc': [
    { es: 'El reloj DS1307 en una Raspberry Pi Pico: SDA en GP4 y SCL en GP5.', en: 'The DS1307 clock on a Raspberry Pi Pico: SDA on GP4 and SCL on GP5.' },
    { es: 'El programa escribe 28 de febrero de 2024, 23:59:50, y lee la hora y la fecha cada segundo por USB serie (abrí el monitor).', en: 'The sketch writes 28 February 2024, 23:59:50, and reads the time and date every second over USB serial (open the monitor).' },
    { es: 'A medianoche la fecha pasa al 29: 2024 es bisiesto y el reloj lo sabe.', en: 'At midnight the date goes to the 29th: 2024 is a leap year and the clock knows it.' },
  ],
  'ex-pico-oled': [
    { es: 'La misma pantalla OLED en una Raspberry Pi Pico: SDA en GP4 y SCL en GP5, que es lo que usa Wire por defecto en la Pico.', en: 'The same OLED screen on a Raspberry Pi Pico: SDA on GP4 and SCL on GP5, which is what Wire uses by default on the Pico.' },
    { es: 'El programa es el mismo que el del Arduino: cambia el chip, no el código que habla con la pantalla.', en: 'The sketch is the same as the Arduino one: the chip changes, not the code that talks to the screen.' },
  ],
  'ex-pico-oled-gray': [
    { es: 'La pantalla OLED SSD1327 de 16 grises en una Raspberry Pi Pico (SDA en GP4, SCL en GP5), manejada con las librerías Adafruit SSD1327 y Adafruit GFX.', en: 'The 16-gray SSD1327 OLED screen on a Raspberry Pi Pico (SDA on GP4, SCL on GP5), driven with the Adafruit SSD1327 and Adafruit GFX libraries.' },
    { es: 'begin() empieza preguntando si la pantalla está: una escritura vacía en el bus, que la Pico hace a mano sobre los pines SDA y SCL. El simulador la reconoce y la pantalla contesta.', en: 'begin() starts by asking whether the screen is there: an empty write on the bus, which the Pico does by hand on the SDA and SCL pins. The simulator recognises it and the screen answers.' },
    { es: 'Arriba, dieciséis barras, una por nivel de gris, una rampa en diagonal, un disco y un texto; después el contraste sube y baja.', en: 'At the top, sixteen bars, one for each gray level, a diagonal ramp, a disc and some text; then the contrast goes down and up.' },
  ],
  'ex-pico-scan': [
    { es: 'Un buscador de I²C: el programa prueba las direcciones de 1 a 126 con una escritura vacía y muestra las que contestan en la pantalla y en el monitor serie. Repite cada dos segundos.', en: 'An I²C scanner: the sketch tries the addresses from 1 to 126 with an empty write and shows the ones that answer on the screen and on the serial monitor. It does it again every two seconds.' },
    { es: 'Hay tres dispositivos en el bus: la pantalla (0x3C), el sensor de temperatura (0x48) y el reloj (0x68). Quitá uno y deja de aparecer; sin la pantalla, la lista sigue en el monitor. El nombre es una suposición: el bus solo dice que alguien contestó.', en: 'There are three devices on the bus: the screen (0x3C), the temperature sensor (0x48) and the clock (0x68). Remove one and it stops showing up; without the screen, the list is still on the monitor. The name is a guess: the bus only says that something answered.' },
  ],
  'ex-pico-oled-spi': [
    { es: 'Una pantalla OLED por SPI en una Raspberry Pi Pico: CS en GP17, SCK en GP18, MOSI en GP19, DC en GP20 y RES en GP21.', en: 'An OLED screen on SPI on a Raspberry Pi Pico: CS on GP17, SCK on GP18, MOSI on GP19, DC on GP20 and RES on GP21.' },
    { es: 'El programa baja RES un momento para reiniciar la pantalla, y manda comandos (DC bajo) y dibujo (DC alto) con SPI.beginTransaction.', en: 'The sketch pulls RES low for a moment to reset the screen, and sends commands (DC low) and picture data (DC high) with SPI.beginTransaction.' },
  ],
  'ex-lcd': [
    { es: 'Una pantalla de 16×2 caracteres manejada con la librería LiquidCrystal: usa los pines 8 a 13 (RS, E y D4 a D7).', en: 'A 16×2 character screen driven with the LiquidCrystal library: it uses pins 8 to 13 (RS, E and D4 to D7).' },
    { es: 'Escribe un mensaje arriba y los segundos desde que arrancó la placa abajo.', en: 'It writes a message on top and the seconds since the board started below.' },
  ],
};

/** A sentence cut into lines no longer than `max` letters. */
export function wrapText(text: string, max: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && line.length + word.length + 1 > max) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

/** How many letters a line of a note holds: a note that points is narrow, the rest read like a paragraph. */
export const NOTE_WIDTH = 100;
export const CALLOUT_WIDTH = 30;

/** The height of a note of `lines` lines, in steps of the grid (20). */
export const noteHeight = (lines: number) => Math.ceil((lines * 17 + 16) / 20) * 20;

/** The parts and the shift that put the notes of example `id` in a column above everything else. */
export function applyNotes(defs: ChipDef[]): void {
  for (const def of defs) {
    const notes = NOTES[def.id];
    if (!notes) continue;
    // Each note is as tall as the longer of its two languages needs.
    const heights = notes.map((text) => noteHeight(Math.max(wrapText(text.es, NOTE_WIDTH).length, wrapText(text.en, NOTE_WIDTH).length)));
    const top = 20 + heights.reduce((sum, h) => sum + h + 10, 0) + 20;
    for (const part of def.circuit.parts) part.y += top;
    let y = 20;
    notes.forEach((_, i) => {
      def.circuit.parts.push({ id: `note-${i}`, type: 'note', x: 60, y, label: `note:${def.id}:${i}` } as Part);
      y += heights[i] + 10;
    });
  }
}

/** The text a note or a frame shows: a lookup for the examples' notes, and the label as written for the others. */
export function noteText(label: string | undefined, language: 'es' | 'en'): string {
  const match = /^(note|callout|frame):([^:]+):(\d+)$/.exec(label ?? '');
  if (!match) return label ?? '';
  const [, kind, id, n] = match;
  const text = kind === 'note' ? NOTES[id]?.[Number(n)] : kind === 'callout' ? CALLOUTS[id]?.[Number(n)]?.text : GROUPS[id]?.[Number(n)]?.title;
  return text?.[language] ?? '';
}
