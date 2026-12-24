import { modelOf } from './models';
import { pinsOf } from './parts';
import type { ChipResolver, Circuit, Part, Wire } from './types';

/**
 * The wires that join the outputs of one part to the inputs of another, pin to pin and in order, as a bus does:
 * output 0 to input 0, output 1 to input 1, and so on until one of them runs out. The part further left is the
 * source. A board takes part with its digital pins (it has no direction, so the left one is the source). An input that already has a wire is
 * taken over by the new one.
 */
export function busWires(circuit: Circuit, resolve: ChipResolver, ids: [string, string], newId: () => string, name?: string): { wires: Wire[]; from: string; to: string } | null {
  const [a, b] = ids.map((id) => circuit.parts.find((p) => p.id === id));
  if (!a || !b) return null;
  const [source, target] = a.x <= b.x ? [a, b] : [b, a];
  // A board has its digital pins (the grouped ones, like D2 to D13) both ways; the serial, analog and late pins are left out.
  const count = (part: Part, side: 'inputs' | 'outputs') => {
    const mcu = modelOf(part.type);
    return mcu ? mcu[side].length : pinsOf(part, resolve)[side].length;
  };
  const n = Math.min(count(source, 'outputs'), count(target, 'inputs'));
  if (!n) return null;
  // A board lists its output pins in a different order than its input pins (so that old saved wires keep their pins), but a bus
  // follows the real order of the pins, D2 and up: the pin number of a wire is the index in the list that its side uses.
  const mcu = modelOf(source.type);
  const outIndex = (pin: number) => {
    const at = mcu ? mcu.outputs.indexOf(mcu.inputs[pin]) : -1;
    return at >= 0 ? at : pin;
  };
  // A pin that a chip kept empty (a deleted port) takes no wire on either side.
  const emptyOut = new Set(pinsOf(source, resolve).gaps?.outputs ?? []);
  const emptyIn = new Set(pinsOf(target, resolve).gaps?.inputs ?? []);
  const wires = Array.from({ length: n }, (_, pin) => pin)
    .filter((pin) => !emptyOut.has(outIndex(pin)) && !emptyIn.has(pin))
    .map((pin): Wire => ({
      id: newId(),
      from: { part: source.id, pin: outIndex(pin) },
      to: { part: target.id, pin },
      ...(name ? { bus: name } : {}),
    }));
  if (!wires.length) return null;
  return { wires, from: source.id, to: target.id };
}

/** The key that tells which wires are one bus: the name and the two parts it joins. */
export const busKey = (wire: Wire): string => `${wire.bus}|${wire.from.part}|${wire.to.part}`;

/** The buses of a circuit: groups of two or more wires that have a name and join the same two parts, by key. */
export function busGroups(circuit: Circuit): Map<string, Wire[]> {
  const groups = new Map<string, Wire[]>();
  for (const wire of circuit.wires) {
    if (!wire.bus) continue;
    const key = busKey(wire);
    groups.set(key, [...(groups.get(key) ?? []), wire]);
  }
  for (const [key, wires] of groups) if (wires.length < 2) groups.delete(key);
  return groups;
}

/** Whether these wires could be one bus: they all go from one part to one other part. */
export const canGroup = (wires: Wire[]): boolean =>
  wires.length >= 2 && wires.every((w) => w.from.part === wires[0].from.part && w.to.part === wires[0].to.part);

/**
 * The line that joins every pin of one end of a bus: from the first to the last of them along the side of the part, or null
 * when they are one point. A bus is drawn along its middle wire plus a trunk at each end, so the thick line reaches all its pins.
 */
export function trunkOf(points: { x: number; y: number }[]): [{ x: number; y: number }, { x: number; y: number }] | null {
  if (points.length < 2) return null;
  const first = points.reduce((a, b) => (b.y < a.y || (b.y === a.y && b.x < a.x) ? b : a));
  const last = points.reduce((a, b) => (b.y > a.y || (b.y === a.y && b.x > a.x) ? b : a));
  return first.x === last.x && first.y === last.y ? null : [first, last];
}
