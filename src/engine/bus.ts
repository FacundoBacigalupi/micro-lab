import { modelOf } from './models';
import { pinsOf } from './parts';
import type { ChipResolver, Circuit, Wire } from './types';

/**
 * The wires that join the outputs of one part to the inputs of another, pin to pin and in order, as a bus does:
 * output 0 to input 0, output 1 to input 1, and so on until one of them runs out. The part further left is the
 * source. Boards are left out, as their pins are both inputs and outputs. An input that already has a wire is
 * taken over by the new one.
 */
export function busWires(circuit: Circuit, resolve: ChipResolver, ids: [string, string], newId: () => string): { wires: Wire[]; from: string; to: string } | null {
  const [a, b] = ids.map((id) => circuit.parts.find((p) => p.id === id));
  if (!a || !b || modelOf(a.type) || modelOf(b.type)) return null;
  const [source, target] = a.x <= b.x ? [a, b] : [b, a];
  const outputs = pinsOf(source, resolve).outputs.length;
  const inputs = pinsOf(target, resolve).inputs.length;
  const count = Math.min(outputs, inputs);
  if (!count) return null;
  const wires = Array.from({ length: count }, (_, pin): Wire => ({
    id: newId(),
    from: { part: source.id, pin },
    to: { part: target.id, pin },
  }));
  return { wires, from: source.id, to: target.id };
}
