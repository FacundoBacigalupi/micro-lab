import type { Change } from '../engine/analyzer';
import { escapeHtml } from './draw';

export interface Channel {
  name: string;
  changes: readonly Change[];
}

const ROW = 34;
const NAMES_WIDTH = 70;
const AXIS = 16;

/** Simulated time under the horizontal position `x` of the chart. */
export function timeAt(x: number, now: number, span: number, width: number): number {
  const start = Math.max(0, now - span);
  const plot = Math.max(10, width - NAMES_WIDTH - 10);
  return start + ((x - NAMES_WIDTH) / plot) * span;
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
  const plot = Math.max(10, width - NAMES_WIDTH - 10);
  const x = (time: number) => NAMES_WIDTH + ((time - start) / span) * plot;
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
    for (const { time, value } of changes) {
      if (time <= start) path = `M${x(start)} ${y(value)}`;
      else path += path ? ` H${x(time)} V${y(value)}` : `M${x(time)} ${y(value)}`;
    }
    if (path) path += ` H${x(now)}`;
    svg += `<text class="channel" x="8" y="${row * ROW + 22}">${escapeHtml(name)}</text><path class="wave-line" d="${path}"/>`;
  });
  cursors.forEach((time, i) => {
    if (time < start || time > start + span) return;
    svg += `<path class="cursor" d="M${x(time)} 0 V${height - AXIS}"/><text class="cursor-name" x="${x(time) + 4}" y="12">${'AB'[i]}</text>`;
  });
  return { svg, height };
}
