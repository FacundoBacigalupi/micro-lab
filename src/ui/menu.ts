/** A small context menu with submenus, closed by clicking elsewhere or pressing Escape. */
export type MenuItem =
  | 'separator'
  | { label: string; run?: () => void; hint?: string; disabled?: boolean; checked?: boolean; items?: MenuItem[] };

let open: HTMLElement | null = null;
let whenClosed: (() => void) | undefined;

export function closeMenu(): void {
  open?.remove();
  open = null;
  const done = whenClosed;
  whenClosed = undefined;
  done?.();
}

function build(items: MenuItem[]): HTMLElement {
  const menu = document.createElement('div');
  menu.className = 'menu';
  for (const item of items) {
    if (item === 'separator') {
      menu.append(Object.assign(document.createElement('hr')));
      continue;
    }
    const row = document.createElement('div');
    row.className = 'menu-item' + (item.disabled ? ' disabled' : '');
    const label = document.createElement('span');
    label.textContent = (item.checked ? '✓ ' : '') + item.label;
    row.append(label);
    if (item.hint || item.items) {
      const hint = document.createElement('small');
      hint.textContent = item.items ? '▸' : (item.hint ?? '');
      row.append(hint);
    }
    if (item.items?.length) {
      const sub = build(item.items);
      sub.classList.add('submenu');
      row.append(sub);
      // Opens to the left when there is no room on the right.
      row.addEventListener('pointerenter', () => {
        sub.style.display = 'block';
        const box = sub.getBoundingClientRect();
        const room = window.innerWidth - row.getBoundingClientRect().right;
        sub.style.left = room < box.width ? 'auto' : '100%';
        sub.style.right = room < box.width ? '100%' : 'auto';
        const over = box.bottom - window.innerHeight;
        sub.style.top = over > 0 ? `${-over - 8}px` : '-4px';
      });
      row.addEventListener('pointerleave', () => (sub.style.display = 'none'));
    } else if (!item.disabled) {
      row.addEventListener('click', () => {
        closeMenu();
        item.run?.();
      });
    }
    menu.append(row);
  }
  return menu;
}

/** `onClose` runs when this menu goes away, by choosing something or by any other means. */
export function showMenu(x: number, y: number, items: MenuItem[], onClose?: () => void): void {
  closeMenu();
  whenClosed = onClose;
  const menu = build(items.filter((item, i) => !(item === 'separator' && (i === 0 || items[i - 1] === 'separator'))));
  menu.style.left = menu.style.top = '0';
  document.body.append(menu);
  const box = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - box.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - box.height - 4))}px`;
  open = menu;
}

window.addEventListener('pointerdown', (event) => {
  // The buttons of the menu bar decide for themselves, so that a second click closes the menu.
  const bar = (event.target as Element).closest?.('[data-menu-top]');
  if (open && !bar && !open.contains(event.target as Node)) closeMenu();
}, true);
window.addEventListener('keydown', (event) => {
  if (open && event.key === 'Escape') closeMenu();
}, true);
window.addEventListener('blur', closeMenu);
window.addEventListener('resize', closeMenu);
window.addEventListener('wheel', closeMenu, { passive: true });
