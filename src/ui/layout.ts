import type { Circuit, Wire } from '../engine/types';
import { pinPosition, size } from './draw';
import { faceBox } from './face';
import { route, type Point, type Request } from './router';

/** The router's view of a wire: where it leaves and arrives, and which net it belongs to. */
export function wireRequest(circuit: Circuit, wire: Wire): Request {
  const part = (id: string) => circuit.parts.find((p) => p.id === id)!;
  const end = (ref: Wire['from'], side: 'i' | 'o') => {
    const owner = part(ref.part);
    const at = pinPosition(owner, side, ref.pin);
    return { point: { x: owner.x + at.x, y: owner.y + at.y }, side: at.x === 0 ? -1 : 1 };
  };
  const from = end(wire.from, 'o');
  const to = end(wire.to, 'i');
  return { from: from.point, to: to.point, fromSide: from.side, toSide: to.side, net: `${wire.from.part}:${wire.from.pin}` };
}

/** What wires go around: every part (and the screens above a chip) but the frames, which only draw a line around other parts. */
export const obstacles = (circuit: Circuit) => circuit.parts.filter((p) => p.type !== 'frame').flatMap((p) => {
  const face = faceBox(p);
  return [{ x: p.x, y: p.y, ...size(p) }, ...(face ? [{ ...face, x: p.x + face.x, y: p.y + face.y }] : [])];
});

/** The route of every wire of a circuit, by wire id. */
export function routeCircuit(circuit: Circuit): Map<string, Point[]> {
  const paths = route(obstacles(circuit), circuit.wires.map((wire) => wireRequest(circuit, wire)));
  return new Map(circuit.wires.map((wire, i) => [wire.id, paths[i]]));
}
