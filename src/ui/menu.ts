/** A small context menu with submenus, closed by clicking elsewhere or pressing Escape, and moved with the arrow keys and Enter. */
export type MenuItem =
  | 'separator'
  | { label: string; run?: () => void; hint?: string; disabled?: boolean; checked?: boolean; items?: MenuItem[] };

let open: HTMLElement | null = null;
let whenClosed: (() => void) | undefined;
/** The menu (or submenu) the arrow keys move in. */
let level: HTMLElement | null = null;

export function closeMenu(): void {
  open?.remove();
  open = null;
  level = null;
  const done = whenClosed;
  whenClosed = undefined;
  done?.();
}

function build(items: MenuItem[]): HTMLElement {
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.setAttribute('role', 'menu');
  for (const item of items) {
    if (item === 'separator') {
      const line = document.createElement('hr');
      line.setAttribute('role', 'separator');
      menu.append(line);
      continue;
    }
    const row = document.createElement('div');
    row.className = 'menu-item' + (item.disabled ? ' disabled' : '');
    row.setAttribute('role', item.checked === undefined ? 'menuitem' : 'menuitemcheckbox');
    if (item.checked !== undefined) row.setAttribute('aria-checked', String(item.checked));
    if (item.disabled) row.setAttribute('aria-disabled', 'true');
    if (item.items) row.setAttribute('aria-haspopup', 'menu');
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
const rowsOf = (menu: HTMLElement) => [...menu.children].filter((row): row is HTMLElement => row.classList.contains('menu-item') && !row.classList.contains('disabled'));
const focusOn = (menu: HTMLElement, row?: HTMLElement) => {
  for (const other of menu.querySelectorAll('.menu-item.focus')) other.classList.remove('focus');
  row?.classList.add('focus');
};

window.addEventListener('keydown', (event) => {
  if (!open) return;
  if (event.key === 'Escape') return closeMenu();
  const menu = level ?? open;
  const rows = rowsOf(menu);
  const at = rows.findIndex((row) => row.classList.contains('focus'));
  const stop = () => {
    event.preventDefault();
    event.stopPropagation();
  };
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    stop();
    if (!rows.length) return;
    const next = event.key === 'ArrowDown' ? (at + 1) % rows.length : (at <= 0 ? rows.length : at) - 1;
    focusOn(menu, rows[next]);
  } else if (event.key === 'ArrowRight' && at >= 0) {
    // Opens the submenu of the row, if it has one, and moves into it.
    const sub = rows[at].querySelector<HTMLElement>(':scope > .submenu');
    if (!sub) return;
    stop();
    rows[at].dispatchEvent(new Event('pointerenter'));
    level = sub;
    focusOn(sub, rowsOf(sub)[0]);
  } else if (event.key === 'ArrowLeft' && menu !== open) {
    stop();
    const row = menu.parentElement!;
    row.dispatchEvent(new Event('pointerleave'));
    level = row.parentElement;
    focusOn(menu);
  } else if ((event.key === 'Enter' || event.key === ' ') && at >= 0) {
    stop();
    rows[at].click();
  }
}, true);
window.addEventListener('blur', closeMenu);
window.addEventListener('resize', closeMenu);
window.addEventListener('wheel', closeMenu, { passive: true });
