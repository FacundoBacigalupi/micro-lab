/** One element of a drawing: its name, which tells it apart from the others, and its SVG (exactly one element). */
export type Item = [name: string, markup: string];

/**
 * Draws a list of elements inside a `<g>`, touching only the ones whose markup changed since the last time: parsing and laying out
 * a big circuit again for each wire that flips costs more than simulating it.
 *
 * Elements are drawn in the order of the list. An element that moves in the order should change its name when it does (a wire that goes
 * live): it is then taken out and put in its new place, while the others stay where they are.
 */
export class Scene {
  private shown = new Map<string, { markup: string; node: Element }>();

  constructor(private readonly root: SVGGElement) {}

  /** Empties the drawing. */
  clear(): void {
    this.shown.clear();
    this.root.innerHTML = '';
  }

  draw(items: Item[]): void {
    const next = new Map<string, { markup: string; node: Element }>();
    const fresh: { name: string; markup: string }[] = [];
    for (const [given, markup] of items) {
      // A damaged circuit can have two parts with one id: each keeps its own element.
      let name = given;
      while (next.has(name)) name += "'";
      const before = this.shown.get(name);
      const kept = before?.markup === markup ? before : undefined;
      // The place in the order is taken now; the element comes below, once all the new ones are parsed together.
      next.set(name, kept ?? { markup, node: this.root });
      if (!kept) fresh.push({ name, markup });
    }
    for (const [name, { node }] of this.shown) if (next.get(name)?.node !== node) node.remove();
    if (fresh.length) {
      const holder = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      holder.innerHTML = fresh.map((item) => item.markup).join('');
      const nodes = [...holder.children];
      fresh.forEach(({ name }, i) => (next.get(name)!.node = nodes[i]));
    }
    let place = this.root.firstElementChild;
    for (const { node } of next.values()) {
      if (node === place) place = place.nextElementSibling;
      else this.root.insertBefore(node, place);
    }
    this.shown = next;
  }
}
