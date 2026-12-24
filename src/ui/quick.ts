/** A search box over a list of actions, opened with Ctrl+K (like VS Code's quick open). */
export interface Entry {
  label: string;
  group: string;
  run: () => void;
}

let box: HTMLElement | null = null;

function closeQuick(): void {
  box?.remove();
  box = null;
}

/** Lower is better; null when the text does not match. */
function score(label: string, query: string): number | null {
  const text = label.toLowerCase();
  const found = text.indexOf(query);
  if (found >= 0) return found;
  // Letters in order, not together: "dff" finds "D flip-flop".
  let at = 0;
  for (const letter of query) {
    at = text.indexOf(letter, at) + 1;
    if (!at) return null;
  }
  return 100 + at;
}

export function openQuick(entries: Entry[], placeholder: string, none: string): void {
  closeQuick();
  box = document.createElement('div');
  box.className = 'quick';
  box.innerHTML = '<div class="quick-box"><input autocomplete="off" spellcheck="false" /><ul></ul></div>';
  const input = box.querySelector('input')!;
  const list = box.querySelector('ul')!;
  input.placeholder = placeholder;
  let shown: Entry[] = [];
  let index = 0;

  function draw(): void {
    const query = input.value.trim().toLowerCase();
    shown = query
      ? entries
          .map((entry) => ({ entry, rank: score(entry.label, query) }))
          .filter((it): it is { entry: Entry; rank: number } => it.rank !== null)
          .sort((a, b) => a.rank - b.rank)
          .map((it) => it.entry)
      : entries;
    shown = shown.slice(0, 40);
    index = Math.min(index, Math.max(0, shown.length - 1));
    list.replaceChildren(
      ...shown.map((entry, i) => {
        const row = document.createElement('li');
        row.className = i === index ? 'on' : '';
        const label = document.createElement('span');
        label.textContent = entry.label;
        const group = document.createElement('small');
        group.textContent = entry.group;
        row.append(label, group);
        row.addEventListener('pointerdown', (event) => {
          event.preventDefault();
          choose(entry);
        });
        return row;
      }),
    );
    if (!shown.length) list.innerHTML = `<li class="none">${none}</li>`;
    list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }

  function choose(entry: Entry): void {
    closeQuick();
    entry.run();
  }

  input.addEventListener('input', () => {
    index = 0;
    draw();
  });
  input.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Escape') closeQuick();
    else if (event.key === 'Enter' && shown[index]) choose(shown[index]);
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      index = (index + (event.key === 'ArrowDown' ? 1 : -1) + shown.length) % Math.max(1, shown.length);
      draw();
    } else return;
    event.preventDefault();
  });
  // Clicking outside, or leaving the field, closes it.
  box.addEventListener('pointerdown', (event) => {
    if (event.target === box) closeQuick();
  });
  // Only this box: a new one opened within the 100 ms is not its to close.
  const mine = box;
  input.addEventListener('blur', () =>
    setTimeout(() => {
      if (box === mine) closeQuick();
    }, 100),
  );
  document.body.append(box);
  draw();
  input.focus();
}
