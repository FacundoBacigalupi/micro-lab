import { chip } from './examples';
import { chipId, chipPorts, isGate } from './parts';
import { Simulator, getWireDelay, setWireDelay } from './simulator';
import type { ChipResolver, Circuit, Part } from './types';

/** A text in both languages of the interface. */
export interface Text {
  es: string;
  en: string;
}

export interface Challenge {
  id: string;
  title: Text;
  goal: Text;
  /** Names of the switches and of the LEDs, in the order the answer is checked. */
  inputs: string[];
  outputs: string[];
  /** The expected outputs for the inputs (bit 0 of `row` is the first input). */
  answer?: (bits: number[]) => number[];
  /** For circuits that remember: inputs to set one after the other, and the outputs to see after each (`null`: any). Change one input per step, as the inputs are set in order and a circuit can react to the one in between. */
  sequence?: { set: number[]; expect: (number | null)[] }[];
  /** Gates the circuit may use: without it any gate is fine. */
  only?: string[];
  /** Most gates the circuit may use, counting those inside chips. */
  max?: number;
  group: 'nand' | 'table' | 'memory' | 'fix' | 'tutorial';
  /** A circuit that does not work yet, opened in a new tab when the challenge starts. */
  start?: Circuit;
  /** Advice shown while working on it, and what to do once it is done. */
  hint?: Text;
  after?: Text;
}

const bit = (value: boolean | number): number => (value ? 1 : 0);
const NAND_ONLY = ['nand'];

const broken = (parts: Parameters<typeof chip>[2]): Circuit => chip('', '', parts).circuit;

const hold = (set: number[], expect: (number | null)[]) => ({ set, expect });

export const CHALLENGES: Challenge[] = [
  {
    id: 'fix-half-adder', group: 'fix', inputs: ['A', 'B'], outputs: ['SUM', 'CARRY'],
    title: { es: 'Arreglá el medio sumador', en: 'Fix the half adder' },
    goal: { es: 'Este sumador de dos bits da mal el resultado cuando A y B están encendidos a la vez (1 + 1 debería dar SUM = 0 y CARRY = 1). Encontrá la compuerta equivocada y cambiala.', en: 'This two-bit adder gets it wrong when A and B are both on (1 + 1 should give SUM = 0 and CARRY = 1). Find the wrong gate and change it.' },
    hint: { es: 'Probá todas las combinaciones con los interruptores y compará SUM con lo que debería ser. Para cambiar una compuerta, borrala y poné otra.', en: 'Try every combination with the switches and compare SUM with what it should be. To change a gate, delete it and place another.' },
    start: broken([['A', 'switch'], ['B', 'switch'], ['sum', 'or', 'A', 'B'], ['carry', 'and', 'A', 'B'], ['SUM', 'led', 'sum'], ['CARRY', 'led', 'carry']]),
    answer: ([a, b]) => [a ^ b, a & b],
  },
  {
    id: 'fix-full-adder', group: 'fix', inputs: ['A', 'B', 'CIN'], outputs: ['SUM', 'COUT'],
    title: { es: 'Arreglá el sumador completo', en: 'Fix the full adder' },
    goal: { es: 'La suma sale bien pero el acarreo de salida (COUT) casi nunca se enciende. Mirá cómo se juntan los dos acarreos parciales.', en: 'The sum is right but the carry out (COUT) almost never turns on. Look at how the two partial carries are joined.' },
    hint: { es: 'Los dos acarreos parciales nunca son 1 a la vez, y COUT debería encenderse si cualquiera de los dos lo está.', en: 'The two partial carries are never 1 at the same time, and COUT should turn on if either of them is.' },
    start: broken([['A', 'switch'], ['B', 'switch'], ['CIN', 'switch'], ['x', 'xor', 'A', 'B'], ['s', 'xor', 'x', 'CIN'], ['c1', 'and', 'A', 'B'], ['c2', 'and', 'x', 'CIN'], ['c', 'and', 'c1', 'c2'], ['SUM', 'led', 's'], ['COUT', 'led', 'c']]),
    answer: ([a, b, c]) => [a ^ b ^ c, (a & b) | (c & (a ^ b))],
  },
  {
    id: 'fix-mux', group: 'fix', inputs: ['A', 'B', 'S'], outputs: ['Q'],
    title: { es: 'Arreglá el multiplexor', en: 'Fix the multiplexer' },
    goal: { es: 'Q debería ser A cuando S está apagado y B cuando está encendido, pero salen cambiados. Hay un cable que va a donde no debe.', en: 'Q should be A when S is off and B when S is on, but they come out swapped. One wire goes where it should not.' },
    hint: { es: 'Fijate qué señal entra en cada AND: una debería recibir S y la otra lo contrario de S.', en: 'Look at which signal enters each AND: one should get S and the other the opposite of S.' },
    start: broken([['A', 'switch'], ['B', 'switch'], ['S', 'switch'], ['n', 'not', 'S'], ['a', 'and', 'A', 'S'], ['b', 'and', 'B', 'n'], ['q', 'or', 'a', 'b'], ['Q', 'led', 'q']]),
    answer: ([a, b, s]) => [s ? b : a],
  },
  {
    id: 'fix-d-latch', group: 'fix', inputs: ['D', 'E'], outputs: ['Q', '!Q'],
    title: { es: 'Arreglá el latch D', en: 'Fix the D latch' },
    goal: { es: 'Con E encendido Q debería copiar a D, y con E apagado guardar el último valor. Pero una vez que Q se enciende ya no hay manera de apagarlo. Mirá qué recibe la compuerta que apaga el latch.', en: 'While E is on Q should copy D, and while E is off keep the last value. But once Q turns on there is no way to turn it off again. Look at what the gate that resets the latch receives.' },
    hint: { es: 'Las dos compuertas de entrada del latch deben dejar pasar su dato solo mientras E está encendido. Una de ellas recibe D donde debería recibir E.', en: 'The two input gates of the latch must let their data through only while E is on. One of them gets D where it should get E.' },
    start: broken([['D', 'switch'], ['E', 'switch'], ['nd', 'not', 'D'], ['n1', 'nand', 'D', 'E'], ['n2', 'nand', 'nd', 'D'], ['q', 'nand', 'n1', 'qb'], ['qb', 'nand', 'n2', 'q'], ['Q', 'led', 'q'], ['!Q', 'led', 'qb']]),
    sequence: [hold([1, 1], [1, 0]), hold([1, 0], [1, 0]), hold([0, 0], [1, 0]), hold([0, 1], [0, 1]), hold([0, 0], [0, 1]), hold([1, 0], [0, 1]), hold([1, 1], [1, 0])],
  },
  {
    id: 'fix-d-flip-flop', group: 'fix', inputs: ['D', 'CLK'], outputs: ['Q', '!Q'],
    title: { es: 'Arreglá el flip-flop D', en: 'Fix the D flip-flop' },
    goal: { es: 'Q debería tomar D solo cuando CLK pasa de apagado a encendido, pero sigue a D todo el tiempo que CLK está encendido. Los dos latches de adentro están abiertos a la vez.', en: 'Q should take D only when CLK goes from off to on, but it follows D the whole time CLK is on. The two latches inside are open at the same time.' },
    hint: { es: 'El primer latch debe estar abierto cuando CLK está apagado y el segundo cuando está encendido. Hay una compuerta NOT que no está usada: es la pista.', en: 'The first latch must be open while CLK is off and the second one while it is on. There is a NOT gate that is not used: that is the clue.' },
    start: broken([
      ['D', 'switch'], ['CLK', 'switch'], ['nclk', 'not', 'CLK'], ['nd', 'not', 'D'],
      ['m1', 'nand', 'D', 'CLK'], ['m2', 'nand', 'nd', 'CLK'], ['mq', 'nand', 'm1', 'mqb'], ['mqb', 'nand', 'm2', 'mq'],
      ['nmq', 'not', 'mq'], ['s1', 'nand', 'mq', 'CLK'], ['s2', 'nand', 'nmq', 'CLK'], ['q', 'nand', 's1', 'qb'], ['qb', 'nand', 's2', 'q'],
      ['Q', 'led', 'q'], ['!Q', 'led', 'qb'],
    ]),
    sequence: [
      hold([1, 0], [null, null]), hold([1, 1], [1, 0]), hold([0, 1], [1, 0]), hold([0, 0], [1, 0]),
      hold([0, 1], [0, 1]), hold([1, 1], [0, 1]), hold([1, 0], [0, 1]),
    ],
  },
  {
    id: 'sr-latch', group: 'memory', inputs: ['S', 'R'], outputs: ['Q', '!Q'],
    title: { es: 'Latch SR', en: 'SR latch' },
    goal: { es: 'S pone Q en 1 y R lo pone en 0; con las dos apagadas Q se queda como estaba. !Q es lo contrario de Q.', en: 'S sets Q to 1 and R sets it to 0; with both off Q stays as it was. !Q is the opposite of Q.' },
    hint: { es: 'Dos compuertas NOR, cada una con la salida de la otra como entrada.', en: 'Two NOR gates, each with the output of the other as an input.' },
    sequence: [hold([0, 1], [0, 1]), hold([0, 0], [0, 1]), hold([1, 0], [1, 0]), hold([0, 0], [1, 0]), hold([0, 1], [0, 1]), hold([0, 0], [0, 1])],
  },
  {
    id: 'd-latch', group: 'memory', inputs: ['D', 'E'], outputs: ['Q', '!Q'],
    title: { es: 'Latch D', en: 'D latch' },
    goal: { es: 'Con E encendido Q copia a D; con E apagado Q guarda el último valor.', en: 'While E is on Q copies D; while E is off Q keeps the last value.' },
    hint: { es: 'Un latch SR más dos compuertas que solo lo dejan cambiar mientras E está encendido.', en: 'An SR latch plus two gates that let it change only while E is on.' },
    sequence: [hold([1, 1], [1, 0]), hold([1, 0], [1, 0]), hold([0, 0], [1, 0]), hold([0, 1], [0, 1]), hold([0, 0], [0, 1]), hold([1, 0], [0, 1]), hold([1, 1], [1, 0])],
  },
  {
    id: 'd-flip-flop', group: 'memory', inputs: ['D', 'CLK'], outputs: ['Q', '!Q'],
    title: { es: 'Flip-flop D', en: 'D flip-flop' },
    goal: { es: 'Q toma el valor de D solo en el instante en que CLK pasa de apagado a encendido; el resto del tiempo lo ignora.', en: 'Q takes the value of D only at the moment CLK goes from off to on; the rest of the time it ignores D.' },
    hint: { es: 'Dos latches D en fila: el primero está abierto cuando CLK está apagado y el segundo cuando está encendido.', en: 'Two D latches in a row: the first is open while CLK is off and the second while it is on.' },
    sequence: [
      hold([1, 0], [null, null]), hold([1, 1], [1, 0]), hold([0, 1], [1, 0]), hold([0, 0], [1, 0]),
      hold([0, 1], [0, 1]), hold([1, 1], [0, 1]), hold([1, 0], [0, 1]),
    ],
  },
  {
    id: 'jk-flip-flop', group: 'memory', inputs: ['J', 'K', 'CLK'], outputs: ['Q', '!Q'],
    title: { es: 'Flip-flop JK', en: 'JK flip-flop' },
    goal: { es: 'En cada subida de CLK: con J = 1 y K = 0 Q pasa a 1, con J = 0 y K = 1 pasa a 0, con los dos apagados se queda y con los dos encendidos cambia al contrario (toggle). Fuera de la subida no cambia nada.', en: 'On each rising edge of CLK: with J = 1 and K = 0 Q becomes 1, with J = 0 and K = 1 it becomes 0, with both off it stays and with both on it flips to the opposite (toggle). Between edges nothing changes.' },
    hint: { es: 'Usá el flip-flop D que ya armaste. Lo que tiene que entrar en D es: J cuando Q está en 0, y lo contrario de K cuando Q está en 1. Para eso necesitás las dos salidas de vuelta como entradas.', en: 'Use the D flip-flop you already built. What must enter D is: J when Q is 0, and the opposite of K when Q is 1. For that you need both outputs fed back as inputs.' },
    after: { es: 'Con J y K juntos en 1 tenés un flip-flop T: cada pulso lo da vuelta. Encadenando varios se arma un contador.', en: 'With J and K tied together at 1 you have a T flip-flop: each pulse flips it. Chain several and you have a counter.' },
    sequence: [
      hold([0, 1, 0], [null, null]), hold([0, 1, 1], [0, 1]), hold([0, 1, 0], [0, 1]),
      hold([1, 1, 0], [0, 1]), hold([1, 1, 1], [1, 0]), hold([1, 1, 0], [1, 0]),
      hold([1, 1, 1], [0, 1]), hold([1, 1, 0], [0, 1]),
      hold([1, 0, 0], [0, 1]), hold([1, 0, 1], [1, 0]), hold([1, 0, 0], [1, 0]),
      hold([0, 0, 0], [1, 0]), hold([0, 0, 1], [1, 0]), hold([0, 0, 0], [1, 0]),
    ],
  },
  {
    id: 'counter2', group: 'memory', inputs: ['RST', 'CLK'], outputs: ['Q1', 'Q0'],
    title: { es: 'Contador de 2 bits', en: '2-bit counter' },
    goal: { es: 'Q1 Q0 cuentan en binario las subidas de CLK: 00, 01, 10, 11 y vuelve a 00. Con RST encendido, la próxima subida de CLK lo pone en 00 (así el reset funciona con o sin reloj propio: el desafío da el pulso).', en: 'Q1 Q0 count the rising edges of CLK in binary: 00, 01, 10, 11 and back to 00. While RST is on, the next rising edge of CLK sets it to 00 (so the reset works with or without a clock of its own: the challenge gives the pulse).' },
    hint: { es: 'Dos flip-flops D con el mismo CLK. El bajo se invierte en cada pulso; el alto cambia cuando el bajo está en 1. Para el reset, apagá lo que entra en cada D mientras RST está encendido (una AND con la inversa de RST, o una NOR).', en: 'Two D flip-flops sharing CLK. The low one flips on every pulse; the high one changes when the low one is 1. For the reset, force what enters each D to 0 while RST is on (an AND with the inverse of RST, or a NOR).' },
    sequence: [
      hold([1, 0], [null, null]), hold([1, 1], [0, 0]), hold([1, 0], [0, 0]), hold([0, 0], [0, 0]),
      hold([0, 1], [0, 1]), hold([0, 0], [0, 1]), hold([0, 1], [1, 0]), hold([0, 0], [1, 0]),
      hold([0, 1], [1, 1]), hold([0, 0], [1, 1]), hold([0, 1], [0, 0]), hold([0, 0], [0, 0]),
      hold([0, 1], [0, 1]), hold([0, 0], [0, 1]), hold([1, 0], [null, null]), hold([1, 1], [0, 0]), hold([1, 0], [0, 0]),
    ],
    after: { es: 'Así se cuenta: cada flip-flop divide la frecuencia por dos. Con más etapas armás un contador de 4 bits para el reloj de un display.', en: 'That is counting: each flip-flop divides the frequency by two. With more stages you get a 4-bit counter to drive a display.' },
  },
  {
    id: 'counter-mod3', group: 'memory', inputs: ['RST', 'CLK'], outputs: ['Q1', 'Q0'],
    title: { es: 'Contador de 0 a 2', en: 'Counter from 0 to 2' },
    goal: { es: 'Cuenta 00, 01, 10 y vuelve a 00 sin pasar por 11. RST funciona como en el contador de 2 bits: la próxima subida de CLK lo pone en 00.', en: 'It counts 00, 01, 10 and goes back to 00 without visiting 11. RST works as in the 2-bit counter: the next rising edge of CLK sets it to 00.' },
    hint: { es: 'Es el contador de 2 bits con una vuelta más corta: en el estado 10 el próximo valor de los dos bits debe ser 0, igual que con RST.', en: 'It is the 2-bit counter with a shorter lap: in state 10 the next value of both bits must be 0, just as with RST.' },
    sequence: [
      hold([1, 0], [null, null]), hold([1, 1], [0, 0]), hold([1, 0], [0, 0]), hold([0, 0], [0, 0]),
      hold([0, 1], [0, 1]), hold([0, 0], [0, 1]), hold([0, 1], [1, 0]), hold([0, 0], [1, 0]),
      hold([0, 1], [0, 0]), hold([0, 0], [0, 0]), hold([0, 1], [0, 1]), hold([0, 0], [0, 1]),
      hold([0, 1], [1, 0]), hold([0, 0], [1, 0]), hold([0, 1], [0, 0]),
    ],
  },
  {
    id: 'nand-not', group: 'nand', only: NAND_ONLY, inputs: ['A'], outputs: ['Q'],
    title: { es: 'NOT con NAND', en: 'NOT from NAND' },
    goal: { es: 'Armá un inversor usando solo compuertas NAND.', en: 'Build an inverter using only NAND gates.' },
    answer: ([a]) => [a ^ 1],
  },
  {
    id: 'nand-and', group: 'nand', only: NAND_ONLY, inputs: ['A', 'B'], outputs: ['Q'],
    title: { es: 'AND con NAND', en: 'AND from NAND' },
    goal: { es: 'Armá una AND usando solo NAND.', en: 'Build an AND using only NAND gates.' },
    answer: ([a, b]) => [a & b],
  },
  {
    id: 'nand-or', group: 'nand', only: NAND_ONLY, inputs: ['A', 'B'], outputs: ['Q'],
    title: { es: 'OR con NAND', en: 'OR from NAND' },
    goal: { es: 'Armá una OR usando solo NAND.', en: 'Build an OR using only NAND gates.' },
    answer: ([a, b]) => [a | b],
  },
  {
    id: 'nand-nor', group: 'nand', only: NAND_ONLY, inputs: ['A', 'B'], outputs: ['Q'],
    title: { es: 'NOR con NAND', en: 'NOR from NAND' },
    goal: { es: 'Armá una NOR usando solo NAND.', en: 'Build a NOR using only NAND gates.' },
    answer: ([a, b]) => [(a | b) ^ 1],
  },
  {
    id: 'nand-xor', group: 'nand', only: NAND_ONLY, max: 4, inputs: ['A', 'B'], outputs: ['Q'],
    title: { es: 'XOR con NAND', en: 'XOR from NAND' },
    goal: { es: 'Armá una XOR usando solo NAND, con cuatro como máximo.', en: 'Build an XOR using only NAND gates, four at most.' },
    answer: ([a, b]) => [a ^ b],
  },
  {
    id: 'nand-half-adder', group: 'nand', only: NAND_ONLY, max: 5, inputs: ['A', 'B'], outputs: ['SUM', 'CARRY'],
    title: { es: 'Semisumador con NAND', en: 'Half adder from NAND' },
    goal: { es: 'Sumá dos bits: SUM arriba y CARRY abajo, solo con NAND y con cinco como máximo.', en: 'Add two bits: SUM on top and CARRY below, with NAND only and five at most.' },
    answer: ([a, b]) => [a ^ b, a & b],
  },
  {
    id: 'nand-full-adder', group: 'nand', only: NAND_ONLY, max: 9, inputs: ['A', 'B', 'CIN'], outputs: ['SUM', 'COUT'],
    title: { es: 'Sumador completo con NAND', en: 'Full adder from NAND' },
    goal: { es: 'Sumá tres bits (A, B y el acarreo de entrada), solo con NAND y con nueve como máximo.', en: 'Add three bits (A, B and the carry in), with NAND only and nine at most.' },
    answer: ([a, b, c]) => [a ^ b ^ c, (a & b) | (c & (a ^ b))],
  },
  {
    id: 'mux2', group: 'table', inputs: ['A', 'B', 'S'], outputs: ['Q'],
    title: { es: 'Multiplexor de 2', en: '2-way multiplexer' },
    goal: { es: 'Q es A cuando S está apagado y B cuando S está encendido.', en: 'Q is A when S is off and B when S is on.' },
    answer: ([a, b, s]) => [s ? b : a],
  },
  {
    id: 'majority', group: 'table', inputs: ['A', 'B', 'C'], outputs: ['Q'],
    title: { es: 'Mayoría', en: 'Majority' },
    goal: { es: 'Q se enciende cuando al menos dos de las tres entradas están encendidas.', en: 'Q turns on when at least two of the three inputs are on.' },
    answer: ([a, b, c]) => [bit(a + b + c >= 2)],
  },
  {
    id: 'parity', group: 'table', inputs: ['A', 'B', 'C'], outputs: ['Q'],
    title: { es: 'Paridad', en: 'Parity' },
    goal: { es: 'Q se enciende cuando hay una cantidad impar de entradas encendidas.', en: 'Q turns on when an odd number of inputs are on.' },
    answer: ([a, b, c]) => [a ^ b ^ c],
  },
  {
    id: 'greater', group: 'table', inputs: ['A', 'B'], outputs: ['A>B', 'A=B'],
    title: { es: 'Comparador', en: 'Comparator' },
    goal: { es: 'La primera salida se enciende si A es mayor que B; la segunda si son iguales.', en: 'The first output turns on if A is greater than B; the second if they are equal.' },
    answer: ([a, b]) => [bit(a > b), bit(a === b)],
  },
  {
    id: 'decoder', group: 'table', inputs: ['A1', 'A0'], outputs: ['Y0', 'Y1', 'Y2', 'Y3'],
    title: { es: 'Decodificador 2 a 4', en: '2-to-4 decoder' },
    goal: { es: 'Se enciende solo la salida cuyo número es el que forman las entradas (A1 es el bit alto).', en: 'Only the output whose number the inputs form turns on (A1 is the high bit).' },
    answer: ([a1, a0]) => [0, 1, 2, 3].map((n) => bit(n === a1 * 2 + a0)),
  },
];

const num = (bits: number[]): number => bits.reduce((sum, b) => sum * 2 + b, 0);
const toBits = (value: number, width: number): number[] => Array.from({ length: width }, (_, i) => (value >> (width - 1 - i)) & 1);

/** Steps that continue each other: each one is built from the previous. */
export const TUTORIAL: Challenge[] = [
  {
    id: 'tut-wire', group: 'tutorial', inputs: ['A'], outputs: ['Q'],
    title: { es: 'Paso 1: un cable con interruptor', en: 'Step 1: a switch and a light' },
    goal: { es: 'Poné un interruptor y un LED y unilos con un cable.', en: 'Place a switch and an LED and join them with a wire.' },
    hint: { es: 'Arrastrá las piezas desde la paleta y tirá un cable del círculo de salida al de entrada.', en: 'Drag the parts from the palette and pull a wire from the output circle to the input circle.' },
    answer: ([a]) => [a],
  },
  {
    id: 'tut-half', group: 'tutorial', inputs: ['A', 'B'], outputs: ['SUM', 'CARRY'],
    title: { es: 'Paso 2: sumar dos bits', en: 'Step 2: add two bits' },
    goal: { es: 'Sumá A y B: SUM arriba, CARRY abajo.', en: 'Add A and B: SUM on top, CARRY below.' },
    hint: { es: 'Una XOR da la suma y una AND da el acarreo. Después guardalo como chip («Guardar como chip») para usarlo en el próximo paso.', en: 'An XOR gives the sum and an AND gives the carry. Then save it as a chip (“Save as chip”) to use in the next step.' },
    answer: ([a, b]) => [a ^ b, a & b],
  },
  {
    id: 'tut-full', group: 'tutorial', inputs: ['A', 'B', 'CIN'], outputs: ['SUM', 'COUT'],
    title: { es: 'Paso 3: sumar con acarreo', en: 'Step 3: add with a carry' },
    goal: { es: 'Sumá tres bits: A, B y el acarreo que viene de la columna anterior.', en: 'Add three bits: A, B and the carry from the previous column.' },
    hint: { es: 'Dos de tus semisumadores y una OR alcanzan. Guardalo también como chip.', en: 'Two of your half adders and an OR are enough. Save this one as a chip too.' },
    answer: ([a, b, c]) => [a ^ b ^ c, (a & b) | (c & (a ^ b))],
  },
  {
    id: 'tut-add2', group: 'tutorial', inputs: ['A1', 'A0', 'B1', 'B0'], outputs: ['S2', 'S1', 'S0'],
    title: { es: 'Paso 4: sumar números de dos bits', en: 'Step 4: add two-bit numbers' },
    goal: { es: 'Sumá A (A1 A0) y B (B1 B0): el resultado va de S2, el más alto, a S0.', en: 'Add A (A1 A0) and B (B1 B0): the result goes from S2, the highest, to S0.' },
    hint: { es: 'Un semisumador para la columna de abajo y un sumador completo para la de arriba, con el acarreo pasando de una a la otra.', en: 'A half adder for the lower column and a full adder for the upper one, with the carry passing from one to the other.' },
    answer: (bits) => toBits(num(bits.slice(0, 2)) + num(bits.slice(2)), 3),
  },
  {
    id: 'tut-add4', group: 'tutorial', inputs: ['A3', 'A2', 'A1', 'A0', 'B3', 'B2', 'B1', 'B0'], outputs: ['S4', 'S3', 'S2', 'S1', 'S0'],
    title: { es: 'Paso 5: una calculadora de 4 bits', en: 'Step 5: a 4-bit calculator' },
    goal: { es: 'Sumá dos números de 4 bits: S4 es el más alto.', en: 'Add two 4-bit numbers: S4 is the highest.' },
    hint: { es: 'Es lo mismo otra vez: un semisumador y tres sumadores completos en cadena.', en: 'The same idea again: a half adder and three full adders in a chain.' },
    after: {
      es: '¡Armaste una calculadora desde cero! Ahora conectale una pieza «Hex» a las salidas, o abrí el ejemplo «Sumador de 4 bits» para compararlo con el tuyo.',
      en: 'You built a calculator from scratch! Now connect a “Hex” part to the outputs, or open the “4-bit adder” example to compare it with yours.',
    },
    answer: (bits) => toBits(num(bits.slice(0, 4)) + num(bits.slice(4)), 5),
  },
];

export interface Verdict {
  ok: boolean;
  /** What is wrong, as a code the interface turns into text. */
  problem?: 'inputs' | 'outputs' | 'parts' | 'size' | 'wrong';
  /** Details: counts for pin problems, the part type that is not allowed, or the failing row. */
  expected?: number;
  found?: number;
  type?: string;
  row?: { inputs: number[]; expected: (number | null)[]; got: number[] };
}

/** The gate types used by `circuit` and by the chips inside it, at any depth. */
function typesUsed(circuit: Circuit, resolve: ChipResolver, seen = new Set<string>()): Set<string> {
  const found = new Set<string>();
  for (const part of circuit.parts) {
    const id = chipId(part.type);
    if (id === undefined) {
      if (isGate(part.type)) found.add(part.type);
    } else if (!seen.has(id)) {
      seen.add(id);
      const chip = resolve(id);
      if (chip) typesUsed(chip.circuit, resolve, seen).forEach((type) => found.add(type));
    }
  }
  return found;
}

/** How many gates `circuit` has, counting each use of a chip with everything inside it. */
export function gateCount(circuit: Circuit, resolve: ChipResolver, depth = 0): number {
  if (depth > 20) return 0;
  return circuit.parts.reduce((sum, part) => {
    const id = chipId(part.type);
    if (id === undefined) return sum + (isGate(part.type) ? 1 : 0);
    const chip = resolve(id);
    return sum + (chip ? gateCount(chip.circuit, resolve, depth + 1) : 0);
  }, 0);
}

/**
 * The ports in the order the challenge lists them: each one is the port that carries its label, and the position
 * (top to bottom) is used only when the labels do not name each port exactly once.
 */
function inOrder(found: Part[], names: string[]): Part[] {
  const norm = (text?: string) => (text ?? '').trim().toLowerCase();
  const byLabel = names.map((name) => found.filter((part) => norm(part.label) === norm(name)));
  // Only a circuit with exactly the ports the challenge lists is reordered: an extra port stays counted.
  return found.length === names.length && byLabel.every((list) => list.length === 1) && new Set(byLabel.map((list) => list[0])).size === names.length ? byLabel.map((list) => list[0]) : found;
}

/** Tries the circuit with every combination of inputs and compares it with the challenge. */
export function check(challenge: Challenge, circuit: Circuit, resolve: ChipResolver): Verdict {
  const found = chipPorts({ id: '', name: '', circuit });
  const ports = { inputs: inOrder(found.inputs, challenge.inputs), outputs: inOrder(found.outputs, challenge.outputs) };
  if (ports.inputs.length !== challenge.inputs.length) return { ok: false, problem: 'inputs', expected: challenge.inputs.length, found: ports.inputs.length };
  if (ports.outputs.length !== challenge.outputs.length) return { ok: false, problem: 'outputs', expected: challenge.outputs.length, found: ports.outputs.length };
  if (challenge.only) {
    const extra = [...typesUsed(circuit, resolve)].find((type) => !challenge.only!.includes(type));
    if (extra) return { ok: false, problem: 'parts', type: extra };
  }
  // The wires take no time while checking: the circuit is judged by what it computes, not by how long it takes.
  const delay = getWireDelay();
  setWireDelay(0);
  try {
    return run(challenge, circuit, resolve, ports);
  } finally {
    setWireDelay(delay);
  }
}

function run(challenge: Challenge, circuit: Circuit, resolve: ChipResolver, ports: { inputs: Part[]; outputs: Part[] }): Verdict {
  const sim = new Simulator(structuredClone(circuit), resolve);
  const n = challenge.inputs.length;
  // A table is every combination of inputs; a sequence is the steps it lists, in order.
  const steps = challenge.sequence ?? Array.from({ length: 1 << n }, (_, row) => {
    const set = challenge.inputs.map((_, i) => (row >> (n - 1 - i)) & 1);
    return { set, expect: challenge.answer!(set) };
  });
  for (const { set, expect } of steps) {
    ports.inputs.forEach((part, i) => sim.setSource(part.id, !!set[i]));
    sim.advance(50);
    const got = ports.outputs.map((part) => sim.pin(part.id, 'i', 0));
    if (got.some((value, i) => expect[i] !== null && value !== expect[i])) return { ok: false, problem: 'wrong', row: { inputs: set, expected: expect, got } };
  }
  if (challenge.max !== undefined) {
    const used = gateCount(circuit, resolve);
    if (used > challenge.max) return { ok: false, problem: 'size', expected: challenge.max, found: used };
  }
  return { ok: true };
}
