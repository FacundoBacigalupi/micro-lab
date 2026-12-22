// Drives the real editor in headless Edge (it needs `npm run dev` on port 5180): places parts, points a note at a pin,
// frames a selection, resizes the frame and removes the arrow; then drags parts, wires them, undoes and redoes, toggles a
// switch and deletes. Prints PASS or FAIL for each step.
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

// Dragging parts, wiring, undo and redo, toggling a switch and deleting: on a clean board.
await ev(`document.activeElement && document.activeElement.blur()`);
const drag = async (from, to) => {
  await mouse('mouseMoved', from[0], from[1]);
  await mouse('mousePressed', from[0], from[1], 'left', 1);
  for (let i = 1; i <= 6; i++) await mouse('mouseMoved', from[0] + ((to[0] - from[0]) * i) / 6, from[1] + ((to[1] - from[1]) * i) / 6, 'left', 1);
  await mouse('mouseReleased', to[0], to[1], 'left', 0);
  await wait(250);
};
const key = async (k, code, modifiers = 0) => {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, modifiers });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, modifiers });
  await wait(250);
};
await key('a', 'KeyA', 2);
await key('Delete', 'Delete');
// Only the parts drawn on the board (an element of another kind may carry the same attribute while it fades out).
const ids = () => ev(`[...new Set([...document.querySelectorAll('.part[data-part]')].map(g=>g.dataset.part))]`);
const wires = () => ev(`document.querySelectorAll('[data-wire]').length`);
for (const type of ['switch', 'led']) {
  await ev(`document.querySelector('#palette [data-type="${type}"]').click(); 1`);
  await wait(300);
}
const swId = await ev(`[...document.querySelectorAll('[data-part]')].find(g=>g.querySelector('[data-side="o"]')).dataset.part`);
const ledId = await ev(`[...document.querySelectorAll('[data-part]')].find(g=>!g.querySelector('[data-side="o"]')).dataset.part`);
const before = await centre(`[data-part="${ledId}"]`);
await drag(before, [before[0] + 200, before[1] + 20]);
const after = await centre(`[data-part="${ledId}"]`);
log((await ids()).length === 2, 'the board was cleared and has the two new parts');
log(Math.abs(after[0] - before[0] - 200) < 30, `a part follows the mouse when dragged (${Math.round(after[0] - before[0])} px)`);
// The switch may sit on top of the light: move it away to the left.
const sw0 = await centre(`[data-part="${swId}"]`);
await drag(sw0, [sw0[0] - 150, sw0[1]]);
const out = await centre(`[data-part="${swId}"] [data-pin="0"][data-side="o"]`);
const inn = await centre(`[data-part="${ledId}"] [data-pin="0"][data-side="i"]`);
log(!!out && !!inn, 'the switch has an output pin and the light an input pin');
if (out && inn) {
  await drag(out, inn);
  log((await wires()) === 1, 'dragging from a pin to another makes a wire (' + (await wires()) + ')');
  await key('z', 'KeyZ', 2);
  log((await wires()) === 0, 'undo removes the wire (' + (await wires()) + ')');
  await key('Z', 'KeyZ', 10);
  log((await wires()) === 1, 'redo brings it back (' + (await wires()) + ')');
  const body = await centre(`[data-part="${swId}"]`);
  await click(body[0], body[1]);
  const high = await ev(`document.querySelectorAll('.wire.high').length`);
  log(high === 1, 'turning the switch on lights the wire (' + high + ')');
  // Pulses along the wires: turned on in the Simulation menu, a change of level sends one down the wire.
  await ev(`document.querySelector('[data-menu-top="sim"]').click(); 1`); await wait(300);
  const pulseItem = await ev(`(()=>{const s=[...document.querySelectorAll('.menu-item span')].find(s=>s.textContent==='Pulses travelling along wires');if(!s)return null;const r=s.getBoundingClientRect();return [r.x+5,r.y+5]})()`);
  log(!!pulseItem, 'the Simulation menu offers pulses along the wires');
  if (pulseItem) {
    await click(pulseItem[0], pulseItem[1]);
    await click(body[0], body[1]);
    const seen = await ev(`document.querySelectorAll('.wire .pulse').length`);
    log(seen >= 1, 'a pulse travels along the wire when the switch changes (' + seen + ')');
    await wait(1200);
    log((await ev(`document.querySelectorAll('.wire .pulse').length`)) === 0, 'the pulse is gone after it arrives');
    await click(body[0], body[1]);
    await click(body[0], body[1]);
  }
}
// The right half of the light, away from the wire that comes in on its left.
const ledBox = await centre(`[data-part="${ledId}"]`);
await click(ledBox[0] + ledBox[2] * 0.25, ledBox[1]);
await key('Delete', 'Delete');
log((await ids()).length === 1 && (await wires()) === 0, 'deleting the light removes it and its wire (' + (await ids()).length + ' parts, ' + (await wires()) + ' wires)');
await key('z', 'KeyZ', 2);
log((await ids()).length === 2 && (await wires()) === 1, 'undo brings the light and the wire back');

// The selection of a tab is kept while another tab is shown.
const picked = await ev(`document.querySelectorAll('.part.selected').length`);
await click(...(await centre(`[data-part="${ledId}"]`)).slice(0, 2));
const mine = await ev(`[...document.querySelectorAll('.part.selected')].map(g=>g.dataset.part).join()`);
await ev(`document.querySelector('#tabs [data-tab="new"]').click(); 1`); await wait(400);
await ev(`document.querySelector('#tabs [data-tab="0"]').click(); 1`); await wait(400);
log(mine !== '' && (await ev(`[...document.querySelectorAll('.part.selected')].map(g=>g.dataset.part).join()`)) === mine, 'the selection comes back when returning to a tab (' + picked + ' before)');

// Copy, paste, duplicate and cut: on the switch, the light and their wire.
await ev(`document.activeElement && document.activeElement.blur()`);
await key('a', 'KeyA', 2);
await key('c', 'KeyC', 2);
await key('v', 'KeyV', 2);
log((await ids()).length === 4 && (await wires()) === 2, 'copy and paste doubles the parts and the wire (' + (await ids()).length + ' parts, ' + (await wires()) + ' wires)');
await key('z', 'KeyZ', 2);
log((await ids()).length === 2 && (await wires()) === 1, 'undo removes the pasted copy');
const menuItem = async (top, label) => {
  await ev(`document.querySelector('[data-menu-top="${top}"]').click(); 1`); await wait(300);
  const pos = await ev(`(()=>{const s=[...document.querySelectorAll('.menu-item span')].find(s=>s.textContent===${JSON.stringify(label)});if(!s)return null;const r=s.getBoundingClientRect();return [r.x+5,r.y+5]})()`);
  if (pos) await click(pos[0], pos[1]);
  else await key('Escape', 'Escape');
  await wait(300);
  return !!pos;
};
await key('a', 'KeyA', 2);
log(await menuItem('edit', 'Duplicate'), 'the Edit menu offers Duplicate');
log((await ids()).length === 4 && (await wires()) === 2, 'Duplicate adds a copy with its wire (' + (await ids()).length + ' parts, ' + (await wires()) + ' wires)');
await key('z', 'KeyZ', 2);
await key('a', 'KeyA', 2);
await key('x', 'KeyX', 2);
log((await ids()).length === 0, 'cut takes the parts off the board');
await key('v', 'KeyV', 2);
log((await ids()).length === 2 && (await wires()) === 1, 'paste after cut brings the parts and the wire back');

// A chip from the selection: the board keeps one chip part wired as before, and the library gets the circuit.
await key('a', 'KeyA', 2);
// The pasted parts have new ids.
const [cx, cy] = await centre('.part[data-part]', true);
await click(cx, cy, 'right');
await wait(200);
const chipPos = await ev(`(()=>{const s=[...document.querySelectorAll('.menu-item span')].find(s=>s.textContent==='Make a circuit from the selection');if(!s)return null;const r=s.getBoundingClientRect();return [r.x+5,r.y+5]})()`);
log(!!chipPos, 'menu has "Make a circuit from the selection"');
if (chipPos) {
  await click(...chipPos);
  await wait(600);
  // The palette asks for the name of the new circuit, already filled in.
  log(await ev(`/Circuit/.test(document.querySelector('#palette input.inline')?.value ?? '')`), 'the library asks for a name for the new circuit');
  await key('Enter', 'Enter');
  const typesOnBoard = await ev(`[...document.querySelectorAll('.part[data-part]')].length`);
  log(typesOnBoard === 1, 'the board keeps one chip in place of the selection (' + typesOnBoard + ' parts)');
  log((await ev(`document.querySelectorAll('#palette button').length`)) > 0 && (await ev(`/Circuit 1/.test(document.querySelector('#palette').textContent)`)), 'the library lists the new circuit');
}

// Split editor: View -> Split shows another tab in a second pane, and «Edit this one» makes it the main one.
await ev(`document.querySelector('#tabs [data-tab="new"]').click(); 1`); await wait(400);
await ev(`document.querySelector('#palette [data-type="led"]').click(); 1`); await wait(300);
await ev(`document.querySelector('[data-menu-top="view"]').click(); 1`); await wait(300);
await ev(`[...document.querySelectorAll('*')].filter(e=>e.children.length===0&&/Split the editor|Editor partido/.test(e.textContent)).forEach(e=>e.click()); 1`); await wait(600);
const paneParts = () => ev(`document.querySelectorAll('#scene2 .part').length`);
log((await paneParts()) >= 1, 'the second pane shows another tab (' + (await paneParts()) + ' parts)');
const mainParts = await ev(`document.querySelectorAll('#scene .part').length`);
await ev(`document.querySelector('#pane2-bar [data-edit]').click(); 1`); await wait(600);
log((await ev(`document.querySelectorAll('#scene .part').length`)) !== mainParts || (await paneParts()) === mainParts, 'Edit this one swaps the two tabs');

// Keyboard navigation of the side panel: Down from the filter box, Right/Left open and close a list, Left climbs to the heading.
const focusedText = () => ev(`(()=>{const a=document.activeElement;return a&&a.closest('#palette')?a.tagName+':'+a.textContent.trim().slice(0,20):a?.id||a?.tagName})()`);
const press = async (k) => { await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: k, code: k, windowsVirtualKeyCode: { ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, End: 35, Home: 36 }[k] }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: k }); await wait(120); };
await ev(`document.querySelector('#filter').focus(); 1`);
await press('ArrowDown');
log((await focusedText()).startsWith('SUMMARY'), 'Down from the filter box reaches the first heading (' + (await focusedText()) + ')');
const open = () => ev(`document.activeElement.parentElement.open`);
const wasOpen = await open();
await press(wasOpen ? 'ArrowLeft' : 'ArrowRight');
log((await open()) === !wasOpen, 'Left/Right close/open the list under the heading');
await press(wasOpen ? 'ArrowRight' : 'ArrowLeft');
await press('ArrowDown');
log((await focusedText()).startsWith('BUTTON') || (await focusedText()).startsWith('SUMMARY'), 'Down moves to the next entry (' + (await focusedText()) + ')');
const stop = await focusedText();
await press('ArrowDown'); await press('ArrowUp');
log((await focusedText()) === stop, 'Up undoes Down');
await press('End'); await press('Home');
log((await focusedText()).startsWith('SUMMARY'), 'Home goes to the first heading');

const shot = await send('Page.captureScreenshot', { format: 'png' });
(await import('node:fs')).writeFileSync(process.argv[2] ?? 'check-editor.png', Buffer.from(shot.result.data, 'base64'));
p.kill();
process.exit(failed ? 1 : 0);
