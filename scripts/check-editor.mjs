// Drives the real editor in headless Edge (it needs `npm run dev` on port 5180): places parts, points a note at a pin,
// frames a selection, resizes the frame and removes the arrow. Prints PASS or FAIL for each step.
// Usage: node scripts/check-editor.mjs [screenshot.png]   (set EDGE to the browser's path if it is somewhere else)
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const edge = process.env.EDGE ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
// A fresh profile each time: what an earlier run left in the browser's storage would change the board.
const profile = mkdtempSync(join(tmpdir(), 'check-editor-'));
const p = spawn(edge, ['--headless=new', '--remote-debugging-port=9444', '--window-size=1400,900', '--disable-gpu', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 2500));
const list = await (await fetch('http://127.0.0.1:9444/json')).json();
const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let n = 0; const pend = new Map();
ws.onmessage = (m) => { const d = JSON.parse(m.data); pend.get(d.id)?.(d); };
const send = (method, params = {}) => new Promise((r) => { const i = ++n; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.result.value;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const mouse = async (type, x, y, button = 'left', buttons = 1) => send('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount: 1, pointerType: 'mouse' });
const click = async (x, y, button = 'left') => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, button, button === 'left' ? 1 : 2); await mouse('mouseReleased', x, y, button, 0); await wait(150); };
const centre = (sel, first = false) => ev(`(()=>{const all=[...document.querySelectorAll(${JSON.stringify(sel)})].filter(x=>x.getBoundingClientRect().width>0);const e=${first}?all[0]:all[all.length-1];if(!e)return null;const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2,r.width,r.height]})()`);
let failed = false;
const log = (ok, what) => { if (!ok) failed = true; console.log((ok ? 'PASS ' : 'FAIL ') + what); };

await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'http://localhost:5180/' });
await wait(6000);
await send('Runtime.enable');
const count = () => ev(`new Set([...document.querySelectorAll('[data-part]')].map(g=>g.dataset.part)).size`);
for (const type of ['and', 'note']) {
  await ev(`document.querySelector('#palette [data-type="${type}"]').click(); 1`);
  await wait(400);
}
await wait(300);
const parts = await ev(`new Set([...document.querySelectorAll('[data-part]')].map(g=>g.dataset.part)).size`);
log(parts === 2, 'two parts placed (' + parts + ')');

// Right click the note, choose "Point at\u2026", then click a pin of the gate.
const noteSel = await ev(`(()=>{for(const g of document.querySelectorAll('[data-part]')){if(g.querySelector('.note-text'))return g.dataset.part}return null})()`);
let [nx, ny] = await centre(`[data-part="${noteSel}"]`);
// Drag the note away from the gate first, so that nothing covers the gate's pins.
await mouse('mouseMoved', nx, ny); await mouse('mousePressed', nx, ny, 'left', 1);
for (let i = 1; i <= 6; i++) await mouse('mouseMoved', nx - i * 40, ny - i * 30, 'left', 1);
await mouse('mouseReleased', nx - 240, ny - 180, 'left', 0);
await wait(300);
[nx, ny] = await centre(`[data-part="${noteSel}"]`);
await click(nx, ny, 'right');
await wait(200);
const items = await ev(`[...document.querySelectorAll('.menu-item span')].map(s=>s.textContent)`);
log(items.includes('Point at\u2026'), 'menu has "Point at\u2026"');
const itemPos = await ev(`(()=>{const s=[...document.querySelectorAll('.menu-item span')].find(s=>s.textContent==='Point at\u2026');const r=s.getBoundingClientRect();return [r.x+5,r.y+5]})()`);
await click(...itemPos);
await wait(200);
const gateId = await ev(`(()=>{for(const g of document.querySelectorAll('[data-part]')){if(g.dataset.part!==${JSON.stringify(noteSel)})return g.dataset.part}})()`);
const pin = await centre(`[data-part="${gateId}"] [data-pin="0"][data-side="o"]`) ?? await centre(`[data-part="${gateId}"] [data-pin]`);
await click(pin[0], pin[1]);
await wait(300);
const arrow = await ev(`document.querySelectorAll('.callout-arrow').length`);
log(arrow >= 1, 'an arrow is drawn after pointing (' + arrow + ')');

// Select all, frame the selection.
await ev(`document.activeElement && document.activeElement.blur()`);
await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', modifiers: 2 });
await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', modifiers: 2 });
await wait(200);
const [gx, gy] = await centre(`[data-part="${gateId}"]`);
await click(gx, gy, 'right');
await wait(200);
const framePos = await ev(`(()=>{const s=[...document.querySelectorAll('.menu-item span')].find(s=>s.textContent==='Frame the selection');if(!s)return null;const r=s.getBoundingClientRect();return [r.x+5,r.y+5]})()`);
log(!!framePos, 'menu has "Frame the selection"');
if (framePos) await click(...framePos);
await wait(300);
const frames = await ev(`document.querySelectorAll('.frame-box').length`);
log(frames === 1, 'a frame was created (' + frames + ')');

// Resize with the grip.
const widthOf = () => ev(`(()=>{const e=document.querySelector('.frame-box');return e? e.getBoundingClientRect().width:0})()`);
const w0 = await widthOf();
const grip = await centre('[data-grip]');
log(!!grip, 'the frame has a grip');
if (grip) {
  await mouse('mouseMoved', grip[0], grip[1]);
  await mouse('mousePressed', grip[0], grip[1], 'left', 1);
  await mouse('mouseMoved', grip[0] + 60, grip[1] + 40, 'left', 1);
  await mouse('mouseMoved', grip[0] + 120, grip[1] + 80, 'left', 1);
  await mouse('mouseReleased', grip[0] + 120, grip[1] + 80, 'left', 0);
  await wait(300);
  const w1 = await widthOf();
  log(w1 > w0 + 50, `the grip resizes the frame (${Math.round(w0)} -> ${Math.round(w1)})`);
}
// Remove the arrow
const noteC = await centre(`[data-part="${noteSel}"]`);
await click(noteC[0], noteC[1], 'right');
await wait(200);
const rem = await ev(`(()=>{const s=[...document.querySelectorAll('.menu-item span')].find(s=>s.textContent==='Remove the arrow');if(!s)return null;const r=s.getBoundingClientRect();return [r.x+5,r.y+5, s.parentElement.className]})()`);
log(!!rem && !rem[2].includes('disabled'), 'remove arrow is available');
if (rem) { await click(rem[0], rem[1]); await wait(300); log((await ev(`document.querySelectorAll('.callout-arrow').length`)) === 0, 'the arrow is gone'); }
const shot = await send('Page.captureScreenshot', { format: 'png' });
(await import('node:fs')).writeFileSync(process.argv[2] ?? 'check-editor.png', Buffer.from(shot.result.data, 'base64'));
p.kill();
process.exit(failed ? 1 : 0);
