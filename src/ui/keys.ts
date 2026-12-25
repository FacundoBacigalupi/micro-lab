import type { Part } from '../engine/types';

/** Keys with a name of several letters that can hold a button, and the one character that stands for each. */
const FACES: Record<string, string> = { arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓', enter: '↵', ' ': '␣' };
const NAMED = new Map(Object.entries(FACES).map(([key, face]) => [face, key]));

/** How many keys of the keyboard a part can have: one for a button, one for each key of a keypad. */
export const keyCount = (type: string): number => (type === 'button' ? 1 : type === 'keypad' ? 16 : 0);

/** The name a key is saved with (that of `KeyboardEvent.key`, in lower case), or null for one that cannot hold a button. */
export function keyName(key: string): string | null {
  const name = key.toLowerCase();
  return Object.hasOwn(FACES, name) || /^[^\s\p{C}]$/u.test(name) ? name : null;
}

/** One character that shows a key. */
export const keyFace = (key: string): string => FACES[key] ?? key.toUpperCase();

/** A list of keys as text, one character each; a space is a key of the keypad that has none. */
export const keysText = (keys: string[] = []): string => keys.map((key) => (key ? keyFace(key) : ' ')).join('');

/** The keys of a text written by `keysText` or by hand. */
export const keysOf = (text: string): string[] => [...text].map((face) => NAMED.get(face) ?? keyName(face.trim()) ?? '');

/** The list to save on a part, without what cannot be used; undefined when no key is left. */
export function cleanKeys(raw: unknown, type: string): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const keys = raw.slice(0, keyCount(type)).map((key) => (typeof key === 'string' && keyName(key)) || '');
  while (keys.length && !keys.at(-1)) keys.pop();
  return keys.length ? keys : undefined;
}

/** What a key of the keyboard holds down: the parts, with a bit for each of their keys. */
export function heldBy(parts: Part[], key: string): Map<string, number> {
  const name = keyName(key);
  const found = new Map<string, number>();
  if (name === null) return found;
  for (const part of parts) {
    const mask = (part.keys ?? []).reduce((bits, own, i) => (own === name ? bits | (1 << i) : bits), 0);
    if (mask) found.set(part.id, mask);
  }
  return found;
}
