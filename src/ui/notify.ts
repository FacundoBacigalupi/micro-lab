/** Notices and questions inside the page, in the colours of the theme, instead of the browser's own boxes. */
let stack: HTMLElement | null = null;

/** A short message in a corner that goes away by itself; a click closes it sooner. */
export function notify(text: string, kind: 'info' | 'error' = 'info'): void {
  if (!stack) {
    stack = document.createElement('div');
    stack.className = 'toasts';
    stack.setAttribute('role', 'status');
    document.body.append(stack);
  }
  const toast = document.createElement('div');
  toast.className = `toast ${kind}`;
  toast.textContent = text;
  const close = () => toast.remove();
  toast.addEventListener('click', close);
  stack.append(toast);
  setTimeout(close, kind === 'error' ? 7000 : 4000);
}

/** Keeps Tab inside a dialog: from the last control it goes back to the first, and Shift+Tab the other way. */
function trapTab(event: KeyboardEvent, overlay: HTMLElement): void {
  if (event.key !== 'Tab') return;
  const controls = [...overlay.querySelectorAll<HTMLElement>('input, button')];
  const at = controls.indexOf(document.activeElement as HTMLElement);
  const next = controls[(at + (event.shiftKey ? -1 : 1) + controls.length) % controls.length];
  event.preventDefault();
  event.stopPropagation();
  next?.focus();
}

/**
 * A question with two answers; Enter does what the focused button does and Escape (or clicking outside) cancels.
 * A dangerous question starts on the cancel button, so that a key pressed without reading it does not do the damage.
 */
export function ask(text: string, accept: string, cancel: string, danger = false): Promise<boolean> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'quick';
    overlay.innerHTML = `<div class="quick-box ask" role="alertdialog" aria-modal="true"><p></p><div class="buttons"><button class="cancel"></button><button class="accept ${danger ? 'danger' : 'primary'}"></button></div></div>`;
    overlay.querySelector('p')!.textContent = text;
    const yes = overlay.querySelector<HTMLButtonElement>('.accept')!;
    const no = overlay.querySelector<HTMLButtonElement>('.cancel')!;
    yes.textContent = accept;
    no.textContent = cancel;
    const done = (answer: boolean) => {
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(answer);
    };
    const onKey = (event: KeyboardEvent) => {
      trapTab(event, overlay);
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      done(event.key === 'Enter' && document.activeElement !== no);
    };
    yes.addEventListener('click', () => done(true));
    no.addEventListener('click', () => done(false));
    overlay.addEventListener('pointerdown', (event) => event.target === overlay && done(false));
    window.addEventListener('keydown', onKey, true);
    document.body.append(overlay);
    (danger ? no : yes).focus();
  });
}

/** A question answered with a line of text; `null` when cancelled. */
export function promptText(text: string, initial: string, accept: string, cancel: string): Promise<string | null> {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'quick';
    overlay.innerHTML = `<div class="quick-box ask" role="dialog" aria-modal="true"><p></p><input autocomplete="off" spellcheck="false" /><div class="buttons"><button class="cancel"></button><button class="accept primary"></button></div></div>`;
    overlay.querySelector('p')!.textContent = text;
    const input = overlay.querySelector('input')!;
    input.value = initial;
    const yes = overlay.querySelector<HTMLButtonElement>('.accept')!;
    const no = overlay.querySelector<HTMLButtonElement>('.cancel')!;
    yes.textContent = accept;
    no.textContent = cancel;
    const done = (answer: string | null) => {
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
      resolve(answer);
    };
    const onKey = (event: KeyboardEvent) => {
      trapTab(event, overlay);
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      done(event.key === 'Enter' && document.activeElement !== no ? input.value.trim() : null);
    };
    yes.addEventListener('click', () => done(input.value.trim()));
    no.addEventListener('click', () => done(null));
    overlay.addEventListener('pointerdown', (event) => event.target === overlay && done(null));
    window.addEventListener('keydown', onKey, true);
    document.body.append(overlay);
    input.focus();
    input.select();
  });
}
