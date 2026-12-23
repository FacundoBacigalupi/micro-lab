import type { Text } from './challenges';

/**
 * What the examples explain beside their parts, in both languages. A `Callout` is a note with an arrow to the part
 * (or to one pin, as `part:PIN`) that it explains; a `Group` is a frame with a title around some parts. Neither
 * carries a position: `annotate` (in the interface code, which knows the sizes of the parts) puts each one where
 * there is room. They are for someone who knows nothing: they say what each thing is and what it does.
 */
export interface Callout {
  text: Text;
  target: string;
  /** Where to put the note, around the part: the first free spot on that side is used. */
  side?: 'top' | 'bottom' | 'left' | 'right';
}

export interface Group {
  title: Text;
  parts: string[];
}

type Side = Callout['side'];
const c = (target: string, es: string, en: string, side?: Side): Callout => ({ target, text: { es, en }, side });
const g = (es: string, en: string, parts: string[]): Group => ({ title: { es, en }, parts });

export const CALLOUTS: Record<string, Callout[]> = {
  'ex-half-adder': [
    c('A', 'Interruptor: una entrada. Un clic lo prende (1) o lo apaga (0).', 'Switch: an input. A click turns it on (1) or off (0).', 'top'),
    c('B', 'Otro interruptor: el segundo bit que se suma.', 'Another switch: the second bit to add.', 'bottom'),
    c('x', 'XOR: da 1 solo si A y B son distintos. Es el dígito de la suma.', 'XOR: gives 1 only if A and B differ. It is the digit of the sum.', 'top'),
    c('a', 'AND: da 1 solo si A y B valen 1. Es el acarreo, lo que «me llevo».', 'AND: gives 1 only if A and B are both 1. It is the carry, what you "carry over".', 'bottom'),
    c('S', 'Luz de la suma: prendida es 1, apagada es 0.', 'Sum light: on is 1, off is 0.', 'top'),
    c('C', 'Luz del acarreo: se prende solo con 1 + 1.', 'Carry light: it turns on only with 1 + 1.', 'bottom'),
  ],
  'ex-full-adder': [
    c('Cin', 'Acarreo de entrada: lo que viene de la columna de la derecha.', 'Carry in: what comes from the column to the right.', 'bottom'),
    c('h1', 'Un medio sumador adentro de una caja. Doble clic para entrar y verlo.', 'A half adder inside a box. Double click to go in and see it.', 'top'),
    c('h2', 'El segundo medio sumador le suma el acarreo de entrada.', 'The second half adder adds the carry in.', 'bottom'),
    c('o', 'OR: si cualquiera de los dos sumadores se lleva uno, hay acarreo.', 'OR: if either adder carries one, there is a carry.', 'top'),
    c('S', 'Dígito de la suma.', 'Digit of the sum.', 'top'),
    c('Cout', 'Acarreo de salida: va a la columna de la izquierda.', 'Carry out: goes to the column on the left.', 'bottom'),
  ],
  'ex-adder-4': [
    c('A0', 'A0 es el bit más chico del primer número: vale 1.', 'A0 is the smallest bit of the first number: it is worth 1.', 'left'),
    c('A3', 'A3 es el bit más grande: vale 8. Cada uno vale el doble del anterior.', 'A3 is the biggest bit: it is worth 8. Each is worth twice the one before.', 'left'),
    c('B0', 'B0 a B3 forman el segundo número, igual que A.', 'B0 to B3 make the second number, just like A.', 'left'),
    c('Cin', 'Acarreo de entrada de la primera columna: dejalo en 0 para sumar normal.', 'Carry in of the first column: leave it at 0 to add normally.', 'right'),
    c('f0', 'Un sumador completo (una columna de la suma). Doble clic para ver adentro.', 'A full adder (one column of the sum). Double click to look inside.', 'right'),
    c('f2', 'El acarreo de cada columna entra en la siguiente, como al sumar en papel.', 'The carry of each column goes into the next, as when adding on paper.', 'right'),
    c('S0', 'Resultado: S0 vale 1, S1 vale 2, S2 vale 4 y S3 vale 8. Sumá las luces prendidas.', 'Result: S0 is worth 1, S1 is 2, S2 is 4 and S3 is 8. Add up the lit lights.', 'right'),
    c('Cout', 'Se prende si la suma no entra en 4 bits (más de 15).', 'Turns on if the sum does not fit in 4 bits (more than 15).', 'right'),
  ],
  'ex-sr-latch': [
    c('S', 'Botón S (set): mientras lo apretás, Q se prende. Al soltarlo, Q recuerda.', 'Button S (set): while you press it, Q turns on. When released, Q remembers.', 'top'),
    c('R', 'Botón R (reset): apaga Q. No aprietes S y R juntos.', 'Button R (reset): turns Q off. Do not press S and R together.', 'bottom'),
    c('q', 'Dos NOR que se miran: la salida de cada una entra en la otra. Eso es lo que recuerda.', 'Two NORs that look at each other: the output of each goes into the other. That is what remembers.', 'top'),
    c('Q', 'Q: el bit guardado.', 'Q: the stored bit.', 'top'),
    c('!Q', '!Q: siempre es lo contrario de Q.', '!Q: always the opposite of Q.', 'bottom'),
  ],
  'ex-d-latch': [
    c('D', 'D (dato): el bit que se quiere guardar.', 'D (data): the bit you want to store.', 'top'),
    c('E', 'E (enable): con E prendido el latch copia D; apagado, se queda con lo último.', 'E (enable): with E on the latch copies D; off, it keeps the last value.', 'bottom'),
    c('s', 'Estas dos NAND dejan pasar D solo cuando E está prendido.', 'These two NANDs let D through only when E is on.', 'top'),
    c('q', 'Estas dos NAND forman la memoria: se mantienen una a la otra.', 'These two NANDs make the memory: they hold each other.', 'bottom'),
    c('Q', 'Q: lo guardado.', 'Q: what is stored.', 'top'),
  ],
  'ex-d-flip-flop': [
    c('D', 'D: el bit que se quiere guardar.', 'D: the bit you want to store.', 'top'),
    c('CLK', 'CLK (reloj): el bit se guarda en el instante en que CLK sube de 0 a 1.', 'CLK (clock): the bit is stored the instant CLK goes up from 0 to 1.', 'bottom'),
    c('n', 'NOT: le da al primer latch el reloj al revés.', 'NOT: gives the first latch the clock upside down.', 'top'),
    c('master', 'Latch maestro: está abierto mientras CLK vale 0 y sigue a D.', 'Master latch: open while CLK is 0, it follows D.', 'top'),
    c('slave', 'Latch esclavo: se abre cuando CLK vale 1 y toma lo del maestro.', 'Slave latch: opens when CLK is 1 and takes what the master has.', 'bottom'),
    c('Q', 'Q cambia una sola vez por pulso de reloj.', 'Q changes only once per clock pulse.', 'top'),
  ],
  'ex-register-4': [
    c('D0', 'D0 a D3: el número de 4 bits que se quiere guardar.', 'D0 to D3: the 4-bit number you want to store.', 'left'),
    c('CLK', 'CLK: subí el interruptor para guardar todo el número de una vez.', 'CLK: raise the switch to store the whole number at once.', 'right'),
    c('f1', 'Un flip-flop guarda un bit. Cuatro juntos guardan un número.', 'A flip-flop stores one bit. Four together store a number.', 'right'),
    c('Q0', 'Q0 a Q3: lo guardado. No cambia hasta el próximo pulso.', 'Q0 to Q3: what is stored. It does not change until the next pulse.', 'right'),
  ],
  'ex-shift-4': [
    c('IN', 'IN: el bit que entra por la izquierda.', 'IN: the bit that enters from the left.', 'top'),
    c('CLK', 'CLK: cada vez que lo apretás, todos los bits se corren un lugar.', 'CLK: every time you press it, all the bits move one place.', 'bottom'),
    c('f1', 'Cada flip-flop copia lo que tenía el de su izquierda.', 'Each flip-flop copies what the one to its left had.', 'bottom'),
    c('Q3', 'El último: el bit que entró hace 4 pulsos sale por aquí.', 'The last one: the bit that went in 4 pulses ago comes out here.', 'bottom'),
  ],
  'ex-counter-4': [
    c('CLK', 'Reloj automático: sube y baja solo. Su velocidad se cambia arriba, en la barra.', 'Automatic clock: it goes up and down by itself. Its speed is set at the top, in the bar.', 'top'),
    c('f0', 'Cada flip-flop invierte su salida en cada pulso: así divide la frecuencia a la mitad.', 'Each flip-flop flips its output on every pulse: that halves the frequency.', 'right'),
    c('Q0', 'Q0 es el bit que más cambia (vale 1). Q3 cambia poco (vale 8).', 'Q0 is the bit that changes most (worth 1). Q3 changes least (worth 8).', 'right'),
    c('shown', 'Un registro copia la cuenta cuando ya se asentó, para que el display no parpadee.', 'A register copies the count once it has settled, so the display does not flicker.', 'top'),
    c('hex', 'Display hexadecimal: muestra la cuenta como un dígito (0 a F).', 'Hexadecimal display: shows the count as one digit (0 to F).', 'top'),
  ],
  'ex-waves': [
    c('CLK', 'El reloj: sube y baja siempre al mismo ritmo.', 'The clock: it always goes up and down at the same pace.', 'top'),
    c('f0', 'Tres flip-flops que dividen por dos, uno tras otro.', 'Three flip-flops that divide by two, one after another.', 'right'),
    c('reloj', 'Una sonda mira el cable al que está conectada y dibuja su onda en el analizador.', 'A probe watches the wire it is connected to and draws its wave in the analyzer.', 'right'),
    c('Q2', 'Esta onda es 4 veces más lenta que la del reloj.', 'This wave is 4 times slower than the clock.', 'right'),
  ],
  'ex-mux-4': [
    c('I0', 'I0 a I3: las cuatro entradas de datos, de donde se elige una.', 'I0 to I3: the four data inputs, from which one is chosen.', 'left'),
    c('S0', 'S0 y S1 son el selector: el número (0 a 3) de la entrada elegida.', 'S0 and S1 are the selector: the number (0 to 3) of the chosen input.', 'left'),
    c('n0', 'NOT: da el selector al revés, para reconocer las combinaciones.', 'NOT: gives the selector upside down, to recognise the combinations.', 'top'),
    c('s0', 'Esta AND vale 1 solo si el selector es 0. Cada una reconoce un número.', 'This AND is 1 only if the selector is 0. Each one recognises a number.', 'top'),
    c('a0', 'Esta AND deja pasar I0 solo si su número está elegido.', 'This AND lets I0 through only if its number is chosen.', 'top'),
    c('o', 'Las OR juntan las cuatro vías en una: solo una está viva.', 'The ORs gather the four paths into one: only one is alive.', 'top'),
    c('Y', 'Y: la entrada que se eligió.', 'Y: the input that was chosen.', 'top'),
  ],
  'ex-decoder-2': [
    c('A0', 'A0 y A1 forman un número de 2 bits (0 a 3).', 'A0 and A1 make a 2-bit number (0 to 3).', 'left'),
    c('n0', 'NOT: da el bit al revés para reconocer los ceros.', 'NOT: gives the bit upside down to recognise the zeros.', 'top'),
    c('d3', 'Esta AND solo vale 1 cuando A0 y A1 valen 1 (el número 3).', 'This AND is 1 only when A0 and A1 are 1 (number 3).', 'bottom'),
    c('Y0', 'Una sola luz se prende: la del número que armaste.', 'Only one light turns on: the one for the number you made.', 'right'),
  ],
  'ex-ram-4': [
    c('A0', 'A0 y A1: la dirección, es decir, cuál de las 4 celdas se usa.', 'A0 and A1: the address, that is, which of the 4 cells is used.', 'left'),
    c('D', 'D: el dato que se quiere guardar (0 o 1).', 'D: the data to store (0 or 1).', 'left'),
    c('WE', 'WE (write enable): con WE prendido se escribe; apagado, solo se lee.', 'WE (write enable): with WE on it writes; off, it only reads.', 'left'),
    c('dec', 'El decodificador prende una sola línea: la de la celda elegida.', 'The decoder turns on a single line: the one of the chosen cell.', 'top'),
    c('w0', 'Cada AND deja pasar WE solo a la celda elegida.', 'Each AND lets WE through only to the chosen cell.', 'top'),
    c('c0', 'Una celda: un latch D que guarda un bit.', 'One cell: a D latch that stores one bit.', 'top'),
    c('mux', 'El multiplexor lee: deja pasar la celda de la dirección.', 'The multiplexer reads: it lets the cell at the address through.', 'top'),
    c('Q', 'Q: lo que hay guardado en la dirección elegida.', 'Q: what is stored at the chosen address.', 'top'),
  ],
  'ex-alu-bit': [
    c('A', 'A y B: los dos bits con los que se opera.', 'A and B: the two bits to operate on.', 'left'),
    c('OP0', 'OP0 y OP1 eligen la operación: 00 suma, 01 resta, 10 AND, 11 OR.', 'OP0 and OP1 pick the operation: 00 add, 01 subtract, 10 AND, 11 OR.', 'left'),
    c('inv', 'XOR: invierte B cuando OP0 vale 1, para poder restar.', 'XOR: inverts B when OP0 is 1, so it can subtract.', 'top'),
    c('sum', 'Sumador completo: suma o resta, según le llegue.', 'Full adder: adds or subtracts, depending on what it gets.', 'top'),
    c('and', 'Esta AND calcula A y B a la vez.', 'This AND calculates A and B at the same time.', 'bottom'),
    c('mux', 'El multiplexor deja pasar solo el resultado de la operación elegida.', 'The multiplexer lets only the result of the chosen operation through.', 'top'),
    c('Y', 'Y: el resultado.', 'Y: the result.', 'top'),
    c('Cout', 'Cout: el acarreo de la suma.', 'Cout: the carry of the sum.', 'top'),
  ],
  'ex-alu-4': [
    c('A0', 'A0 a A3 y B0 a B3: los dos números de 4 bits.', 'A0 to A3 and B0 to B3: the two 4-bit numbers.', 'left'),
    c('OP0', 'OP0 y OP1: la operación. 00 suma, 01 resta, 10 AND, 11 OR.', 'OP0 and OP1: the operation. 00 add, 01 subtract, 10 AND, 11 OR.', 'top'),
    c('u0', 'Una ALU de 1 bit. Doble clic para ver adentro.', 'A 1-bit ALU. Double click to look inside.', 'right'),
    c('u2', 'El acarreo pasa de un bit al siguiente, como en el sumador.', 'The carry passes from one bit to the next, as in the adder.', 'right'),
    c('Y0', 'Y0 a Y3: el resultado, bit a bit.', 'Y0 to Y3: the result, bit by bit.', 'right'),
    c('hex', 'El resultado como un solo dígito.', 'The result as a single digit.', 'right'),
  ],
  'ex-rom-8': [
    c('A0', 'A0 a A2: la dirección (0 a 7) de la palabra que se quiere leer.', 'A0 to A2: the address (0 to 7) of the word to read.', 'left'),
    c('n0', 'Las NOT dan cada bit al revés, para reconocer cada dirección.', 'The NOTs give each bit upside down, to recognise each address.', 'top'),
    c('l0', 'Cada par de AND reconoce una dirección: solo una vale 1.', 'Each pair of ANDs recognises one address: only one is 1.', 'top'),
    c('op-or0', 'Las OR juntan las palabras que tienen un 1 en ese bit.', 'The ORs gather the words that have a 1 in that bit.', 'top'),
    c('op', 'op: la operación de la palabra (0 cargar, 1 sumar).', 'op: the operation of the word (0 load, 1 add).', 'right'),
    c('D0', 'D0 a D3: el número de la palabra.', 'D0 to D3: the number of the word.', 'right'),
  ],
  'ex-cpu': [
    c('CLK', 'El reloj: marca el ritmo. Cada ciclo es un paso del programa.', 'The clock: it sets the pace. Each cycle is one step of the program.', 'top'),
    c('p0', 'Contador de programa (PC): cuenta qué palabra de la memoria toca.', 'Program counter (PC): counts which word of the memory is next.', 'top'),
    c('rom', 'Memoria de programa: cada palabra dice «cargar» o «sumar» y un número.', 'Program memory: each word says "load" or "add" and a number.', 'top'),
    c('add', 'Sumador de 4 bits: suma el número de la palabra al acumulador.', '4-bit adder: adds the number of the word to the accumulator.', 'top'),
    c('a0', 'Estas AND ponen el acumulador en 0 cuando la operación es «cargar».', 'These ANDs zero the accumulator when the operation is "load".', 'bottom'),
    c('acc', 'Acumulador: un registro que guarda el resultado hasta el próximo ciclo.', 'Accumulator: a register that holds the result until the next cycle.', 'top'),
    c('hex', 'El valor del acumulador como un dígito.', 'The accumulator value as a digit.', 'top'),
    c('PC0', 'PC0 a PC2: en qué palabra va el programa.', 'PC0 to PC2: which word the program is on.', 'right'),
    c('ADD', 'Se prende cuando la palabra actual es «sumar».', 'Turns on when the current word is "add".', 'right'),
  ],
  'ex-cpu-jump': [
    c('s0o1', 'La memoria de programa: cada fila es una palabra (o1 o0 = operación, d3 a d0 = número). Un clic cambia un bit.', 'The program memory: each row is a word (o1 o0 = operation, d3 to d0 = number). A click flips a bit.', 'left'),
    c('w3', 'Estas AND eligen la fila que toca, según el contador de programa.', 'These ANDs pick the row that is next, from the program counter.', 'bottom'),
    c('ro13', 'Las OR juntan las filas: acá sale el bit de operación de la palabra que se lee.', 'The ORs gather the rows: here comes out the operation bit of the word being read.', 'right'),
    c('take', '¿Se cumple el salto? Es una operación «salto» y, si es la condicional, el acumulador no es cero.', 'Is the jump taken? It is a "jump" operation and, for the conditional one, the accumulator is not zero.', 'top'),
    c('n0', 'Elige la próxima dirección: la del salto si se cumple, o la actual más uno.', 'Picks the next address: the jump target if taken, or the current one plus one.', 'top'),
    c('p0', 'Contador de programa: dos flip-flops con la dirección de la palabra que se ejecuta.', 'Program counter: two flip-flops with the address of the word being run.', 'top'),
    c('add', 'Sumador: carga (0 + número), suma (acumulador + número) o deja igual (en un salto).', 'Adder: load (0 + number), add (accumulator + number) or leave it (on a jump).', 'top'),
    c('acc', 'Acumulador: guarda el resultado hasta el próximo ciclo.', 'Accumulator: keeps the result until the next cycle.', 'top'),
    c('hex', 'El valor del acumulador, como un dígito.', 'The value of the accumulator, as a digit.', 'top'),
    c('JUMP', 'Se prende cuando el salto se cumple.', 'Turns on when the jump is taken.', 'right'),
  ],
  'ex-blink': [
    c('u', 'Arduino Uno: un microcontrolador, una computadora chica que corre un programa y maneja sus pines. Clic derecho → Editar código.', 'Arduino Uno: a microcontroller, a small computer that runs a program and drives its pins. Right click → Edit code.', 'left'),
    c('u:D13', 'Pin 13: el programa lo prende y lo apaga. Es una salida.', 'Pin 13: the program turns it on and off. It is an output.', 'right'),
    c('D13', 'LED: se prende cuando el pin 13 está en alto (5 voltios).', 'LED: it lights when pin 13 is high (5 volts).', 'top'),
    c('pin13', 'Sonda: dibuja la onda de este cable en el analizador de abajo.', 'Probe: draws the wave of this wire in the analyzer below.', 'bottom'),
  ],
  'ex-tiny-alternate': [
    c('u', 'ATtiny85: un microcontrolador de 8 patas, de los más chicos. Tiene los pines PB0 a PB4.', 'ATtiny85: an 8-pin microcontroller, one of the smallest. It has pins PB0 to PB4.', 'left'),
    c('u:PB0', 'PB0 y PB1: el programa los prende de a uno, alternados.', 'PB0 and PB1: the program turns them on one at a time, alternating.', 'right'),
    c('PB0', 'LED en PB0.', 'LED on PB0.', 'top'),
    c('p0', 'Sondas: las dos ondas están al revés, cuando una sube la otra baja.', 'Probes: the two waves are opposites, when one rises the other falls.', 'bottom'),
  ],
  'ex-tiny-code': [
    c('u', 'El programa está escrito en C++ (clic derecho → Editar código). Se compila de verdad y corre en el chip simulado.', 'The program is written in C++ (right click → Edit code). It is really compiled and runs on the simulated chip.', 'left'),
    c('u:PB0', 'PB0 cambia cada 500 ms y PB1 cada 300 ms: usa millis() para medir el tiempo sin frenar.', 'PB0 changes every 500 ms and PB1 every 300 ms: it uses millis() to measure time without stopping.', 'right'),
    c('p0', 'Las ondas no están sincronizadas: se ve que los periodos son distintos.', 'The waves are not in step: you can see the periods are different.', 'bottom'),
  ],
  'ex-tiny-i2c': [
    c('u:PB0', 'PB0 es SDA: los datos de I²C. Los dos dispositivos están conectados acá.', 'PB0 is SDA: the I²C data. Both devices are connected here.', 'right'),
    c('u:PB2', 'PB2 es SCL: el reloj, que el programa mueve a mano con el USI.', 'PB2 is SCL: the clock, which the sketch moves by hand with the USI.', 'right'),
    c('d', 'Pantalla OLED en la dirección 0x3C: el programa la enciende y dibuja una barra arriba a la izquierda.', 'OLED screen at address 0x3C: the sketch turns it on and draws a bar at the top left.', 'top'),
    c('t', 'Sensor de temperatura LM75 en la dirección 0x48: el programa le pregunta cuántos grados hay.', 'LM75 temperature sensor at address 0x48: the sketch asks it how many degrees it is.', 'bottom'),
    c('PB1', 'Se prende cuando hacen 30 grados o más.', 'It turns on at 30 degrees or more.', 'top'),
  ],
  'ex-tiny-spi': [
    c('u:PB0', 'PB0 es DI (data in): por aquí vuelve la respuesta de la memoria. Es el MISO de SPI.', 'PB0 is DI (data in): the answer of the memory comes back here. It is the MISO of SPI.', 'right'),
    c('u:PB1', 'PB1 es DO (data out): por aquí el ATtiny le manda bytes a la memoria. Es el MOSI.', 'PB1 is DO (data out): the ATtiny sends bytes to the memory here. It is the MOSI.', 'right'),
    c('u:PB2', 'PB2 es USCK: el reloj, que el programa mueve a mano con el USI.', 'PB2 is USCK: the clock, which the sketch moves by hand with the USI.', 'right'),
    c('u:PB3', 'PB3 es CS: el programa lo baja para hablarle a la memoria. No es parte del USI, es un pin común.', 'PB3 is CS: the sketch pulls it low to talk to the memory. It is not part of the USI, just a plain pin.', 'left'),
    c('m', 'Memoria EEPROM de 32 kB: guarda «MICRO LAB» en los primeros bytes.', '32 kB EEPROM: it keeps "MICRO LAB" in its first bytes.', 'bottom'),
    c('PB4', 'Se prende si lo que el programa leyó de vuelta es igual a lo que escribió.', 'It turns on if what the sketch read back is the same as what it wrote.', 'top'),
  ],
  'ex-tiny-knob': [
    c('P1', 'Perilla (potenciómetro): da un valor de 0 a 1023. Girala con el mouse o la rueda.', 'Knob (potentiometer): gives a value from 0 to 1023. Turn it with the mouse or the wheel.', 'top'),
    c('u:A1', 'A1 (PB2) es una entrada analógica: analogRead la convierte en un número.', 'A1 (PB2) is an analog input: analogRead turns it into a number.', 'left'),
    c('u:PB0', 'PB0 saca PWM: pulsos rápidos. Cuanto más ancho el pulso, más brilla el LED.', 'PB0 outputs PWM: fast pulses. The wider the pulse, the brighter the LED.', 'right'),
    c('u:PB1', 'PB1 se prende solo con la perilla en la mitad de arriba.', 'PB1 turns on only with the knob in the upper half.', 'right'),
  ],
  'ex-pico-blink': [
    c('u', 'Raspberry Pi Pico: una placa con el chip RP2040, mucho más potente que un Arduino Uno.', 'Raspberry Pi Pico: a board with the RP2040 chip, much more powerful than an Arduino Uno.', 'left'),
    c('u:GP25 (LED)', 'GP25: está conectado al LED que trae la placa.', 'GP25: connected to the LED the board has.', 'right'),
    c('GP25', 'LED de la placa.', 'The board LED.', 'top'),
    c('p25', 'Sonda: la onda de GP25. También escribe «on» y «off» en el monitor serie.', 'Probe: the wave of GP25. It also writes "on" and "off" to the serial monitor.', 'bottom'),
  ],
  'ex-binary': [
    c('u', 'El programa cuenta de 0 a 15 y pone cada bit del número en un pin distinto.', 'The program counts from 0 to 15 and puts each bit of the number on a different pin.', 'left'),
    c('u:D8', 'D8 es el bit que vale 1, D9 vale 2, D10 vale 4 y D11 vale 8.', 'D8 is the bit worth 1, D9 is 2, D10 is 4 and D11 is 8.', 'right'),
    c('hex', 'Display: junta los cuatro pines y muestra el número como un dígito.', 'Display: joins the four pins and shows the number as a digit.', 'top'),
    c('D8', 'Sondas: cada una dibuja la onda de un bit. Cada bit va a la mitad de la velocidad del anterior.', 'Probes: each draws the wave of one bit. Each bit runs at half the speed of the one before.', 'bottom'),
  ],
  'ex-echo': [
    c('D2', 'Botón: mientras lo apretás, el pin D2 está en alto.', 'Button: while you press it, pin D2 is high.', 'top'),
    c('u:D2', 'D2 es una entrada: el programa lo lee con digitalRead.', 'D2 is an input: the program reads it with digitalRead.', 'left'),
    c('u:D13', 'D13 es una salida: el programa la copia de D2 con digitalWrite.', 'D13 is an output: the program copies D2 to it with digitalWrite.', 'right'),
    c('D13', 'LED: refleja lo que apretás.', 'LED: mirrors what you press.', 'top'),
  ],
  'ex-knob': [
    c('P1', 'Potenciómetro (la perilla): da un valor entre 0 y 1023. Girala con el mouse o la rueda.', 'Potentiometer (the knob): gives a value from 0 to 1023. Turn it with the mouse or the wheel.', 'top'),
    c('u:A0', 'A0 es una entrada analógica: analogRead la convierte en un número.', 'A0 is an analog input: analogRead turns it into a number.', 'left'),
    c('D13', 'Cuanto más alto el valor, más lento parpadea el LED.', 'The higher the value, the slower the LED blinks.', 'top'),
    c('pin13', 'La sonda muestra cómo cambia el periodo al girar la perilla.', 'The probe shows how the period changes as you turn the knob.', 'bottom'),
  ],
  'ex-serial': [
    c('u', 'El puerto serie: la placa y la computadora se mandan letras. Abrí el monitor serie y escribí 1 o 0.', 'The serial port: the board and the computer send each other letters. Open the serial monitor and type 1 or 0.', 'left'),
    c('D13', 'LED: 1 lo prende y 0 lo apaga.', 'LED: 1 turns it on and 0 turns it off.', 'top'),
  ],
  'ex-matrix': [
    c('P1', 'Perilla: regula cuánto espera entre un dibujo y el otro.', 'Knob: sets how long it waits between one picture and the other.', 'top'),
    c('u:D11', 'D11 (DIN): por aquí salen los bits de la imagen, uno tras otro.', 'D11 (DIN): the bits of the picture come out here, one after another.', 'right'),
    c('u:D13', 'D13 (CLK): el reloj, un pulso por bit. Es SPI hecho a mano.', 'D13 (CLK): the clock, one pulse per bit. It is hand-made SPI.', 'right'),
    c('u:D10', 'D10 (CS): avisa cuándo empieza y cuándo termina cada dato.', 'D10 (CS): tells when each piece of data starts and ends.', 'right'),
    c('m', 'Matriz de 8×8 LED con un chip MAX7219: recibe una fila por vez y la guarda.', '8×8 LED matrix with a MAX7219 chip: it receives one row at a time and keeps it.', 'top'),
  ],
  'ex-fade': [
    c('u:D9', 'D9 hace PWM: se prende y apaga miles de veces por segundo.', 'D9 does PWM: it switches on and off thousands of times a second.', 'right'),
    c('D9', 'Si pasa más tiempo prendido, el LED brilla más. Por eso se ve que sube y baja suave.', 'The longer it spends on, the brighter the LED. That is why it fades smoothly up and down.', 'top'),
    c('pin9', 'La sonda muestra los pulsos: se ensanchan al subir el brillo.', 'The probe shows the pulses: they get wider as the brightness goes up.', 'bottom'),
  ],
  'ex-servo': [
    c('P1', 'Perilla: la posición que se quiere.', 'Knob: the position you want.', 'top'),
    c('u:A0', 'El programa lee la perilla (0 a 1023) y la convierte en un ángulo (0 a 180).', 'The program reads the knob (0 to 1023) and turns it into an angle (0 to 180).', 'left'),
    c('u:D9', 'D9 manda pulsos; el ancho del pulso le dice al servo a qué ángulo ir.', 'D9 sends pulses; the width of the pulse tells the servo which angle to go to.', 'right'),
    c('s', 'Servo: un motor que gira hasta un ángulo y se queda ahí.', 'Servo: a motor that turns to an angle and stays there.', 'top'),
  ],
  'ex-lcd': [
    c('u', 'Cada pin de D8 a D13 va a un pin de la pantalla; la librería LiquidCrystal los mueve.', 'Each pin from D8 to D13 goes to a pin of the screen; the LiquidCrystal library moves them.', 'left'),
    c('l', 'Pantalla de 16 columnas y 2 filas: escribe un mensaje y los segundos que pasaron.', 'Screen of 16 columns and 2 rows: it writes a message and the seconds that have passed.', 'top'),
    c('l:RS', 'RS dice si lo que viene es un comando o una letra. E es el aviso de «ahora leé».', 'RS says whether what follows is a command or a letter. E is the signal to "read now".', 'bottom'),
  ],
  'ex-buzzer': [
    c('u:D8', 'D8: el programa lo prende y apaga a la frecuencia de cada nota (tone).', 'D8: the program switches it on and off at the frequency of each note (tone).', 'right'),
    c('b', 'Zumbador: suena al tono de los pulsos. Tocá la página una vez para activar el sonido.', 'Buzzer: it sounds at the pitch of the pulses. Click the page once to turn the sound on.', 'top'),
    c('pin8', 'La sonda muestra los pulsos: más juntos es más agudo.', 'The probe shows the pulses: closer together is higher pitched.', 'bottom'),
  ],
  'ex-oled': [
    c('u:A4', 'A4 es SDA: el cable de datos de I²C. Todo viaja por aquí, de ida y de vuelta.', 'A4 is SDA: the data wire of I²C. Everything travels here, there and back.', 'right'),
    c('u:A5', 'A5 es SCL: el reloj de I²C. Marca el ritmo de cada bit.', 'A5 is SCL: the I²C clock. It sets the pace of each bit.', 'right'),
    c('sda', 'Esta sonda mira SDA en el analizador: verás la dirección 0x3C y los bytes de datos, uno tras otro.', 'This probe watches SDA on the analyzer: you will see the address 0x3C and the data bytes, one after another.', 'bottom'),
    c('d', 'Pantalla OLED de 128×64 puntos. Con I²C solo necesita dos cables y una dirección (0x3C).', '128×64 dot OLED screen. With I²C it needs only two wires and an address (0x3C).', 'top'),
  ],
  'ex-oled-spi': [
    c('u:D11', 'D11 es MOSI: por aquí viajan los bytes, un bit por pulso del reloj. La pantalla no contesta nada.', 'D11 is MOSI: the bytes travel here, one bit per clock pulse. The screen answers nothing.', 'right'),
    c('u:D10', 'D10 es CS: en bajo, la pantalla escucha.', 'D10 is CS: while low, the screen listens.', 'right'),
    c('u:D13', 'D13 es SCK: el reloj, un pulso por bit.', 'D13 is SCK: the clock, one pulse per bit.', 'right'),
    c('u:D9', 'D9 es DC (data/command): en bajo el byte es una orden, en alto es un dato de imagen.', 'D9 is DC (data/command): low means the byte is a command, high means picture data.', 'right'),
    c('d', 'La misma pantalla OLED de 128×64, ahora por SPI: cuatro cables en vez de dos, pero sin dirección ni confirmaciones.', 'The same 128×64 OLED, now on SPI: four wires instead of two, but with no address and no acknowledges.', 'top'),
    c('dc', 'Esta sonda mira DC: sube cada vez que el programa pasa de mandar órdenes a mandar imagen.', 'This probe watches DC: it goes up each time the sketch changes from sending commands to sending picture.', 'right'),
  ],
  'ex-rtc': [
    c('c', 'Reloj DS1307 (dirección 0x68): cuenta segundos, minutos y horas solo. La placa le escribe la hora y después se la pregunta.', 'DS1307 clock (address 0x68): it counts seconds, minutes and hours by itself. The board writes the time to it and then asks for it.', 'top'),
    c('u:A4', 'A4 es SDA: por aquí van la hora que se escribe y la que se lee.', 'A4 is SDA: the time that is written and the one that is read go here.', 'right'),
    c('u:A5', 'A5 es SCL: el reloj de I²C (no confundir con el reloj de la hora).', 'A5 is SCL: the I²C clock (not to be confused with the time-of-day clock).', 'right'),
    c('D13', 'Cambia cada segundo.', 'It changes every second.', 'top'),
  ],
  'ex-thermo': [
    c('P1', 'La perilla hace de calor: de 0 a 50 grados. Girala con el mouse o la rueda.', 'The knob stands for heat: from 0 to 50 degrees. Turn it with the mouse or the wheel.', 'top'),
    c('t', 'Sensor LM75: mide la temperatura y la guarda en un registro. Contesta cuando la placa le pregunta por I²C (dirección 0x48).', 'LM75 sensor: it measures the temperature and keeps it in a register. It answers when the board asks over I²C (address 0x48).', 'top'),
    c('u:A4', 'A4 es SDA: por aquí viaja la pregunta y también la respuesta del sensor.', 'A4 is SDA: the question travels here and so does the answer of the sensor.', 'right'),
    c('u:A5', 'A5 es SCL: el reloj de I²C.', 'A5 is SCL: the I²C clock.', 'right'),
    c('D13', 'Se prende cuando hace 30 grados o más.', 'It turns on at 30 degrees or more.', 'top'),
  ],
  'ex-oled-pixels': [
    c('u:A4', 'A4 es SDA: por aquí van la dirección 0x3C, el comando de posición y el byte con el punto.', 'A4 is SDA: the address 0x3C, the position command and the byte with the dot travel here.', 'right'),
    c('u:A5', 'A5 es SCL: el reloj de I²C.', 'A5 is SCL: the I²C clock.', 'right'),
    c('d', 'Cada punto de la imagen es un bit de la memoria de la pantalla. Mirá el punto que rebota abajo.', 'Every dot of the picture is a bit of the screen memory. Watch the dot that bounces below.', 'top'),
  ],
  'ex-oled-64x48': [
    c('u:A4', 'A4 es SDA: por aquí viajan la dirección 0x3C, la columna (con el OFFSET de 32) y el byte con el punto.', 'A4 is SDA: the address 0x3C, the column (with the OFFSET of 32) and the byte with the dot travel here.', 'right'),
    c('u:A5', 'A5 es SCL: el reloj de I²C.', 'A5 is SCL: the I²C clock.', 'right'),
    c('d', 'La pantalla de 64×48: muestra las 64 columnas del medio de la memoria.', 'The 64×48 screen: it shows the middle 64 columns of the memory.', 'top'),
  ],
  'ex-oled-sh1106': [
    c('u:A4', 'A4 es SDA: por aquí viajan la dirección 0x3C, la columna (con el OFFSET de 2) y el byte con el punto.', 'A4 is SDA: the address 0x3C, the column (with the OFFSET of 2) and the byte with the dot travel here.', 'right'),
    c('u:A5', 'A5 es SCL: el reloj de I²C.', 'A5 is SCL: the I²C clock.', 'right'),
    c('d', 'La pantalla SH1106: 132 columnas de memoria, se ven desde la tercera.', 'The SH1106 screen: 132 columns of memory, seen from the third one.', 'top'),
  ],
  'ex-oled-small': [
    c('u:A4', 'A4 es SDA: por aquí viajan la dirección 0x3C, la posición y el byte con el punto.', 'A4 is SDA: the address 0x3C, the position and the byte with the dot travel here.', 'right'),
    c('u:A5', 'A5 es SCL: el reloj de I²C.', 'A5 is SCL: the I²C clock.', 'right'),
    c('d', 'La pantalla de 128×32: solo cuatro páginas de memoria. El punto rebota abajo de la onda.', 'The 128×32 screen: only four pages of memory. The dot bounces below the wave.', 'top'),
  ],
  'ex-eeprom': [
    c('u:D11,D12', 'D11 es MOSI: por aquí la placa le manda datos a la memoria. D12, justo debajo, es MISO: por ahí la memoria contesta.', 'D11 is MOSI: the board sends data to the memory here. D12, just below, is MISO: the memory answers there.', 'right'),
    c('u:D10', 'D10 es CS (chip select): bajarlo dice «te hablo a vos». Con CS en alto la memoria ignora todo.', 'D10 is CS (chip select): pulling it low says "I am talking to you". With CS high the memory ignores everything.', 'right'),
    c('u:D13', 'D13 es SCK: el reloj. Un pulso por cada bit que viaja.', 'D13 is SCK: the clock. One pulse for every bit that travels.', 'right'),
    c('m', 'EEPROM de 32 kB: una memoria que guarda bytes. Abajo ves sus primeros 8 bytes (FF es vacío).', '32 kB EEPROM: a memory that stores bytes. Below you see its first 8 bytes (FF is empty).', 'bottom'),
    c('m:SO', 'SO (Serial Out): la respuesta de la memoria, bit a bit.', 'SO (Serial Out): the answer of the memory, bit by bit.', 'right'),
    c('sck', 'Tres sondas: el reloj, lo que manda la placa y lo que contesta la memoria.', 'Three probes: the clock, what the board sends and what the memory answers.', 'right'),
  ],
  'ex-pico-eeprom': [
    c('u:GP17', 'GP17 es CS (chip select): en bajo dice «te hablo a vos».', 'GP17 is CS (chip select): low means "I am talking to you".', 'right'),
    c('u:GP18', 'GP18 es SCK: el reloj, un pulso por bit.', 'GP18 is SCK: the clock, one pulse per bit.', 'right'),
    c('u:GP19', 'GP19 es MOSI: lo que la placa le manda a la memoria.', 'GP19 is MOSI: what the board sends to the memory.', 'right'),
    c('u:GP16', 'GP16 es MISO: lo que la memoria contesta.', 'GP16 is MISO: what the memory answers.', 'left'),
    c('m', 'EEPROM de 32 kB: guarda bytes. Abajo ves los primeros 8.', '32 kB EEPROM: it stores bytes. Below you see the first 8.', 'bottom'),
    c('sck', 'Sondas: el reloj, lo que se manda y lo que se contesta.', 'Probes: the clock, what is sent and what is answered.', 'right'),
  ],
  'ex-seg7': [
    c('a', 'Cada interruptor prende una barrita del display: a (arriba), b, c, d (abajo), e, f y g (al medio).', 'Each switch lights one bar of the display: a (top), b, c, d (bottom), e, f and g (middle).', 'left'),
    c('hand', 'Display de 7 segmentos: con sus siete barritas se arman los números y algunas letras.', 'Seven-segment display: its seven bars make the numbers and some letters.', 'top'),
    c('one', 'Constante «alto»: siempre vale 1, sin necesidad de un interruptor.', 'The "high" constant: it is always 1, with no need for a switch.', 'top'),
    c('zero', 'Constante «bajo»: siempre vale 0.', 'The "low" constant: it is always 0.', 'bottom'),
    c('fixed', 'Este display tiene cada barrita atada a una constante: muestra siempre un 2.', 'Each bar of this display is tied to a constant: it always shows a 2.', 'bottom'),
  ],
  'ex-ring': [
    c('n1', 'NOT: invierte lo que recibe, pero tarda 1 ms en hacerlo.', 'NOT: inverts what it gets, but takes 1 ms to do it.', 'top'),
    c('n3', 'La última vuelve a la primera: así el círculo nunca se queda quieto.', 'The last one goes back to the first: that is why the circle never rests.', 'top'),
    c('p2', 'Sondas: las tres ondas son iguales pero cada una llega 1 ms después que la anterior.', 'Probes: the three waves are the same but each arrives 1 ms after the one before.', 'bottom'),
  ],
  'ex-pico-fade': [
    c('u:GP16', 'GP16 hace PWM: se prende y apaga miles de veces por segundo.', 'GP16 does PWM: it switches on and off thousands of times a second.', 'right'),
    c('GP16', 'Cuanto más tiempo pasa prendido el pin, más brilla el LED.', 'The longer the pin spends on, the brighter the LED.', 'top'),
    c('pin16', 'La sonda muestra los pulsos: se ensanchan al subir el brillo.', 'The probe shows the pulses: they get wider as the brightness goes up.', 'bottom'),
  ],
  'ex-pico-thermo': [
    c('P1', 'La perilla hace de calor: de 0 a 50 grados.', 'The knob stands for heat: from 0 to 50 degrees.', 'top'),
    c('t', 'Sensor LM75: contesta por I²C (dirección 0x48) con la temperatura.', 'LM75 sensor: it answers over I²C (address 0x48) with the temperature.', 'top'),
    c('u:GP4', 'GP4 es SDA: datos de I²C, la pregunta y la respuesta.', 'GP4 is SDA: I²C data, the question and the answer.', 'right'),
    c('u:GP5', 'GP5 es SCL: el reloj de I²C.', 'GP5 is SCL: the I²C clock.', 'right'),
  ],
  'ex-pico-rtc': [
    c('c', 'Reloj DS1307 (dirección 0x68): cuenta la hora y la fecha solo. La placa se las escribe y después se las pregunta.', 'DS1307 clock (address 0x68): it counts the time and the date by itself. The board writes them and then asks for them.', 'top'),
    c('u:GP4', 'GP4 es SDA: datos de I²C.', 'GP4 is SDA: I²C data.', 'right'),
    c('u:GP5', 'GP5 es SCL: el reloj de I²C.', 'GP5 is SCL: the I²C clock.', 'right'),
    c('GP25', 'Cambia cada segundo.', 'It changes every second.', 'top'),
  ],
  'ex-pico-oled': [
    c('u:GP4', 'GP4 es SDA: el cable de datos de I²C.', 'GP4 is SDA: the I²C data wire.', 'right'),
    c('u:GP5', 'GP5 es SCL: el reloj de I²C.', 'GP5 is SCL: the I²C clock.', 'right'),
    c('sda', 'Las sondas muestran SDA y SCL en el analizador.', 'The probes show SDA and SCL on the analyzer.', 'bottom'),
    c('d', 'Pantalla OLED de 128×64 puntos, la misma que con el Arduino. Cambió la placa, no el programa.', 'The same 128×64 dot OLED screen as with the Arduino. The board changed, not the program.', 'top'),
  ],
};

export const GROUPS: Record<string, Group[]> = {
  'ex-half-adder': [g('Entradas', 'Inputs', ['A', 'B']), g('Compuertas', 'Gates', ['x', 'a']), g('Salidas', 'Outputs', ['S', 'C'])],
  'ex-full-adder': [g('Entradas', 'Inputs', ['A', 'B', 'Cin']), g('Dos medios sumadores y una OR', 'Two half adders and an OR', ['h1', 'h2', 'o']), g('Salidas', 'Outputs', ['S', 'Cout'])],
  'ex-adder-4': [g('Cuatro sumadores completos', 'Four full adders', ['f0', 'f1', 'f2', 'f3']), g('Resultado', 'Result', ['S0', 'S1', 'S2', 'S3', 'Cout'])],
  'ex-sr-latch': [g('Entradas', 'Inputs', ['S', 'R']), g('La memoria', 'The memory', ['nq', 'q']), g('Salidas', 'Outputs', ['Q', '!Q'])],
  'ex-d-latch': [g('Entradas', 'Inputs', ['D', 'E']), g('Salidas', 'Outputs', ['Q', '!Q'])],
  'ex-d-flip-flop': [g('Dos latches en fila', 'Two latches in a row', ['n', 'master', 'slave'])],
  'ex-register-4': [g('Cuatro flip-flops', 'Four flip-flops', ['f0', 'f1', 'f2', 'f3'])],
  'ex-shift-4': [g('Cuatro flip-flops en fila', 'Four flip-flops in a row', ['f0', 'f1', 'f2', 'f3'])],
  'ex-counter-4': [g('Lo que se muestra', 'What is shown', ['shown', 'hex'])],
  'ex-waves': [g('El contador', 'The counter', ['f0', 'f1', 'f2']), g('Las sondas', 'The probes', ['reloj', 'Q0', 'Q1', 'Q2'])],
  'ex-mux-4': [g('Selector', 'Selector', ['S0', 'S1']), g('Juntan las vías', 'Gather the paths', ['o0', 'o1', 'o', 'Y'])],
  'ex-decoder-2': [g('Entradas', 'Inputs', ['A0', 'A1']), g('Salidas', 'Outputs', ['Y0', 'Y1', 'Y2', 'Y3'])],
  'ex-ram-4': [g('Cuatro celdas de memoria', 'Four memory cells', ['c0', 'c1', 'c2', 'c3'])],
  'ex-alu-bit': [g('Entradas', 'Inputs', ['A', 'B', 'Cin', 'OP0', 'OP1']), g('Las operaciones', 'The operations', ['inv', 'sum', 'and', 'or'])],
  'ex-alu-4': [g('Cuatro ALU de 1 bit', 'Four 1-bit ALUs', ['u0', 'u1', 'u2', 'u3'])],
  'ex-cpu-jump': [g('Memoria de programa (24 interruptores)', 'Program memory (24 switches)', [0, 1, 2, 3].flatMap((word) => ['o1', 'o0', 'd3', 'd2', 'd1', 'd0'].map((bit) => `s${word}${bit}`))), g('Contador de programa', 'Program counter', ['p0', 'p1'])],
  'ex-cpu': [g('Contador de programa', 'Program counter', ['p0', 'p1', 'p2']), g('Memoria de programa', 'Program memory', ['rom'])],
  'ex-blink': [g('Arduino', 'Arduino', ['u'])],
  'ex-binary': [g('Lo que se ve', 'What you see', ['hex', 'D8', 'D9', 'D10'])],
  'ex-echo': [g('Entrada', 'Input', ['D2']), g('Salida', 'Output', ['D13'])],
  'ex-seg7': [g('A mano', 'By hand', ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'hand']), g('Con constantes', 'With constants', ['one', 'zero', 'fixed'])],
  'ex-ring': [g('El anillo', 'The ring', ['n1', 'n2', 'n3'])],
  'ex-oled-spi': [g('Bus SPI', 'SPI bus', ['d']), g('Analizador', 'Analyzer', ['sck', 'mosi', 'dc'])],
  'ex-tiny-spi': [g('Bus SPI', 'SPI bus', ['m']), g('Analizador', 'Analyzer', ['sck', 'mosi', 'miso'])],
  'ex-eeprom': [g('Bus SPI', 'SPI bus', ['m']), g('Analizador', 'Analyzer', ['sck', 'mosi', 'miso'])],
  'ex-pico-eeprom': [g('Bus SPI', 'SPI bus', ['m']), g('Analizador', 'Analyzer', ['sck', 'mosi', 'miso'])],
};
