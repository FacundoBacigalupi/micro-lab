import type { Change } from '../engine/analyzer';
import { escapeHtml } from './draw';

export interface Channel {
  name: string;
  changes: readonly Change[];
}

const ROW = 34;
/** The room for the names: as much as the longest one needs, between these two. */
const NAMES_WIDTH = 70;
const NAMES_MOST = 190;
/** About how wide a letter of a name is, and the space around the name. */
const LETTER = 7.5;
const AROUND = 18;
const AXIS = 16;

/** How much of the chart, from its left edge, the names of the channels take. */
export const namesWidth = (channels: Channel[]): number => Math.min(NAMES_MOST, Math.max(NAMES_WIDTH, ...channels.map(({ name }) => [...name].length * LETTER + AROUND)));

/** A name that fits in `width`: the middle goes, since the probe is at the end and the chip it is in at the start. */
export function shortName(name: string, width: number): string {
  const letters = [...name];
  const most = Math.floor((width - AROUND) / LETTER);
  if (letters.length <= most) return name;
  const end = Math.min(letters.length - name.lastIndexOf('.'), most >> 1);
  return `${letters.slice(0, most - 1 - end).join('').trimEnd()}…${letters.slice(-end).join('')}`;
}

/** Simulated time under the horizontal position `x` of the chart. */
export function timeAt(x: number, now: number, span: number, width: number, names = NAMES_WIDTH): number {
  const start = Math.max(0, now - span);
  const plot = Math.max(10, width - names - 10);
  return start + ((x - names) / plot) * span;
}

/** The edge of any channel nearest to `time`, if it is within `reach` milliseconds. */
export function snapToEdge(channels: Channel[], time: number, reach: number): number {
  let best = time;
  let distance = reach;
  for (const { changes } of channels) {
    for (const change of changes) {
      if (Math.abs(change.time - time) < distance) {
        distance = Math.abs(change.time - time);
        best = change.time;
      }
    }
  }
  return best;
}

/** SVG contents of the analyzer: one square wave per channel, newest on the right; `cursors` are drawn as vertical lines. */
export function drawWaves(channels: Channel[], now: number, span: number, width: number, cursors: number[] = []): { svg: string; height: number } {
  const start = Math.max(0, now - span);
  const names = namesWidth(channels);
  const plot = Math.max(10, width - names - 10);
  const x = (time: number) => names + ((time - start) / span) * plot;
  const height = channels.length * ROW + AXIS;
  let svg = '';

  // One grid line per second, or every five on long spans.
  const step = span > 8000 ? 5000 : 1000;
  for (let time = Math.ceil(start / step) * step; time <= start + span; time += step) {
    svg += `<path class="grid" d="M${x(time)} 0 V${height - AXIS}"/><text class="time" x="${x(time)}" y="${height - 4}">${time / 1000}s</text>`;
  }

  channels.forEach(({ name, changes }, row) => {
    const y = (value: number) => row * ROW + (value ? 7 : 27);
    let path = '';
    // Skip what is older than the window (keeping the level at its start), by bisection: a bus leaves millions of changes.
    let low = 0;
    let high = changes.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (changes[middle].time <= start) low = middle + 1;
      else high = middle;
    }
    let first = Math.max(0, low - 1);
    if (changes[first] && changes[first].time <= start) {
      path = `M${x(start)} ${y(changes[first].value)}`;
      first++;
    }
    // Changes closer than a pixel are drawn as one bar, as a logic analyzer does when it is zoomed out.
    let lastX = -Infinity;
    let level = 0;
    let dense = false;
    const flush = () => {
      if (dense) path += ` V${y(1)} V${y(0)} V${y(level)}`;
      dense = false;
    };
    for (let i = first; i < changes.length; i++) {
      const { time, value } = changes[i];
      const px = x(time);
      if (path && px - lastX < 0.6) {
        dense = true;
        level = value;
        continue;
      }
      flush();
      path += path ? ` H${px} V${y(value)}` : `M${px} ${y(value)}`;
      lastX = px;
    }
    flush();
    if (path) path += ` H${x(now)}`;
    svg += `<text class="channel" x="8" y="${row * ROW + 22}">${escapeHtml(shortName(name, names))}<title>${escapeHtml(name)}</title></text><path class="wave-line" d="${path}"/>`;
  });
  cursors.forEach((time, i) => {
    if (time < start || time > start + span) return;
    svg += `<path class="cursor" d="M${x(time)} 0 V${height - AXIS}"/><text class="cursor-name" x="${x(time) + 4}" y="12">${'AB'[i]}</text>`;
  });
  return { svg, height };
}
