/** Interface texts. Spanish is the reference: English must have the same keys. */
const es = {
  new: 'Nuevo',
  save: 'Guardar',
  saveAs: 'Guardar como…',
  undo: 'Deshacer',
  fit: 'Centrar',
  play: '▶ Correr',
  pause: '⏸ Pausar',
  step: 'Paso',
  speed: 'Velocidad del reloj',
  slow: '0,5 Hz',
  export: 'Exportar',
  import: 'Importar',
  otherLanguage: 'English',
  title: 'Micro Lab · Circuitos y señales',
  toLight: 'Modo claro',
  toDark: 'Modo oscuro',
  name: 'Nombre',
  empty:
    'Arrastrá piezas desde la izquierda y unilas tirando de un punto a otro.<br />O tocá «abrir» en un ejemplo para verlo funcionar.',
  help: 'Doble clic: entrar a un chip · Clic central o Supr: borrar · Ctrl+D: duplicar · Rueda: zoom · Clic derecho: mover la vista',

  switch: 'Interruptor',
  button: 'Botón',
  clock: 'Reloj',
  led: 'Luz',
  hex: 'Display hex',
  probe: 'Sonda',
  analyzer: 'Analizador de ondas',
  clear: 'Limpiar',
  program: 'Programa',
  blink: 'Parpadeo (D13)',
  counter: 'Contador (D8–D13)',
  echo: 'D13 copia D2',
  custom: 'Mi archivo .hex',
  loadHex: 'Cargar .hex…',
  hexFailed: 'No se pudo cargar el programa: {error}',
  io: 'Entradas y salidas',
  gates: 'Compuertas',
  micro: 'Micro y señales',
  microExamples: 'Ejemplos del micro',
  isNew: 'nuevo',
  mine: 'Mis circuitos',
  examples: 'Ejemplos',
  none: 'Todavía no guardaste ninguno.',
  open: 'abrir',
  openTitle: 'Abrir para ver o editar',
  delete: 'Borrar',
  untitled: 'Sin nombre',
  deletedChip: '¿chip borrado?',
  inputPrefix: 'E',
  outputPrefix: 'S',

  oscillates: '⚠ El circuito oscila: hay un lazo que nunca se estabiliza.',
  readOnly: 'Viendo el interior de un chip en vivo (solo lectura).',
  recursion: 'Ese chip contiene al circuito que estás editando: no puede ir adentro de sí mismo.',
  discard: 'Hay cambios sin guardar. ¿Descartarlos?',
  emptyCircuit: 'El circuito está vacío.',
  chipName: 'Nombre del chip:',
  usedBy: 'No se puede borrar: lo usan {names}.',
  onBoard: 'No se puede borrar: está en la mesa.',
  confirmDelete: '¿Borrar "{name}" de tu librería?',
  imported: 'Se importaron {count} circuitos.',
  importFailed: 'No se pudo importar: {error}',
  badFile: 'El archivo no es una librería de Logic Lab.',

  'ex-half-adder': 'Medio sumador',
  'ex-full-adder': 'Sumador completo',
  'ex-adder-4': 'Sumador de 4 bits',
  'ex-mux-4': 'Multiplexor 4 a 1',
  'ex-alu-bit': 'ALU de 1 bit',
  'ex-alu-4': 'ALU de 4 bits',
  'ex-sr-latch': 'Latch SR',
  'ex-d-latch': 'Latch D',
  'ex-d-flip-flop': 'Flip-flop D',
  'ex-register-4': 'Registro de 4 bits',
  'ex-counter-4': 'Contador de 4 bits',
  'ex-waves': 'Ondas del contador',
  'ex-blink': 'Arduino: parpadeo',
  'ex-binary': 'Arduino: contador',
  'ex-echo': 'Arduino: botón y luz',
};

export type Key = keyof typeof es;

const en: Record<Key, string> = {
  new: 'New',
  save: 'Save',
  saveAs: 'Save as…',
  undo: 'Undo',
  fit: 'Fit',
  play: '▶ Run',
  pause: '⏸ Pause',
  step: 'Step',
  speed: 'Clock speed',
  slow: '0.5 Hz',
  export: 'Export',
  import: 'Import',
  otherLanguage: 'Español',
  title: 'Micro Lab · Circuits and signals',
  toLight: 'Light mode',
  toDark: 'Dark mode',
  name: 'Name',
  empty: 'Drag parts from the left and pull a wire from one pin to another.<br />Or press “open” on an example to watch it run.',
  help: 'Double click: enter a chip · Middle click or Del: delete · Ctrl+D: duplicate · Wheel: zoom · Right drag: move the view',

  switch: 'Switch',
  button: 'Button',
  clock: 'Clock',
  led: 'Light',
  hex: 'Hex display',
  probe: 'Probe',
  analyzer: 'Wave analyzer',
  clear: 'Clear',
  program: 'Program',
  blink: 'Blink (D13)',
  counter: 'Counter (D8–D13)',
  echo: 'D13 follows D2',
  custom: 'My .hex file',
  loadHex: 'Load .hex…',
  hexFailed: 'Could not load the program: {error}',
  io: 'Inputs and outputs',
  gates: 'Gates',
  micro: 'Micro and signals',
  microExamples: 'Micro examples',
  isNew: 'new',
  mine: 'My circuits',
  examples: 'Examples',
  none: 'Nothing saved yet.',
  open: 'open',
  openTitle: 'Open to see or edit',
  delete: 'Delete',
  untitled: 'Untitled',
  deletedChip: 'deleted chip?',
  inputPrefix: 'I',
  outputPrefix: 'O',

  oscillates: '⚠ The circuit oscillates: a loop never settles.',
  readOnly: 'Watching the inside of a chip live (read only).',
  recursion: 'That chip contains the circuit you are editing: it cannot go inside itself.',
  discard: 'There are unsaved changes. Discard them?',
  emptyCircuit: 'The circuit is empty.',
  chipName: 'Chip name:',
  usedBy: 'Cannot delete: it is used by {names}.',
  onBoard: 'Cannot delete: it is on the board.',
  confirmDelete: 'Delete "{name}" from your library?',
  imported: 'Imported {count} circuits.',
  importFailed: 'Could not import: {error}',
  badFile: 'The file is not a Logic Lab library.',

  'ex-half-adder': 'Half adder',
  'ex-full-adder': 'Full adder',
  'ex-adder-4': '4-bit adder',
  'ex-mux-4': '4-to-1 multiplexer',
  'ex-alu-bit': '1-bit ALU',
  'ex-alu-4': '4-bit ALU',
  'ex-sr-latch': 'SR latch',
  'ex-d-latch': 'D latch',
  'ex-d-flip-flop': 'D flip-flop',
  'ex-register-4': '4-bit register',
  'ex-counter-4': '4-bit counter',
  'ex-waves': 'Counter waveforms',
  'ex-blink': 'Arduino: blink',
  'ex-binary': 'Arduino: counter',
  'ex-echo': 'Arduino: button and light',
};

export type Language = 'es' | 'en';

const STORAGE_KEY = 'micro-lab.language';

function initial(): Language {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved === 'es' || saved === 'en') return saved;
  return navigator.language.startsWith('es') ? 'es' : 'en';
}

export let language: Language = initial();

export function setLanguage(next: Language): void {
  language = next;
  localStorage.setItem(STORAGE_KEY, next);
}

/** Text for a key, with `{placeholders}` replaced. */
export function t(key: Key, values: Record<string, string | number> = {}): string {
  const text = (language === 'es' ? es : en)[key];
  return text.replace(/\{(\w+)\}/g, (match, name: string) => String(values[name] ?? match));
}
