import { language, t } from './ui/i18n';
import { resetBoard } from './ui/store';

/**
 * Starts the app. When it fails (usually a stored value that is damaged) the page would stay blank, so it says so and
 * offers to reset the open boards and the panel; the saved circuits are kept.
 */
async function start(): Promise<void> {
  try {
    await import('./main');
  } catch (error) {
    console.error(error);
    const box = document.createElement('div');
    box.setAttribute('role', 'alert');
    box.style.cssText = 'position:fixed;inset:0;display:grid;place-content:center;gap:16px;padding:24px;background:#111;color:#eee;font:16px system-ui;text-align:center;z-index:99999';
    box.lang = language;
    const message = document.createElement('p');
    message.textContent = t('startFailed');
    const button = document.createElement('button');
    button.textContent = t('startReset');
    button.style.cssText = 'font:inherit;padding:8px 16px;cursor:pointer';
    button.addEventListener('click', () => {
      resetBoard();
      location.reload();
    });
    box.append(message, button);
    document.body.append(box);
  }
}

void start();
