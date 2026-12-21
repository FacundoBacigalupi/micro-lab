import type { Key } from './i18n';

/** The themes, in the order of the menu. Their colours are in themes.css, selected by `data-theme`. */
export const THEMES = [
  { id: 'dark', label: 'themeDark' },
  { id: 'light', label: 'themeLight' },
  { id: 'midnight', label: 'themeMidnight' },
  { id: 'dracula', label: 'themeDracula' },
  { id: 'nord', label: 'themeNord' },
  { id: 'solarized', label: 'themeSolarized' },
  { id: 'forest', label: 'themeForest' },
  { id: 'paper', label: 'themePaper' },
  { id: 'contrast', label: 'themeContrast' },
] as const satisfies readonly { id: string; label: Key }[];

export type Theme = (typeof THEMES)[number]['id'];

const STORAGE_KEY = 'micro-lab.theme';

function initial(): Theme {
  const saved = localStorage.getItem(STORAGE_KEY);
  const known = THEMES.find((it) => it.id === saved);
  if (known) return known.id;
  return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export let theme: Theme = initial();
document.documentElement.dataset.theme = theme;

export function setTheme(next: Theme): void {
  theme = next;
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(STORAGE_KEY, theme);
}
