export type Theme = 'dark' | 'light';

const STORAGE_KEY = 'micro-lab.theme';

function initial(): Theme {
  const saved = localStorage.getItem(STORAGE_KEY);
  if (saved === 'dark' || saved === 'light') return saved;
  return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

/** The colours of each theme are CSS variables selected by `data-theme`. */
export let theme: Theme = initial();
document.documentElement.dataset.theme = theme;

export function setTheme(next: Theme): void {
  theme = next;
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(STORAGE_KEY, theme);
}
