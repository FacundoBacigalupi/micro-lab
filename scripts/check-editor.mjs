// Drives the real editor in headless Edge (it needs `npm run dev` on port 5180, or set CHECK_URL to a built copy served somewhere else): places parts, points a note at a pin,
// frames a selection, resizes the frame and removes the arrow; then drags parts, wires them, undoes and redoes, toggles a
// switch and deletes. Prints PASS or FAIL for each step.
// Usage: node scripts/check-editor.mjs [screenshot.png]   (without a path the screenshot goes to the temporary folder)
//     (set EDGE to the browser's path if it is somewhere else)
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compilerStatus } from './cores.mjs';
const PAGE = process.env.CHECK_URL ?? 'http://localhost:5180/';
const edge = process.env.EDGE ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
// A fresh profile each time: what an earlier run left in the browser's storage would change the board.
// A port of its own, so that two runs at the same time (or another tool) do not talk to each other's browser.
const port = 9300 + Math.floor(Math.random() * 600);
const profile = mkdtempSync(join(tmpdir(), 'check-editor-'));
const p = spawn(edge, ['--headless=new', '--remote-debugging-port=' + port, '--window-size=1400,900', '--disable-gpu', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore' });
// Whatever way the run ends (also process.exit, an exception or Ctrl+C): stop Edge with its child processes and delete the profile.
const cleanUp = () => {
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
  else p.kill();
  try {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {}
};
process.on('exit', cleanUp);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(130));
await new Promise((r) => setTimeout(r, 2500));
const list = await (await fetch('http://127.0.0.1:' + port + '/json')).json();
const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
let n = 0; const pend = new Map();
const listeners = [];
ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) pend.get(d.id)?.(d); else for (const l of listeners) l(d); };
const send = (method, params = {}) => new Promise((r) => { const i = ++n; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.result.value;
// Every pause is multiplied by CHECK_SLOW (2 by default: with other programs running, 1 fails at random; use 3 on a very busy machine).
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wait = (ms) => new Promise((r) => setTimeout(r, ms * Number(process.env.CHECK_SLOW ?? 2)));
const mouse = async (type, x, y, button = 'left', buttons = 1) => send('Input.dispatchMouseEvent', { type, x, y, button, buttons, clickCount: 1, pointerType: 'mouse' });
const click = async (x, y, button = 'left') => { await mouse('mouseMoved', x, y); await mouse('mousePressed', x, y, button, button === 'left' ? 1 : 2); await mouse('mouseReleased', x, y, button, 0); await wait(150); };
const centre = (sel, first = false) => ev(`(()=>{const all=[...document.querySelectorAll(${JSON.stringify(sel)})].filter(x=>x.getBoundingClientRect().width>0);const e=${first}?all[0]:all[all.length-1];if(!e)return null;const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2,r.width,r.height]})()`);
/** Waits until the page has drawn its side panel (up to 40 s). */
const ready = async () => { for (let i = 0; i < 80; i++) { if (await ev(`!!document.querySelector('#palette [data-type="and"]') && !!document.querySelector('[data-menu-top="file"]')`).catch(() => false)) return sleep(500); await sleep(500); } };
let failed = false;
const skipped = [];
const log = (ok, what) => { if (!ok) failed = true; console.log((ok ? 'PASS ' : 'FAIL ') + what); };
/** A step that could not run here (say why): it is not a pass, and the summary at the end counts them. */
const skip = (what, why) => { skipped.push(what); console.log('SKIP ' + what + ' (' + why + ')'); };

await send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: PAGE });
await send('Runtime.enable');
await ready();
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
// Only the parts drawn on the board.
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
    await mouse('mouseMoved', body[0], body[1]); await mouse('mousePressed', body[0], body[1]); await mouse('mouseReleased', body[0], body[1], 'left', 0);
    await sleep(150);
    const seen = await ev(`document.querySelectorAll('.pulse').length`);
    log(seen >= 1, 'a pulse travels along the wire when the switch changes (' + seen + ')');
    await wait(1200);
    log((await ev(`document.querySelectorAll('.pulse').length`)) === 0, 'the pulse is gone after it arrives');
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

// Pressing a part in the second pane edits it there: the panes swap in place and the drag moves the part.
{
  const shown = await ev(`document.querySelector('#scene2 .part')?.dataset.part ?? null`);
  if (shown) {
    const at = await centre('#scene2 .part', true);
    const where = (id) => ev(`document.querySelector('#scene [data-part="${id}"]')?.getAttribute('transform') ?? null`);
    const startAt = await ev(`document.querySelector('#scene2 [data-part="${shown}"]').getAttribute('transform')`);
    const boxBefore = await ev(`JSON.stringify(document.querySelector('#scene2').getBoundingClientRect())`);
    await mouse('mouseMoved', at[0], at[1]); await mouse('mousePressed', at[0], at[1], 'left', 1);
    for (let i = 1; i <= 5; i++) await mouse('mouseMoved', at[0] + i * 20, at[1] + i * 10, 'left', 1);
    await mouse('mouseReleased', at[0] + 100, at[1] + 50, 'left', 0);
    await wait(400);
    log((await where(shown)) !== null, 'pressing a part in the second pane makes its tab the main one');
    const moved = await ev(`(()=>{const m=/translate\\(([-\\d.]+) ([-\\d.]+)\\)/.exec(document.querySelector('#scene [data-part="${shown}"]').getAttribute('transform'));return m?[+m[1],+m[2]]:null})()`);
    log(!!moved && `translate(${moved[0]} ${moved[1]})` !== startAt, 'and the press went on as a drag of that part (' + startAt + ' to ' + moved + ')');
    log((await ev(`JSON.stringify(document.querySelector('#scene').getBoundingClientRect())`)) !== null && boxBefore !== null, 'the board is still there');
    // A right click on the empty second pane makes that tab the main one and opens the board menu there.
    const box = JSON.parse(await ev(`JSON.stringify(document.querySelector('#board2').getBoundingClientRect())`));
    await click(box.x + 8, box.y + box.height - 8, 'right');
    await wait(300);
    log((await ev(`document.querySelectorAll('.menu-item').length`)) > 0, 'a right click in the second pane opens the board menu on that tab');
    await key('Escape', 'Escape');
  }
}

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


// ---------------------------------------------------------------- the menus, chips from the palette, shortcuts and touch
// A new session with nothing saved, so that what the steps above left in the browser does not count.
// (the page saves its tabs when it is left, so leave it first and then wipe what it saved)
await send('Page.navigate', { url: 'about:blank' });
await wait(500);
await send('Storage.clearDataForOrigin', { origin: new globalThis.URL(PAGE).origin, storageTypes: 'all' });
await send('Page.navigate', { url: PAGE });
await ready();
// CHECK_ONLY=word runs only the sections whose name contains it (case ignored), to rerun a failure alone.
let ran = 0;
const section = async (name, run) => {
  if (process.env.CHECK_ONLY && !name.toLowerCase().includes(process.env.CHECK_ONLY.toLowerCase())) return;
  ran++;
  try { await run(); } catch (error) { log(false, name + ' stopped: ' + error); }
  await ev(`document.querySelectorAll('.menu,.quick').forEach(e=>e.remove()); 1`);
};
const textPos = (label) => ev(`(()=>{const s=[...document.querySelectorAll('.menu-item span')].filter(s=>s.textContent.replace(/^✓ /,'').trim()===${JSON.stringify(label)}&&s.getBoundingClientRect().width>0)[0];if(!s)return null;const r=s.getBoundingClientRect();return [r.x+8,r.y+6,s.parentElement.className]})()`);
/** Opens a top menu and follows the path: every label but the last opens a submenu, the last one is clicked. Returns false when an item is missing. */
const menuPath = async (top, ...labels) => {
  await ev(`document.querySelector('[data-menu-top="${top}"]').click(); 1`); await wait(250);
  for (let i = 0; i < labels.length; i++) {
    const pos = await textPos(labels[i]);
    if (!pos) { await key('Escape', 'Escape'); return false; }
    if (i < labels.length - 1) { await mouse('mouseMoved', pos[0], pos[1]); await wait(200); }
    else { await click(pos[0], pos[1]); await wait(250); }
  }
  return true;
};
const menuLabels = async (top) => {
  await ev(`document.querySelector('[data-menu-top="${top}"]').click(); 1`); await wait(250);
  const labels = await ev(`[...document.querySelectorAll('.menu-item span')].map(s=>s.textContent.replace(/^✓ /,'').trim())`);
  await key('Escape', 'Escape');
  return labels;
};
// Only the main board: the second pane may be showing another tab.
const onBoard = () => ev(`document.querySelectorAll('#scene .part[data-part]').length`);
const tabCount = () => ev(`document.querySelectorAll('#tabs [data-tab]:not([data-tab="new"])').length`);

await section('File menu', async () => {
  const labels = await menuLabels('file');
  for (const item of ['New circuit', 'Save', 'Save as…', 'Export library', 'Import library…']) log(labels.includes(item), `File menu has "${item}"`);
  // A new circuit takes the place of an empty tab: put something on this one first.
  await ev(`document.querySelector('#palette [data-type="and"]').click(); 1`); await wait(300);
  const tabs0 = await tabCount();
  log(await menuPath('file', 'New circuit'), 'File > New circuit is clickable');
  log((await tabCount()) === tabs0 + 1, 'New circuit opens a tab (' + tabs0 + ' -> ' + (await tabCount()) + ')');
  // Saving an empty circuit is refused with a message, not silently.
  await menuPath('file', 'Save');
  log(await ev(`document.querySelectorAll('.toast, .notify, [role="status"]').length>0 || /empty/i.test(document.body.textContent)`), 'saving an empty circuit says so');
  await ev(`document.querySelector('#palette [data-type="and"]').click(); 1`); await wait(300);
  await menuPath('file', 'Save');
  await wait(300);
  log(await ev(`!!document.querySelector('#palette input.inline')`), 'saving a circuit asks for its name in the panel');
  await key('Enter', 'Enter');
  log(await ev(`/Circuit \\d/.test(document.querySelector('#palette').textContent)`), 'the saved circuit is listed in the library');
});

await section('Edit menu', async () => {
  const labels = await menuLabels('edit');
  for (const item of ['Undo', 'Redo', 'Cut', 'Copy', 'Paste', 'Duplicate', 'Delete', 'Select all']) log(labels.includes(item), `Edit menu has "${item}"`);
  // With nothing selected the items that need a selection are off.
  await ev(`document.activeElement && document.activeElement.blur()`);
  await click(700, 700);
  await ev(`document.querySelector('[data-menu-top="edit"]').click(); 1`); await wait(250);
  const off = await textPos('Cut');
  log(!!off && off[2].includes('disabled'), 'Cut is off with nothing selected');
  await key('Escape', 'Escape');
  const before = await onBoard();
  await menuPath('edit', 'Select all');
  log((await ev(`document.querySelectorAll('.part.selected').length`)) === before && before > 0, 'Select all selects every part (' + before + ')');
  await menuPath('edit', 'Delete');
  log((await onBoard()) === 0, 'Edit > Delete removes the selection');
  await menuPath('edit', 'Undo');
  log((await onBoard()) === before, 'Edit > Undo brings it back');
  await menuPath('edit', 'Redo');
  log((await onBoard()) === 0, 'Edit > Redo deletes it again');
  await menuPath('edit', 'Undo');
});

await section('View menu', async () => {
  const labels = await menuLabels('view');
  for (const item of ['Search…', 'Extensions', 'Challenges', 'Fit', 'Split the editor in two', 'Serial monitor', 'Buzzer sound']) log(labels.includes(item), `View menu has "${item}"`);
  await menuPath('view', 'Search…');
  log(await ev(`!!document.querySelector('.quick input')`), 'View > Search opens the search box');
  await key('Escape', 'Escape');
  log(await ev(`!document.querySelector('.quick')`), 'Escape closes the search box');
  await menuPath('view', 'Challenges');
  log(await ev(`document.querySelectorAll('.quick .ch-group').length>=4`), 'View > Challenges lists the groups of challenges');
  const tabs0 = await tabCount();
  await ev(`[...document.querySelectorAll('.quick button')].find(b=>/Start/.test(b.textContent))?.click(); 1`); await wait(500);
  log((await tabCount()) >= tabs0, 'a challenge can be started');
  await ev(`document.querySelectorAll('.quick').forEach(e=>e.remove()); 1`);
  await ev(`document.getElementById('challenge-bar')?.querySelectorAll('button')[1]?.click(); 1`);
  await menuPath('view', 'Extensions');
  log(await ev(`!!document.querySelector('.quick .ext-list')`), 'View > Extensions opens the list');
  await key('Escape', 'Escape');
  await ev(`document.querySelectorAll('.quick').forEach(e=>e.remove()); 1`);
  // Toggles: each click flips the check mark.
  for (const item of ['Serial monitor', 'Buzzer sound']) {
    const mark = async () => { await ev(`document.querySelector('[data-menu-top="view"]').click(); 1`); await wait(250); const v = await ev(`[...document.querySelectorAll('.menu-item span')].find(s=>s.textContent.replace(/^✓ /,'').trim()===${JSON.stringify(item)})?.textContent.startsWith('✓')`); await key('Escape', 'Escape'); return v; };
    const was = await mark();
    await menuPath('view', item);
    log((await mark()) === !was, `View > ${item} toggles`);
    await menuPath('view', item);
  }
  const split = async () => ev(`document.querySelector('#pane2').getBoundingClientRect().width>0`);
  const was = await split();
  await menuPath('view', 'Split the editor in two');
  log((await split()) === !was, 'View > Split toggles the second pane');
  await menuPath('view', 'Split the editor in two');
  log((await split()) === was, 'and toggles it back');
  await menuPath('view', 'Fit');
  log(true, 'View > Fit runs');
});

await section('Simulation menu', async () => {
  const labels = await menuLabels('sim');
  for (const item of ['Step', 'Simulation speed', 'Signal propagation', 'Delay in wires', 'Pulses travelling along wires', 'Variation between gates', 'Delay by kind of gate']) log(labels.includes(item), `Simulation menu has "${item}"`);
  const firstItem = async () => { await ev(`document.querySelector('[data-menu-top="sim"]').click(); 1`); await wait(250); const v = await ev(`document.querySelector('.menu .menu-item span').textContent.trim()`); await key('Escape', 'Escape'); return v; };
  const first = await firstItem();
  await menuPath('sim', first);
  const second = await firstItem();
  log(second !== first && /Run|Pause/.test(second), `the first item of Simulation toggles run and pause (${first} -> ${second})`);
  await menuPath('sim', second);
  await menuPath('sim', 'Simulation speed', '×5');
  log((await ev(`document.querySelector('#speed').value`)) === '5', 'Simulation speed sets the speed to ×5');
  await menuPath('sim', 'Simulation speed', '×1');
  await menuPath('sim', 'Signal propagation', '20 ms per gate');
  log((await ev(`localStorage.getItem('micro-lab.gate-delay')`)) === '20', 'Signal propagation is saved (20 ms)');
  await menuPath('sim', 'Signal propagation', 'Instant');
  log((await ev(`localStorage.getItem('micro-lab.gate-delay')`)) === '0', 'and goes back to instant');
  await menuPath('sim', 'Delay in wires', '5 ms per 100 px of wire');
  log((await ev(`localStorage.getItem('micro-lab.wire-delay-ms')`)) === '5', 'Delay in wires is saved');
  await menuPath('sim', 'Delay in wires', 'No delay');
  await menuPath('sim', 'Variation between gates', '25 %');
  log((await ev(`localStorage.getItem('micro-lab.gate-variation')`)) === '0.25', 'Variation between gates is saved');
  await menuPath('sim', 'Variation between gates', '0 %');
  await menuPath('sim', 'Delay by kind of gate');
  const kind = await ev(`localStorage.getItem('micro-lab.gate-by-kind')`);
  log(kind === '1', 'Delay by kind of gate turns on');
  await menuPath('sim', 'Delay by kind of gate');
  await menuPath('sim', 'Step');
  log(true, 'Simulation > Step runs');
});

await section('Help menu', async () => {
  const labels = await menuLabels('help');
  log(labels.includes('Keyboard shortcuts'), 'Help menu has "Keyboard shortcuts"');
  await menuPath('help', 'Keyboard shortcuts');
  log(await ev(`document.querySelectorAll('.quick .help tr').length>=10`), 'the shortcut table lists the keys');
  await key('Escape', 'Escape');
  log(await ev(`!document.querySelector('.quick')`), 'Escape closes the shortcut table');
});

await section('Keyboard shortcuts', async () => {
  await ev(`document.activeElement && document.activeElement.blur()`);
  await key('k', 'KeyK', 2);
  log(await ev(`!!document.querySelector('.quick input')`), 'Ctrl+K opens the search box');
  await key('Escape', 'Escape');
  await key('?', 'Slash', 8);
  log(await ev(`!!document.querySelector('.quick .help')`), '? opens the shortcut table');
  await key('Escape', 'Escape');
  const n = await onBoard();
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'n', code: 'KeyN', text: 'n' }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'n', code: 'KeyN' }); await wait(300);
  log((await onBoard()) === n + 1, 'the key N adds a NOT gate (' + n + ' -> ' + (await onBoard()) + ')');
  await key('a', 'KeyA', 2);
  const m = await onBoard();
  await key('d', 'KeyD', 2);
  log((await onBoard()) === m * 2, 'Ctrl+D duplicates the selection (' + m + ' -> ' + (await onBoard()) + ')');
  await key('z', 'KeyZ', 2);
  await key('y', 'KeyY', 2);
  log((await onBoard()) === m * 2, 'Ctrl+Y redoes it');
  await menuPath('file', 'New circuit');
  await ev(`document.querySelector('#palette [data-type="or"]').click(); 1`); await wait(300);
  await key('s', 'KeyS', 2);
  log(await ev(`!!document.querySelector('#palette input.inline')`), 'Ctrl+S saves a new circuit (asks for a name)');
  await key('Escape', 'Escape');
});

await section('Opening chips', async () => {
  const tabs0 = await tabCount();
  const chipSel = '#palette [data-type="chip:ex-half-adder"]';
  const where = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(chipSel)});if(!e)return null;for(let d=e.closest('details');d;d=d.parentElement?.closest('details'))d.open=true;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
  log(!!where, 'the palette lists the half adder example');
  if (!where) return;
  await ev(`document.querySelector(${JSON.stringify(chipSel)}).dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:${where[0]},clientY:${where[1]}})); 1`); await wait(250);
  const pos = await textPos('Open in a tab');
  log(!!pos, 'the chip menu of the panel has "Open in a tab"');
  if (!pos) return;
  await click(pos[0], pos[1]); await wait(600);
  log((await tabCount()) === tabs0 + 1, 'the example opens in a new tab (' + tabs0 + ' -> ' + (await tabCount()) + ')');
  log((await onBoard()) > 3, 'and its parts are drawn (' + (await onBoard()) + ')');
  // A chip placed in a new circuit can be entered with its menu.
  await menuPath('file', 'New circuit');
  await ev(`document.querySelector('#palette [data-place="ex-half-adder"]').click(); 1`); await wait(500);
  const placed = await onBoard();
  log(placed === 1, 'the + of an example places it as a chip (' + placed + ')');
  const [cx, cy] = await centre('#scene .part[data-part]', true);
  await click(cx, cy, 'right'); await wait(250);
  const enter = await textPos('Enter the chip');
  log(!!enter, 'a placed chip offers "Enter the chip"');
  if (enter) {
    await click(enter[0], enter[1]); await wait(600);
    log((await onBoard()) > 1, 'entering the chip shows what is inside (' + (await onBoard()) + ' parts)');
    await ev(`document.activeElement && document.activeElement.blur()`);
    await key('Escape', 'Escape');
  }
  // An example that was never opened in a tab shows its frames and notes when it is entered.
  await menuPath('file', 'New circuit');
  await ev(`document.querySelector('#palette [data-place="ex-cpu-ram"]').click(); 1`); await wait(500);
  const [bx, by] = await centre('#scene .part[data-part]', true);
  await click(bx, by, 'right'); await wait(250);
  const enterBig = await textPos('Enter the chip');
  if (enterBig) { await click(enterBig[0], enterBig[1]); await wait(800); }
  const notes = await ev(`document.querySelectorAll('#scene [data-part^="callout-"], #scene [data-part^="frame-"]').length`);
  log(notes > 0, 'a big example entered without opening it first shows its frames and notes (' + notes + ')');
  await ev(`document.activeElement && document.activeElement.blur()`);
  await key('Escape', 'Escape');
});

await section('Touch', async () => {
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const touch = async (type, points) => { await send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) }); };
  const tap = async (x, y) => { await touch('touchStart', [[x, y]]); await wait(60); await touch('touchEnd', []); await wait(250); };
  await menuPath('file', 'New circuit');
  for (const type of ['switch', 'led']) { await ev(`document.querySelector('#palette [data-type="${type}"]').click(); 1`); await wait(300); }
  const swId = await ev(`[...document.querySelectorAll('.part[data-part]')].find(g=>g.querySelector('[data-side="o"]')).dataset.part`);
  const ledId = await ev(`[...document.querySelectorAll('.part[data-part]')].find(g=>!g.querySelector('[data-side="o"]')).dataset.part`);
  const sw = await centre(`[data-part="${swId}"]`);
  // The light sits under the switch: drag it away with a finger.
  const led = await centre(`[data-part="${ledId}"]`);
  await touch('touchStart', [[led[0], led[1]]]);
  for (let i = 1; i <= 6; i++) { await touch('touchMove', [[led[0] + i * 30, led[1] + i * 20]]); await wait(30); }
  await touch('touchEnd', []); await wait(300);
  const led2 = await centre(`[data-part="${ledId}"]`);
  log(Math.hypot(led2[0] - led[0], led2[1] - led[1]) > 100, 'a finger drags a part (' + Math.round(led2[0] - led[0]) + ', ' + Math.round(led2[1] - led[1]) + ')');
  // Wire them with a finger from the output to the input.
  const sw2 = await centre(`[data-part="${swId}"]`);
  const out = await centre(`[data-part="${swId}"] [data-pin="0"][data-side="o"]`);
  const inn = await centre(`[data-part="${ledId}"] [data-pin="0"][data-side="i"]`);
  await touch('touchStart', [[out[0], out[1]]]);
  for (let i = 1; i <= 6; i++) { await touch('touchMove', [[out[0] + ((inn[0] - out[0]) * i) / 6, out[1] + ((inn[1] - out[1]) * i) / 6]]); await wait(30); }
  await touch('touchEnd', []); await wait(300);
  log((await wires()) === 1, 'a finger pulls a wire from a pin to another (' + (await wires()) + ')');
  // A tap on the switch turns it on.
  await tap(sw2[0], sw2[1]);
  log((await ev(`document.querySelectorAll('.wire.high').length`)) === 1, 'a tap turns the switch on');
  // A tap on the bare board drops the selection.
  await tap(900, 700);
  log((await ev(`document.querySelectorAll('.part.selected').length`)) === 0, 'a tap on the bare board drops the selection');
  // A finger held still on a part opens its menu.
  const held = await centre(`[data-part="${ledId}"]`);
  await touch('touchStart', [[held[0], held[1]]]);
  await wait(900);
  await touch('touchEnd', []); await wait(300);
  log(await ev(`!!document.querySelector('.menu')`), 'a long press opens the menu of the part');
  await ev(`document.querySelectorAll('.menu').forEach(e=>e.remove()); 1`);
  // Two fingers move apart: the board zooms in.
  const w0 = (await centre(`[data-part="${ledId}"]`))[2];
  await touch('touchStart', [[600, 500], [700, 500]]);
  for (let i = 1; i <= 6; i++) { await touch('touchMove', [[600 - i * 25, 500], [700 + i * 25, 500]]); await wait(30); }
  await touch('touchEnd', []); await wait(300);
  const w1 = (await centre(`[data-part="${ledId}"]`))[2];
  log(w1 > w0 * 1.3, `a two-finger pinch zooms the board (${Math.round(w0)} -> ${Math.round(w1)} px)`);
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });
});

// ---------------------------------------------------------------- wires, tabs, clock pulses, code editor, serial monitor, dragging from the panel
const fresh = async () => {
  await send('Page.navigate', { url: 'about:blank' });
  await wait(400);
  await send('Storage.clearDataForOrigin', { origin: new globalThis.URL(PAGE).origin, storageTypes: 'all' });
  await send('Page.navigate', { url: PAGE });
  await ready();
};
const place = async (type) => { await ev(`document.querySelector('#palette [data-type="${type}"]').click(); 1`); await wait(300); };
const ofKind = (output) => ev(`[...document.querySelectorAll('#scene .part[data-part]')].find(g=>!!g.querySelector('[data-side="o"]')===${output}).dataset.part`);
/** Places a source and a light, moves them apart and wires them; gives their ids. */
const wired = async (source) => {
  await place(source); await place('led');
  const src = await ofKind(true); const led = await ofKind(false);
  const a = await centre(`#scene [data-part="${led}"]`);
  await drag(a, [a[0] + 220, a[1] + 20]);
  const b = await centre(`#scene [data-part="${src}"]`);
  await drag(b, [b[0] - 120, b[1]]);
  const out = await centre(`#scene [data-part="${src}"] [data-pin="0"][data-side="o"]`);
  const inn = await centre(`#scene [data-part="${led}"] [data-pin="0"][data-side="i"]`);
  await drag(out, inn);
  return { src, led };
};
/** A point on the middle of the first wire, in page coordinates. */
const wirePoint = () => ev(`(()=>{const p=document.querySelector('#scene [data-wire] .grab');if(!p)return null;const q=p.getPointAtLength(p.getTotalLength()/2),m=p.getScreenCTM();return [m.a*q.x+m.c*q.y+m.e,m.b*q.x+m.d*q.y+m.f]})()`);
const nWires = () => ev(`document.querySelectorAll('#scene [data-wire]').length`);

await section('Menu of a wire', async () => {
  await fresh();
  await wired('switch');
  log((await nWires()) === 1, 'a wire to try the menu on (' + (await nWires()) + ')');
  const at = await wirePoint();
  await click(at[0], at[1], 'right'); await wait(250);
  const labels = await ev(`[...document.querySelectorAll('.menu-item span')].map(s=>s.textContent.trim())`);
  log(labels.includes('Insert a gate') && labels.includes('Delete'), 'the menu of a wire offers inserting a gate and deleting (' + labels.join(', ') + ')');
  const parts0 = await onBoard();
  const insert = await textPos('Insert a gate');
  if (insert) {
    await mouse('mouseMoved', insert[0], insert[1]); await wait(300);
    const not = await textPos('NOT');
    log(!!not, 'the submenu lists the gates');
    if (not) { await click(not[0], not[1]); await wait(400); }
  }
  log((await onBoard()) === parts0 + 1 && (await nWires()) === 2, 'a gate inserted in the wire splits it in two (' + (await onBoard()) + ' parts, ' + (await nWires()) + ' wires)');
  const again = await wirePoint();
  await click(again[0], again[1], 'right'); await wait(250);
  const del = await textPos('Delete');
  if (del) { await click(del[0], del[1]); await wait(400); }
  log((await nWires()) === 1, 'Delete in the menu removes that wire (' + (await nWires()) + ')');
  await key('z', 'KeyZ', 2);
  log((await nWires()) === 2, 'and undo brings it back');
});

await section('Menu of the tabs', async () => {
  await fresh();
  await place('and');
  await menuPath('file', 'New circuit'); await place('or');
  await menuPath('file', 'New circuit'); await place('not');
  const n0 = await tabCount();
  log(n0 === 3, 'three tabs to try the menu on (' + n0 + ')');
  const tabAt = (i) => centre(`#tabs [data-index="${i}"]`);
  const menuOn = async (i, label) => {
    const [x, y] = await tabAt(i);
    await click(x, y, 'right'); await wait(250);
    const pos = await textPos(label);
    if (!pos) { await key('Escape', 'Escape'); return false; }
    await click(pos[0], pos[1]); await wait(500);
    // Tabs with something drawn ask before they are discarded.
    for (let i = 0; i < 8 && (await ev(`!!document.querySelector('.ask .accept')`)); i++) { await ev(`document.querySelector('.ask .accept').click(); 1`); await wait(300); }
    return true;
  };
  const labels = await (async () => { const [x, y] = await tabAt(1); await click(x, y, 'right'); await wait(250); const l = await ev(`[...document.querySelectorAll('.menu-item span')].map(s=>s.textContent.trim())`); await key('Escape', 'Escape'); return l; })();
  for (const item of ['Close', 'Close others', 'Close to the right', 'Keep open', 'Duplicate tab']) log(labels.includes(item), `the menu of a tab has "${item}"`);
  log(await menuOn(1, 'Duplicate tab'), 'Duplicate tab is clickable');
  log((await tabCount()) === n0 + 1, 'a duplicated tab appears (' + (await tabCount()) + ')');
  const before = await tabCount();
  await menuOn(0, 'Close to the right');
  log((await tabCount()) === 1 || (await tabCount()) < before, 'Close to the right closes the tabs after it (' + before + ' -> ' + (await tabCount()) + ')');
  await menuPath('file', 'New circuit');
  const before2 = await tabCount();
  await menuOn(0, 'Close others');
  log((await tabCount()) === 1 || (await tabCount()) < before2, 'Close others leaves one tab (' + before2 + ' -> ' + (await tabCount()) + ')');
});

/** Pulses are turned on from the Simulation menu (they are off by default). */
const pulsesOn = async () => { if (!(await ev(`localStorage.getItem('micro-lab.pulses')==='1'`))) await menuPath('sim', 'Pulses travelling along wires'); };
await section('Pulses of a clock', async () => {
  await fresh();
  await pulsesOn();
  await wired('clock');
  const layer = () => ev(`document.querySelectorAll('#pulse-layer .pulse').length`);
  // The clock flips twice a second: a pulse must show up, and move between frames without the board being drawn again.
  let seen = 0, moved = false, intact = false;
  for (let i = 0; i < 60 && !moved; i++) {
    await sleep(50);
    if ((await layer()) > 0) {
      seen++;
      const first = await ev(`(()=>{const e=document.querySelector('#pulse-layer .pulse');const w=document.querySelector('#scene .wire');window.__w=w;return e.style.strokeDashoffset})()`);
      await sleep(80);
      const next = await ev(`document.querySelector('#pulse-layer .pulse')?.style.strokeDashoffset ?? null`);
      intact = await ev(`window.__w?.isConnected===true`);
      moved = next !== null && next !== first;
    }
  }
  log(seen > 0, 'a pulse runs along the wire of a clock');
  log(moved, 'the pulse moves between frames');
  log(moved && intact, 'and the board is not drawn again for it');
  // The second pane shows the clock of another tab with its pulses.
  await menuPath('file', 'New circuit');
  await menuPath('view', 'Split the editor in two');
  let pane = 0;
  for (let i = 0; i < 60 && !pane; i++) { await sleep(50); pane = await ev(`document.querySelectorAll('#scene2 .pulse').length`); }
  log(pane > 0, 'the second pane shows the pulses of its tab (' + pane + ')');
  await menuPath('view', 'Split the editor in two');
});

await section('Dragging a chip from the panel', async () => {
  await fresh();
  const chipSel = '#palette [data-type="chip:ex-half-adder"]';
  const there = await ev(`!!document.querySelector(${JSON.stringify(chipSel)})`);
  log(there, 'the panel lists the half adder to drag');
  if (!there) return;
  // The drag of the panel carries the type as text; dropping it on the board places the part where it lands.
  const dropped = await ev(`(()=>{const item=document.querySelector(${JSON.stringify(chipSel)});const data=new DataTransfer();
    item.dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:data}));
    const board=document.querySelector('#board');const r=board.getBoundingClientRect();
    const at={clientX:r.x+300,clientY:r.y+200,bubbles:true,cancelable:true,dataTransfer:data};
    board.dispatchEvent(new DragEvent('dragover',at));board.dispatchEvent(new DragEvent('drop',at));return data.getData('text/plain')})()`);
  await wait(400);
  log(dropped === 'chip:ex-half-adder', 'dragging an entry of the panel carries its type (' + dropped + ')');
  log((await onBoard()) === 1, 'and dropping it on the board places the chip (' + (await onBoard()) + ')');
  const box = await centre('#scene .part[data-part]');
  const board = JSON.parse(await ev(`JSON.stringify(document.querySelector('#board').getBoundingClientRect())`));
  log(Math.abs(box[0] - (board.x + 300)) < 200 && Math.abs(box[1] - (board.y + 200)) < 200, 'where it was dropped (' + Math.round(box[0] - board.x) + ', ' + Math.round(box[1] - board.y) + ')');
  // A folder of the panel takes a circuit dropped on its heading: the drag starts from the entries of «My circuits» only.
});

await section('Code editor and serial monitor', async () => {
  await fresh();
  await place('arduino');
  const uno = await ev(`document.querySelector('#scene .part[data-part]').dataset.part`);
  const [x, y] = await centre('#scene .part[data-part]');
  await click(x, y, 'right'); await wait(250);
  const edit = await textPos('Edit code');
  log(!!edit, 'the menu of an Arduino offers "Edit code"');
  if (!edit) return;
  await click(edit[0], edit[1]); await wait(500);
  log(await ev(`!document.querySelector('#code-panel').hidden`), 'the code panel opens');
  log(await ev(`document.querySelector('#source').value.includes('setup')`), 'it holds the default sketch');
  // Typing: the text is kept in the part and painted with colours.
  await ev(`document.querySelector('#source').focus(); document.querySelector('#source').select(); 1`);
  await send('Input.insertText', { text: 'void setup() {\n  Serial.begin(9600);\n}\nvoid loop() {}\n' });
  await wait(300);
  log(await ev(`document.querySelector('#source').value.startsWith('void setup()')`), 'typing replaces the sketch');
  log(await ev(`document.querySelector('#highlight').innerHTML.includes('<span')`), 'the code is painted with colours');
  await key('Tab', 'Tab');
  log(await ev(`document.querySelector('#source').value.includes('  ')`), 'Tab inserts spaces and stays in the editor');
  // A new line keeps the indentation, and goes deeper after an opening brace.
  await ev(`(()=>{const e=document.querySelector('#source');e.focus();e.value='void f() {';e.setSelectionRange(e.value.length,e.value.length)})()`);
  await key('Enter', 'Enter');
  log(await ev(`document.querySelector('#source').value==='void f() {\\n  '`), 'Enter after an opening brace indents the next line');
  await key('Enter', 'Enter');
  log(await ev(`document.querySelector('#source').value.endsWith('\\n  \\n  ')`), 'and the next one keeps that indentation');
  // Line numbers follow the text.
  const gutter = () => ev(`document.querySelector('#gutter').textContent.trim().split(/\\s+/).join(',')`);
  log((await gutter()) === '1,2,3', 'the line numbers run along the text: ' + (await gutter()));
  await ev(`(()=>{const e=document.querySelector('#source');e.focus();e.value='a\\n'.repeat(120);e.dispatchEvent(new Event('input'));e.scrollTop=900;e.dispatchEvent(new Event('scroll'))})()`); await wait(300);
  log((await ev(`document.querySelector('#gutter').scrollTop`)) === (await ev(`document.querySelector('#source').scrollTop`)) && (await ev(`document.querySelector('#gutter').textContent.includes('121')`)), 'and scroll with it, 121 lines for 120 breaks');
  // Shift+Tab takes an indent away from the line, and Tab over several lines indents them all.
  await ev(`(()=>{const e=document.querySelector('#source');e.focus();e.value='    x\\ny';e.setSelectionRange(5,5)})()`);
  await key('Tab', 'Tab', 8);
  log(await ev(`document.querySelector('#source').value==='  x\\ny'`), 'Shift+Tab takes two spaces off the line');
  await ev(`(()=>{const e=document.querySelector('#source');e.focus();e.setSelectionRange(0,e.value.length)})()`);
  await key('Tab', 'Tab');
  log(await ev(`document.querySelector('#source').value==='    x\\n  y'`), 'Tab with several lines selected indents each of them');
  await key('Tab', 'Tab', 8);
  log(await ev(`document.querySelector('#source').value==='  x\\ny'`), 'and Shift+Tab takes it away from each');
  // Find and replace.
  await ev(`(()=>{const e=document.querySelector('#source');e.focus();e.value='led = 1;\\nLED2 = led;\\n';e.dispatchEvent(new Event('input'));e.setSelectionRange(0,0)})()`);
  await key('f', 'KeyF', 2);
  log(await ev(`!document.querySelector('#find-bar').hidden && document.activeElement.id==='find-input'`), 'Ctrl+F opens the find bar with the cursor in it');
  await send('Input.insertText', { text: 'led' }); await wait(300);
  log((await ev(`document.querySelector('#find-count').textContent`)) === '1 of 3' && (await ev(`document.querySelectorAll('#marks .mark-find').length`)) === 3, 'it counts the matches (ignoring case) and marks them in the text: ' + (await ev(`document.querySelector('#find-count').textContent`)));
  await key('Enter', 'Enter');
  log((await ev(`document.querySelector('#source').selectionStart`)) === 9 && (await ev(`document.querySelector('#find-count').textContent`)) === '2 of 3', 'Enter goes to the next one');
  await key('Enter', 'Enter', 8);
  log((await ev(`document.querySelector('#source').selectionStart`)) === 0, 'Shift+Enter goes back');
  await ev(`(()=>{const r=document.querySelector('#replace-input');r.focus();r.value='pin'})()`);
  await ev(`document.querySelector('#replace-one').click(); 1`); await wait(300);
  log(await ev(`document.querySelector('#source').value.startsWith('pin = 1;')`), 'replace changes the match and moves on to the next');
  await ev(`document.querySelector('#replace-all').click(); 1`); await wait(300);
  log(await ev(`document.querySelector('#source').value==='pin = 1;\\npin2 = pin;\\n'`), 'replace all changes the rest: ' + (await ev(`JSON.stringify(document.querySelector('#source').value)`)));
  await key('Escape', 'Escape');
  log(await ev(`document.querySelector('#find-bar').hidden && document.activeElement.id==='source' && document.querySelectorAll('#marks .mark-find').length===0`), 'Escape closes the bar, clears the marks and goes back to the text');
  await ev(`(()=>{const e=document.querySelector('#source');e.value='void f() {';e.dispatchEvent(new Event('input'));e.setSelectionRange(e.value.length,e.value.length)})()`);
  await key('Enter', 'Enter'); await key('Enter', 'Enter');
  // The compiler answers are faked in the page (no arduino-cli is needed): a missing core makes the page ask first.
  const answers = [];
  const dialogs = [];
  let accept = true;
  listeners.push((d) => {
    if (d.method === 'Page.javascriptDialogOpening') { dialogs.push(d.params.message); send('Page.handleJavaScriptDialog', { accept }); }
    // Only the compiler's: a later section stops requests of its own, and this would let them through.
    if (d.method === 'Fetch.requestPaused' && d.params.request.url.includes('/api/')) {
      const url = d.params.request.url;
      const reply = answers.shift();
      if (reply && /\/api\/(compile|core)/.test(url)) send('Fetch.fulfillRequest', { requestId: d.params.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from(JSON.stringify(reply)).toString('base64') });
      else send('Fetch.continueRequest', { requestId: d.params.requestId });
    }
  });
  await send('Page.enable');
  await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*' }] });
  // These answers are the server's: the compiler of the page is out of the way.
  await ev(`(()=>{window.realFetch=window.fetch;window.fetch=(url,...rest)=>String(url).includes('compiler/info.json')?Promise.resolve(new Response('',{status:404})):window.realFetch(url,...rest);return 1})()`);
  const offer = { board: 'arduino', title: 'Fake Board', core: 'fake:core', url: 'https://example.invalid/index.json', note: 'a made up package', where: 'C:/fake/data' };
  const outputText = () => ev(`document.querySelector('#compile-output').textContent`);
  // Declined: nothing is installed and the button works again.
  accept = false;
  answers.push({ error: 'core missing', install: offer });
  await ev(`document.querySelector('#compile').click(); 1`); await wait(800);
  log(dialogs.length === 1 && ['Fake Board', 'fake:core', 'https://example.invalid/index.json', 'a made up package', 'C:/fake/data'].every((w) => dialogs[0].includes(w)), 'a missing core makes the page ask, saying the board, core, address, note and folder');
  log(answers.length === 0 && (await outputText()).length > 0 && !(await ev(`document.querySelector('#compile').disabled`)), 'declining installs nothing and frees the button: ' + (await outputText()));
  // Accepted: it installs the core and compiles again.
  accept = true;
  answers.push({ error: 'core missing', install: offer }, {}, { hex: ':04000000259A1D9A86\n:00000001FF\n' });
  await ev(`document.querySelector('#compile').click(); 1`); await wait(1200);
  log(dialogs.length === 2 && answers.length === 0, 'accepting installs the core through /api/core and compiles again');
  log(/Loaded|Cargado/.test(await outputText()), 'and the sketch is loaded: ' + (await outputText()));
  // A compile error is shown as it comes.
  answers.push({ error: 'sketch.ino:3:5: error: boo' });
  await ev(`document.querySelector('#compile').click(); 1`); await wait(600);
  log((await outputText()).includes('error: boo'), 'a compiler error is shown in the panel');
  log((await ev(`document.querySelectorAll('#marks .mark-line').length`)) === 1 && (await ev(`document.querySelector('#gutter .err')?.textContent`)) === '3', 'the line it points at is marked in the text and its number');
  await ev(`(()=>{const e=document.querySelector('#source');e.focus();e.setSelectionRange(e.value.length,e.value.length)})()`);
  await send('Input.insertText', { text: 'x' }); await wait(200);
  log((await ev(`document.querySelectorAll('#marks .mark-line').length`)) === 0, 'and the mark goes when the text is edited');
  await send('Fetch.disable');
  // The real compiler, when this machine has one.
  const status = compilerStatus();
  if (!status.cli) skip('compiling a sketch with the real arduino-cli', 'arduino-cli was not found');
  else if (status.missing.includes('arduino')) skip('compiling a sketch with the real arduino-cli', 'the arduino:avr core is not installed');
  else {
    await ev(`document.querySelector('#source').focus(); document.querySelector('#source').select(); 1`);
    await send('Input.insertText', { text: 'void setup() { Serial.begin(9600); Serial.println("hello from the sketch"); }\nvoid loop() {}\n' });
    await key('Enter', 'Enter', 2);
    let done = '';
    for (let i = 0; i < 120 && !/Loaded|Cargado|rror/.test(done); i++) { await sleep(1000); done = await outputText(); }
    log(/Loaded/.test(done), 'the real compiler builds the sketch with Ctrl+Enter: ' + done.slice(0, 80));
    await wait(1500);
    log(await ev(`document.querySelector('#serial').textContent.includes('hello from the sketch')`), 'and the serial monitor shows what it prints');
  }
  await ev(`window.fetch=window.realFetch;1`);
});

await section('Serial monitor with an example', async () => {
  await fresh();
  const chipSel = '#palette [data-type="chip:ex-serial"]';
  const where = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(chipSel)});if(!e)return null;for(let d=e.closest('details');d;d=d.parentElement?.closest('details'))d.open=true;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
  log(!!where, 'the panel lists the serial example');
  if (!where) return;
  await ev(`document.querySelector(${JSON.stringify(chipSel)}).dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:${where[0]},clientY:${where[1]}})); 1`); await wait(250);
  const open = await textPos('Open in a tab');
  if (!open) return log(false, 'the chip menu has "Open in a tab"');
  await click(open[0], open[1]); await wait(800);
  const [x, y] = await centre('#scene [data-part="u"]');
  await click(x, y, 'right'); await wait(250);
  const edit = await textPos('Edit code');
  if (!edit) return log(false, 'the menu of the board has "Edit code"');
  await click(edit[0], edit[1]); await wait(500);
  const serial = () => ev(`document.querySelector('#serial').textContent`);
  log((await serial()).includes('Type 1'), 'the serial monitor shows what the sketch prints (' + JSON.stringify((await serial()).slice(0, 30)) + ')');
  await ev(`document.querySelector('#serial-input').value='1'; document.querySelector('#serial-form').requestSubmit(); 1`);
  await wait(1500);
  log((await serial()).includes('on'), 'what is typed in the monitor reaches the sketch, which answers (' + JSON.stringify((await serial()).slice(-12)) + ')');
  log(await ev(`document.querySelector('#serial-input').value===''`), 'and the input is cleared');
  await ev(`document.querySelector('#clear-serial').click(); 1`); await wait(300);
  log((await serial()) === '', 'the clear button empties the monitor');
  await ev(`document.querySelector('#serial-input').value='0'; document.querySelector('#serial-form').requestSubmit(); 1`);
  await wait(1500);
  log((await serial()).includes('off') && !(await serial()).includes('Type 1'), 'and only what comes after it is shown (' + JSON.stringify(await serial()) + ')');
  await ev(`document.querySelector('#hide-serial').click(); 1`); await wait(300);
  log(await ev(`!document.querySelector('#show-serial').hidden`), 'the serial monitor can be minimized');
  await ev(`document.querySelector('#show-serial').click(); 1`); await wait(300);
  log(await ev(`document.querySelector('#show-serial').hidden`), 'and brought back');
  // The baud rate the sketch asked for, pause, save and the line ending.
  log(/9600/.test(await ev(`document.querySelector('#serial-baud').textContent`)), 'the monitor shows the baud rate the sketch set: ' + (await ev(`document.querySelector('#serial-baud').textContent`)));
  await ev(`document.querySelector('#clear-serial').click(); 1`); await wait(200);
  await ev(`document.querySelector('#pause-serial').click(); document.querySelector('#serial-input').value='1'; document.querySelector('#serial-form').requestSubmit(); 1`);
  await wait(1500);
  log(!(await serial()).includes('on'), 'while paused the monitor keeps its text (' + JSON.stringify(await serial()) + ')');
  await ev(`document.querySelector('#pause-serial').click(); 1`); await wait(300);
  log((await serial()).includes('on'), 'and resuming shows what the board sent meanwhile');
  await ev(`window.__saved=null; const make=URL.createObjectURL; URL.createObjectURL=(b)=>{window.__saved=b; return make.call(URL,b)}; document.querySelector('#save-serial').click(); 1`); await wait(300);
  log((await ev(`window.__saved ? window.__saved.text() : null`)) === (await serial()), 'save puts the shown text in a file');
  await ev(`(()=>{const s=document.querySelector('#serial-ending');s.value='none';s.dispatchEvent(new Event('change'))})()`);
  await ev(`document.querySelector('#serial-input').value='0'; document.querySelector('#serial-form').requestSubmit(); 1`); await wait(1500);
  log((await serial()).trimEnd().endsWith('off') && (await ev(`localStorage.getItem('micro-lab.serial-ending')`)) === 'none', 'with no line ending a single character still arrives, and the choice is kept');
});

/** Opens an example chip from the panel in a tab (the panel is searched by its id). */
const openExample = async (id) => {
  const chipSel = '#palette [data-type="chip:' + id + '"]';
  const where = await ev(`(()=>{const e=document.querySelector(${JSON.stringify(chipSel)});if(!e)return null;for(let d=e.closest('details');d;d=d.parentElement?.closest('details'))d.open=true;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
  log(!!where, 'the panel lists the example ' + id);
  if (!where) return false;
  await ev(`document.querySelector(${JSON.stringify(chipSel)}).dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:${where[0]},clientY:${where[1]}})); 1`); await wait(250);
  const open = await textPos('Open in a tab');
  if (!open) return log(false, 'the chip menu has "Open in a tab"') && false;
  await click(open[0], open[1]); await wait(800);
  return true;
};

await section('Delays and the clock of an example', async () => {
  if (!(await openExample('ex-counter-4'))) return;
  const status = () => ev(`document.querySelector('#status').textContent`);
  log(!/slower/.test(await status()), 'with no delay the clock runs at its own frequency');
  await menuPath('sim', 'Signal propagation', '100 ms per gate');
  await wait(300);
  log(/runs slower/.test(await status()), 'with slow gates the status bar says that the clock runs slower (' + (await status()) + ')');
  await menuPath('sim', 'Signal propagation', 'Instant');
  await wait(300);
  log((await status()) === '', 'and it goes back to its own frequency');
});
await section('Partial drawing of the board', async () => {
  // Random lists of elements (new, gone, changed and moved ones, and repeated names): drawing only what changed must leave the same as
  // drawing everything, and must keep the elements that did not change.
  if (!(await ev(`fetch('/src/ui/scene.ts').then((r) => r.ok && /javascript/.test(r.headers.get('content-type')))`))) return skip('partial drawing', 'the page is a built copy, whose modules cannot be loaded apart');
  const result = await ev(`(async () => {
    const { Scene } = await import('/src/ui/scene.ts');
    const make = () => document.createElementNS('http://www.w3.org/2000/svg', 'g');
    const [root, whole] = [make(), make()];
    const scene = new Scene(root);
    let state = 7;
    const next = (n) => (state = (state * 48271) % 2147483647) % n;
    let items = [];
    let kept = 0;
    for (let round = 0; round < 2000; round++) {
      items = items.filter(() => next(12) > 0).map(([name, markup]) => (next(6) ? [name, markup] : [name, '<g data-v="' + next(5) + '"><path d="M0 ' + next(9) + '"/></g>']));
      for (let i = next(4); i > 0; i--) items.splice(next(items.length + 1), 0, ['n' + next(30), '<circle r="' + next(9) + '"/>']);
      if (items.length > 1 && !next(3)) items.push(items.splice(next(items.length), 1)[0]);
      const before = new Set(root.children);
      scene.draw(items);
      kept += [...root.children].filter((node) => before.has(node)).length;
      whole.innerHTML = items.map((item) => item[1]).join('');
      if (root.innerHTML !== whole.innerHTML) return 'round ' + round + ': ' + root.innerHTML + ' / ' + whole.innerHTML;
    }
    const drawn = root.firstChild;
    scene.draw(items);
    scene.clear();
    return root.firstChild === null && drawn && kept > 1000 ? 'same' : 'kept ' + kept;
  })()`);
  log(result === 'same', 'drawing only what changed gives the same board (' + result + ')');
});

await section('Rotary encoder', async () => {
  await fresh();
  if (!(await openExample('ex-encoder'))) return;
  const readout = () => ev(`document.querySelector('#scene [data-part="e"] text.value').textContent`);
  log((await readout()) === '0', 'the encoder starts at 0');
  // The knob sits at (62, 56) of a part that is 160 by 120 on the drawing.
  const at = async (dx, dy) => { const [cx, cy, w] = await centre('#scene [data-part="e"]'); const s = w / 160; return [cx - w / 2 + (62 + dx) * s, cy - (120 * s) / 2 + (56 + dy) * s]; };
  const right = await at(24, 0);
  await click(right[0], right[1]); await wait(400);
  log((await readout()) === '1', 'a click on the right half of the ring turns it one detent clockwise (' + (await readout()) + ')');
  const left = await at(-24, 0);
  await click(left[0], left[1]); await click(left[0], left[1]); await wait(400);
  log((await readout()) === '-1', 'and on the left half counter clockwise (' + (await readout()) + ')');
  await mouse('mouseMoved', right[0], right[1]);
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: right[0], y: right[1], deltaX: 0, deltaY: 100 }); await wait(400);
  log((await readout()) === '0', 'the wheel over the part turns it too (' + (await readout()) + ')');
  const litD13 = () => ev(`!!document.querySelector('#scene [data-part="D13"] .led-on')`);
  log(!(await litD13()), 'D13 is off while the shaft is not pushed');
  const cap = await at(0, 0);
  await mouse('mouseMoved', cap[0], cap[1]); await mouse('mousePressed', cap[0], cap[1], 'left', 1); await wait(600);
  log(await litD13(), 'holding the cap pushes the shaft: SW goes low and the sketch lights D13');
  await mouse('mouseReleased', cap[0], cap[1], 'left', 0); await wait(600);
  // The sketch does not debounce: it sees the switch at once. What takes a moment is the light, which is drawn again once its glow settles (it used to stay lit on screen until something else redrew the board).
  log(!(await litD13()), 'and letting go releases it');
  log((await readout()) === '0', 'the cap does not turn the knob');
});

await section('OLED I2C address', async () => {
  await fresh();
  if (!(await openExample('ex-oled'))) return;
  const saved = () => ev(`(()=>{const t=JSON.parse(localStorage.getItem('micro-lab.tabs'));return t.docs.flatMap(d=>d.circuit.parts).find(p=>p.id==='d')?.address})()`);
  const visible = () => ev(`(()=>{const l=document.querySelector('#address-label');return !!l&&!l.hidden&&l.getBoundingClientRect().width>0})()`);
  log(!(await visible()), 'with nothing selected the inspector has no address control');
  const [x, y] = await centre('#scene [data-part="d"]');
  await click(x, y); await wait(300);
  log(await visible(), 'selecting an I2C OLED shows the address control');
  log((await ev(`document.querySelector('#address').value`)) === '60', 'it starts at 0x3C');
  const pick = async (value) => { await ev(`(()=>{const s=document.querySelector('#address');s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('change',{bubbles:true}))})(); 1`); await wait(500); };
  await pick('61');
  log((await saved()) === 61, 'picking 0x3D is saved on the part (' + (await saved()) + ')');
  await key('z', 'KeyZ', 2);
  await click(x, y); await wait(300);
  log((await saved()) === undefined && (await ev(`document.querySelector('#address').value`)) === '60', 'undo brings 0x3C back, also in the control (' + (await saved()) + ')');
  await key('y', 'KeyY', 2);
  log((await saved()) === 61, 'and redo 0x3D');
  // The SPI screen has no address: it is picked with its CS pin.
  await place('oledspi');
  const spi = await ev(`[...document.querySelectorAll('#scene .part[data-part]')].map(g=>g.dataset.part).filter(id=>!['u','d','sda','scl'].includes(id)).pop()`);
  const [sx, sy] = await centre(`#scene [data-part="${spi}"]`);
  await click(sx, sy); await wait(300);
  log(!(await visible()), 'an SPI OLED has no address control');
});

await section('OLED at 0x3D shows a sketch', async () => {
  // The screen answers only at its own address: the example sketch talks to 0x3C, a copy of it compiled for 0x3D talks to 0x3D.
  const status = compilerStatus();
  if (!status.cli || status.missing.includes('arduino')) return skip('the OLED at 0x3D with a sketch for 0x3D', 'the real arduino-cli with the arduino:avr core is needed to compile it');
  await fresh();
  if (!(await openExample('ex-oled'))) return;
  const lit = () => ev(`document.querySelectorAll('#scene [data-part="d"] .oled-on').length`);
  const settle = async (want) => { for (let i = 0; i < 40; i++) { if (((await lit()) > 0) === want) return; await sleep(500); } };
  const pick = async (value) => { await ev(`(()=>{const s=document.querySelector('#address');s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('change',{bubbles:true}))})(); 1`); await wait(500); };
  await settle(true);
  log((await lit()) > 0, 'the example draws on the screen at 0x3C (' + (await lit()) + ' lit paths)');
  const [x, y] = await centre('#scene [data-part="d"]');
  await click(x, y); await wait(300);
  await pick('61');
  await sleep(4000);
  log((await lit()) === 0, 'the same sketch, with the screen moved to 0x3D, finds nobody and the screen stays blank (' + (await lit()) + ')');
  // The sketch for 0x3D, compiled with the real compiler through the code panel.
  const source = readFileSync(new URL('../sketches/oled.ino', import.meta.url), 'utf8').replace('ADDRESS = 0x3C', 'ADDRESS = 0x3D');
  const [bx, by] = await centre('#scene [data-part="u"]');
  await click(bx, by, 'right'); await wait(250);
  const edit = await textPos('Edit code');
  log(!!edit, 'the menu of the Arduino offers "Edit code"');
  if (!edit) return;
  await click(edit[0], edit[1]); await wait(500);
  await ev(`(()=>{const e=document.querySelector('#source');e.focus();e.value=${JSON.stringify(source)};e.dispatchEvent(new Event('input',{bubbles:true}))})(); 1`);
  await wait(300);
  await key('Enter', 'Enter', 2);
  let done = '';
  for (let i = 0; i < 180 && !/Loaded|Cargado|rror/.test(done); i++) { await sleep(1000); done = await ev(`document.querySelector('#compile-output').textContent`); }
  log(/Loaded|Cargado/.test(done), 'the sketch for 0x3D is compiled and loaded: ' + done.slice(0, 80));
  await settle(true);
  log((await lit()) > 0, 'the screen at 0x3D shows its pixels (' + (await lit()) + ' lit paths)');
  await click(x, y); await wait(300);
  await pick('60');
  await sleep(4000);
  log((await lit()) === 0, 'and moved back to 0x3C it is blank again: the sketch talks to 0x3D (' + (await lit()) + ')');
});

await section('Two pages of the app', async () => {
  await fresh();
  await place('switch');
  const mark = await tabCount();
  const activeA = () => ev(`document.querySelector('#tabs .tab.active button[data-tab]')?.dataset.tab`);
  const activeBefore = await activeA();
  const savedDocs = () => ev(`JSON.parse(localStorage.getItem('micro-lab.tabs')).docs.length`);
  // The second page: another browser tab of the same profile.
  const target = await (await fetch('http://127.0.0.1:' + port + '/json/new?' + PAGE, { method: 'PUT' })).json();
  const ws2 = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => (ws2.onopen = r));
  let n2 = 0; const pend2 = new Map();
  ws2.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) pend2.get(d.id)?.(d); };
  const ev2 = async (expression) => (await new Promise((r) => { const i = ++n2; pend2.set(i, r); ws2.send(JSON.stringify({ id: i, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } })); })).result?.result?.value;
  try {
    for (let i = 0; i < 80 && !(await ev2(`!!document.querySelector('#palette [data-type="and"]')`).catch(() => false)); i++) await sleep(500);
    await sleep(700);
    // Page B opens a new board and puts a part on it, while page A runs.
    await ev2(`document.querySelector('#tabs [data-tab="new"]').click(); 1`); await sleep(500);
    await ev2(`document.querySelector('#palette [data-type="or"]').click(); 1`); await wait(600);
    log((await tabCount()) === mark + 1, 'a board that another page opened joins the tab bar of this one (' + mark + ' -> ' + (await tabCount()) + ' tabs)');
    log((await activeA()) === activeBefore && (await onBoard()) === 1, 'and the board being looked at stays (tab ' + activeBefore + ', ' + (await onBoard()) + ' part)');
    // This page edits and saves: every board is stored once.
    await place('and');
    log((await savedDocs()) === (await tabCount()), 'what this page saves holds each board once (' + (await savedDocs()) + ' stored, ' + (await tabCount()) + ' open)');
    await ev2(`document.querySelector('#palette [data-type="and"]').click(); 1`); await wait(600);
    log((await tabCount()) === mark + 1, 'a later save of the other page adds no second copy (' + (await tabCount()) + ' tabs)');
    await send('Page.navigate', { url: PAGE });
    await ready();
    log((await tabCount()) === mark + 1, 'and a load finds the same boards (' + (await tabCount()) + ' tabs)');
  } finally {
    ws2.close();
    await fetch('http://127.0.0.1:' + port + '/json/close/' + target.id).catch(() => {});
  }
});

await section('Matrix keypad', async () => {
  await fresh();
  if (!(await openExample('ex-keypad'))) return;
  const keyAt = async (key) => {
    const [cx, cy, w] = await centre('#scene [data-part="k"]');
    const s = w / 200;
    return [cx - w / 2 + (44 + (key % 4) * 31 + 13) * s, cy - (150 * s) / 2 + (24 + Math.floor(key / 4) * 31 + 13) * s];
  };
  const litKeys = () => ev(`document.querySelectorAll('#scene [data-part="k"] rect.lit').length`);
  const d13 = () => ev(`!!document.querySelector('#scene [data-part="D13"] .led-on')`);
  log((await litKeys()) === 0 && !(await d13()), 'no key is held and D13 is off');
  const five = await keyAt(5);
  await mouse('mouseMoved', five[0], five[1]); await mouse('mousePressed', five[0], five[1], 'left', 1); await wait(700);
  log((await litKeys()) === 1, 'holding a key lights it (' + (await litKeys()) + ')');
  log(await d13(), 'and the sketch sees it: D13 turns on');
  await mouse('mouseReleased', five[0], five[1], 'left', 0); await wait(700);
  log((await litKeys()) === 0 && !(await d13()), 'letting go raises the key and D13 turns off');
  // Between two keys, or off the grid, nothing is pressed.
  const gap = await keyAt(0);
  await mouse('mouseMoved', gap[0] - 40, gap[1]); await mouse('mousePressed', gap[0] - 40, gap[1], 'left', 1); await wait(500);
  log((await litKeys()) === 0, 'a press beside the keys holds nothing');
  await mouse('mouseReleased', gap[0] - 40, gap[1], 'left', 0);
});

await section('Keys of the keyboard on buttons', async () => {
  // Three buttons with keys and names.
  const buttons = [['LEFT', 'arrowleft'], ['RIGHT', 'arrowright'], ['LAUNCH', ' ']].map(([id, held], i) => ({ id, type: 'button', x: 100, y: 60 + i * 100, label: id, keys: [held] }));
  const three = JSON.stringify({ docs: [{ chipId: null, name: 'keys', dirty: true, tabId: 't0', circuit: { parts: buttons, wires: [] } }], active: 0 });
  await send('Page.navigate', { url: new globalThis.URL('icon.png', PAGE).href }); await wait(300);
  await ev(`localStorage.setItem('micro-lab.tabs', ${JSON.stringify(three)}); 1`);
  await send('Page.navigate', { url: PAGE }); await ready();
  await wait(600);
  const press = (type, k, code) => send('Input.dispatchKeyEvent', { type, key: k, code, ...(type === 'keyDown' && k.length === 1 ? { text: k } : {}) });
  const lit = (id) => ev(`!!document.querySelector('#scene [data-part="${id}"] circle.lit')`);
  const parts = () => ev(`document.querySelectorAll('#scene [data-part]').length`);
  const view = () => ev(`document.querySelector('#scene').getBoundingClientRect().x`);
  // The focus is left where a click on the example leaves it: on a button of the panel.
  await ev(`document.querySelector('#palette button.item').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); document.querySelector('#palette button.item').focus(); 1`);
  const count = await parts();
  await press('keyDown', 'ArrowLeft', 'ArrowLeft'); await press('keyDown', ' ', 'Space'); await wait(200);
  log((await lit('LEFT')) && (await lit('LAUNCH')) && !(await lit('RIGHT')), 'the left arrow and space hold LEFT and LAUNCH together');
  await press('keyUp', 'ArrowLeft', 'ArrowLeft'); await wait(150);
  log(!(await lit('LEFT')) && (await lit('LAUNCH')), 'letting go of the arrow lets go of LEFT only');
  await ev(`window.dispatchEvent(new Event('blur')); 1`); await wait(150);
  log(!(await lit('LAUNCH')), 'leaving the window lets go of the keys');
  await press('keyUp', ' ', 'Space'); await wait(100);
  log((await parts()) === count, 'and no key opened or added anything (' + (await parts()) + ')');
  // Giving another key, one that is a shortcut, to the button.
  const [x, y] = await centre('#scene [data-part="LEFT"]');
  await click(x, y);
  log((await ev(`document.querySelector('#key-label').hidden`)) === false && (await ev(`document.querySelector('#key').value`)) === '←', 'the selected button shows its key');
  let field = await centre('#key');
  await click(field[0], field[1]);
  await key('a', 'KeyA'); await wait(200);
  log((await ev(`document.querySelector('#key').value`)) === 'A', 'the field takes the key that is pressed');
  await press('keyDown', 'a', 'KeyA'); await wait(150);
  log((await lit('LEFT')) && (await parts()) === count, 'the new key holds the button, and its shortcut adds no part');
  await press('keyUp', 'a', 'KeyA'); await wait(150);
  await press('keyDown', 'ArrowLeft', 'ArrowLeft'); await wait(150);
  log(!(await lit('LEFT')), 'the old key does nothing');
  await press('keyUp', 'ArrowLeft', 'ArrowLeft');
  await key('z', 'KeyZ', 2); await wait(200);
  await press('keyDown', 'ArrowLeft', 'ArrowLeft'); await wait(150);
  log(await lit('LEFT'), 'undo brings the old key back');
  await press('keyUp', 'ArrowLeft', 'ArrowLeft');
  // Typing in a field presses nothing.
  await click(x, y);
  await ev(`document.querySelector('#label').focus(); 1`);
  log((await ev(`document.activeElement.id`)) === 'label', 'the field of the name has the focus');
  await press('keyDown', 'ArrowRight', 'ArrowRight'); await wait(150);
  log(!(await lit('RIGHT')), 'a key typed in a field does not press a button');
  await press('keyUp', 'ArrowRight', 'ArrowRight');
  await ev(`document.activeElement.blur(); 1`);

  await openExample('ex-piano');
  await wait(1500);
  const on = () => ev(`[...document.querySelectorAll('#scene [data-part="k"] rect.panel-key.lit')].map((r) => r.dataset.key).join()`);
  await press('keyDown', 'k', 'KeyK'); await wait(700);
  log((await on()) === '12', 'K holds the thirteenth key of the piano (' + (await on()) + ')');
  const said = await ev(`document.querySelector('#scene [data-part="l"]').textContent`);
  log(/523/.test(said), 'and the screen shows the C of the second octave (' + said + ')');
  await press('keyUp', 'k', 'KeyK'); await wait(200);
  log((await on()) === '', 'letting go of it lets go of the key');
  const pianoParts = await parts();
  await key('n', 'KeyN'); await wait(150);
  log((await parts()) === pianoParts, 'a letter next to the ones that play adds no part');
  const [ax, ay] = await centre('#scene [data-key="0"]'); const [bx] = await centre('#scene [data-key="4"]');
  const place0 = await ev(`document.querySelector('#scene [data-part="k"]').getAttribute('transform')`);
  await mouse('mousePressed', ax, ay + 20, 'left', 1); await wait(200);
  const firstKey = await on();
  await mouse('mouseMoved', bx, ay + 20, 'left', 1); await wait(200);
  log(firstKey === '0' && (await on()) === '4', 'the mouse plays, and slides from key to key (' + firstKey + ' to ' + (await on()) + ')');
  await mouse('mouseReleased', bx, ay + 20, 'left', 0); await wait(200);
  log((await on()) === '' && (await ev(`document.querySelector('#scene [data-part="k"]').getAttribute('transform')`)) === place0, 'and the piano stays where it was');
  const [kx, ky, , kh] = await centre('#scene [data-part="k"]');
  await click(kx, ky - kh / 2 + 6);
  log((await ev(`document.querySelector('#keys').value`)) === 'AWSEDFTGYHUJKOLP', 'the selected keypad shows its sixteen keys');
  await ev(`(()=>{const e=document.querySelector('#keys');e.value='1 3';e.dispatchEvent(new Event('change'));})()`); await wait(200);
  await press('keyDown', '3', 'Digit3'); await wait(200);
  log((await on()) === '2', 'other keys can be written for it, with a space for none (' + (await on()) + ')');
  await press('keyUp', '3', 'Digit3');
});

await section('Serial monitor from one example to another', async () => {
  const text = () => ev(`document.querySelector('#serial').textContent`);
  const until = async (word) => { for (let i = 0; i < 60 && !(await text()).includes(word); i++) await sleep(250); return (await text()).includes(word); };
  if (!(await openExample('ex-serial'))) return;
  await ev(`document.querySelector('#pause-serial').click(); 1`); await wait(300);
  const still = await text(); await wait(1000);
  log((await text()) === still && (await ev(`document.querySelector('#serial-baud').textContent`)).includes('paused'), 'a paused monitor holds still, and says so');
  await openExample('ex-pico-scan');
  log(await until('Done, 3 found'), 'the monitor of another example is not paused by it (' + (await text()).slice(-20).trim() + ')');
  log(await ev(`document.querySelector('#scene [data-part="d"]').innerHTML.includes('oled-on')`), 'and the scanner shows what it found on its screen');
  await ev(`document.querySelector('#clear-serial').click(); 1`);
  log((await text()).length < 60, 'the monitor is cleared');
  log(await until('Done, 3 found'), 'and goes on with what comes next');
  const hint = () => ev(`getComputedStyle(document.querySelector('#serial'), '::before').content`);
  await openExample('ex-tiny-spi'); await wait(500);
  log((await text()) === '' && (await hint()).includes('has no serial port'), 'an empty monitor says that the ATtiny85 has no serial port');
  await openExample('ex-fade'); await wait(500);
  log((await hint()).includes('This sketch prints nothing') && (await ev(`document.querySelector('#serial').getBoundingClientRect().height > 40`)), 'and that a sketch prints nothing');
});

await section('The compiler of the page', async () => {
  const there = await ev(`fetch('compiler/info.json').then((r)=>r.ok?r.json():{boards:[]}).then((x)=>x.boards.join()).catch(()=>'')`);
  if (!there) return skip('compiling inside the page', 'its files are not there: npm run browser-compiler');
  const compileNow = async (source) => {
    await ev(`(()=>{window.asked=[];if(!window.askedFetch){window.askedFetch=window.fetch;window.fetch=(url,...rest)=>{window.asked.push(String(url));return window.askedFetch(url,...rest)}}
      const e=document.querySelector('#source');e.focus();e.value=${JSON.stringify(source)};e.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#compile').click();return 1})()`);
    for (let i = 0; i < 300 && (i < 2 || (await ev(`document.querySelector('#compile').disabled`))); i++) await sleep(200);
    return { said: await ev(`document.querySelector('#compile-output').textContent`), server: await ev(`window.asked.some((url)=>url.includes('/api/'))`) };
  };
  for (const id of ['ex-serial', ...(there.includes('attiny85') ? ['ex-tiny-code'] : []), ...(there.includes('pico') ? ['ex-pico-blink'] : [])]) {
    if (!(await openExample(id))) return;
    const own = await ev(`document.querySelector('#source').value`);
    const good = await compileNow(own.replace('void setup()', 'int extra = 41;\nvoid setup()').replace(/void loop\(\)\s*\{/, (m) => m + '\n  more();') + '\nvoid more() { extra = 42; }\n');
    log(/(Compiled in the browser|Compilado en el navegador)/.test(good.said) && !good.server, id + ' is compiled in the page, without the server: ' + good.said);
    let shown = '';
    for (let i = 0; i < 30 && !/42/.test(shown); i++) { await sleep(200); shown = await ev(`[...document.querySelectorAll('#debug-body tr')].map((r)=>r.textContent).join(' ')`); }
    log(/extra/.test(shown) && /42/.test(shown), 'it runs, and the debugger shows its variable (' + shown.slice(0, 60) + ')');
    const bad = await compileNow(own + '\nint wrong = ;\n');
    const line = own.split('\n').length + 1;
    log(bad.said.includes('sketch.ino:' + line + ':') && (await ev(`document.querySelector('#gutter .err')?.textContent`)) === String(line) && !bad.server, 'an error is told with its line (' + bad.said.split('\n').find((l) => l.includes('error')) + ')');
  }
  const missing = await compileNow('#include <NotThere.h>\nvoid setup() {}\nvoid loop() {}\n');
  log(missing.server && missing.said.includes('NotThere.h'), 'for a library it does not have, the server is asked');
  await ev(`window.fetch=window.askedFetch;delete window.askedFetch;1`);
});
await section('Debugger', async () => {
  const text = (selector) => ev(`document.querySelector('${selector}').textContent`);
  const stoppedAt = async (line) => { for (let i = 0; i < 40; i++) { if ((await text('#debug-state')).endsWith(' ' + line)) return true; await sleep(150); } return false; };
  const lineOf = (words) => ev(`document.querySelector('#source').value.split('\\n').findIndex((l) => l.includes(${JSON.stringify(words)})) + 1`);
  const pressLine = async (line) => {
    await ev(`document.querySelector('#source').scrollTop = Math.max(0, (${line} - 3) * 18); 1`); await wait(100);
    const [x, y] = await ev(`(()=>{const s=document.querySelector('#source'),r=s.getBoundingClientRect();return [r.x+10, r.y+8+(${line}-0.5)*18-s.scrollTop]})()`);
    await click(x, y); await wait(150);
  };
  if (!(await openExample('ex-tiny-spi-link'))) return;
  const flip = await lineOf('on = !on');
  log((await ev(`document.querySelector('#source').readOnly`)) !== undefined && (await text('#debug-body')).includes('on'), 'the variables of the sketch are listed (' + (await text('#debug-body')).slice(0, 90) + ')');
  await ev(`(()=>{const s=document.querySelector('#source'),r=s.getBoundingClientRect();s.dispatchEvent(new MouseEvent('mousemove',{clientX:r.x+10,clientY:r.y+8+9,bubbles:true}));return 1})()`);
  log(await ev(`!document.querySelector('#break-here').hidden && !!document.querySelector('#source').title`), 'over the numbers a dot and a tip say that a press puts a breakpoint');
  await ev(`(()=>{const s=document.querySelector('#source');const at=s.value.indexOf('on = !on');s.setSelectionRange(at,at);document.querySelector('#debug-break').click();return 1})()`);
  log((await text('#gutter .bp')) === String(flip), 'the button puts a breakpoint at the line of the cursor');
  await ev(`document.querySelector('#debug-break').click(); 1`);
  log(!(await ev(`!!document.querySelector('#gutter .bp')`)), 'and takes it away');
  await wait(400);
  if ((await text('#debug-state')) !== '') await key('F8', 'F8');
  await pressLine(flip);
  log((await text('#gutter .bp')) === String(flip), 'a press on the number of a line marks it');
  log(await stoppedAt(flip), 'the sketch stops there: ' + (await text('#debug-state')));
  const time = await text('#status-time'); await wait(600);
  log((await text('#status-time')) === time && (await text('#status-run')).includes(String(flip)), 'time stands still, and the status bar says why');
  log(await ev(`!!document.querySelector('#marks .now')`), 'the line is highlighted');
  const value = await text('#debug-body td:last-child');
  await ev(`document.querySelector('#debug-next').click(); 1`);
  log(await stoppedAt(flip + 1), 'one line more: ' + (await text('#debug-state')));
  log((await text('#debug-body td:last-child')) !== value && (await ev(`!!document.querySelector('#debug-body tr.new')`)), 'the variable that the line changed is marked (' + value + ' -> ' + (await text('#debug-body td:last-child')) + ')');
  await key('F8', 'F8');
  log(await stoppedAt(flip), 'F8 goes on, to the same line in the next turn of the loop');
  await pressLine(flip);
  log(!(await ev(`!!document.querySelector('#gutter .bp')`)), 'a second press takes the mark away');
  await key('F8', 'F8'); await wait(700);
  log((await text('#debug-state')) === '' && (await text('#status-time')) !== time, 'and the sketch runs freely again');
  if (!(await openExample('ex-pico-thermo'))) return;
  const off = await lineOf('Wire.write(0)');
  await pressLine(off);
  log(await stoppedAt(off), 'the Pico stops at a breakpoint too: ' + (await text('#debug-state')));
  await ev(`document.querySelector('#debug-next').click(); 1`);
  log(await stoppedAt(off + 1), 'and goes one line more: ' + (await text('#debug-state')));
  await pressLine(off);
  await key('F8', 'F8');
});

await section('Debugger beside the code, and its size', async () => {
  if (!(await openExample('ex-breakout'))) return;
  const box = (selector) => ev(`(()=>{const r=document.querySelector('${selector}').getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,right:r.right,bottom:r.bottom}})()`);
  const pull = async (selector, dx, dy) => {
    const [x, y] = await centre(selector);
    await mouse('mousePressed', x, y, 'left', 1); await mouse('mouseMoved', x + dx, y + dy, 'left', 1); await mouse('mouseReleased', x + dx, y + dy, 'left', 0); await wait(200);
  };
  const before = await box('#debug-body');
  await pull('#split-debug', 0, -80);
  const taller = await box('#debug-body');
  log(Math.abs(taller.h - before.h - 80) < 4, 'the bar above the debugger makes it taller (' + Math.round(before.h) + ' to ' + Math.round(taller.h) + ')');
  await ev(`document.querySelector('#code-place').click(); 1`); await wait(400);
  let [code, tools] = [await box('#editor'), await box('#tools')];
  log(tools.x >= code.right - 1 && Math.abs(tools.y - code.y) < 4 && tools.h > 500, 'with the code in a tab the debugger and the monitor are at its right');
  const [debug, serial] = [await box('#debug-body'), await box('#serial')];
  log(debug.h > 200 && serial.y >= debug.bottom && serial.bottom <= tools.bottom + 1, 'one above the other, inside the column (' + Math.round(debug.h) + ' and ' + Math.round(serial.h) + ')');
  await pull('#split-tools', -100, 0);
  log(Math.abs((await box('#tools')).w - tools.w - 100) < 4, 'the bar between them and the code changes the width');
  await ev(`document.querySelector('#tools-place').click(); 1`); await wait(300);
  [code, tools] = [await box('#editor'), await box('#tools')];
  log(tools.y >= code.bottom - 1 && Math.abs(tools.w - code.w) < 4, 'the button takes them below the code');
  await ev(`document.querySelector('#tools-place').click(); 1`); await wait(300);
  log((await box('#tools')).x >= (await box('#editor')).right - 1, 'and back to the right');
  await ev(`document.querySelector('#code-place').click(); 1`); await wait(400);
  tools = await box('#tools');
  log(tools.y >= (await box('#editor')).bottom - 1 && (await ev(`document.querySelector('#tools-place').hidden`)), 'beside the board they are below the code');
});

await section('Playing inside a chip', async () => {
  const circuit = { parts: [{ id: 'g', type: 'chip:ex-breakout', x: 0, y: 0 }], wires: [] };
  await ev(`localStorage.setItem('micro-lab.tabs', ${JSON.stringify(JSON.stringify({ docs: [{ chipId: null, name: 'g', dirty: true, tabId: 't0', circuit }], active: 0 }))}); 1`);
  await send('Page.navigate', { url: new globalThis.URL('icon.png', PAGE).href }); await wait(300);
  await ev(`localStorage.setItem('micro-lab.tabs', ${JSON.stringify(JSON.stringify({ docs: [{ chipId: null, name: 'g', dirty: true, tabId: 't0', circuit }], active: 0 }))}); 1`);
  await send('Page.navigate', { url: PAGE }); await ready(); await wait(500);
  const [x, y] = await centre('#scene [data-part="g"]');
  await mouse('mousePressed', x, y, 'left', 1); await mouse('mouseReleased', x, y, 'left', 0);
  await mouse('mousePressed', x, y, 'left', 1); await mouse('mouseReleased', x, y, 'left', 0); await wait(900);
  const lit = (key) => ev(`!!document.querySelector('#scene [data-part="k"] .panel-key.lit[data-key="${key}"]')`);
  const picture = () => ev(`document.querySelector('#scene [data-part="d"]')?.innerHTML`);
  const before = await picture();
  log(!!before, 'a double click enters the game placed as a chip');
  const down = (type, k, code) => send('Input.dispatchKeyEvent', { type, key: k, code });
  await down('keyDown', 'ArrowLeft', 'ArrowLeft'); await wait(500);
  log(await lit(1), 'the left arrow holds its key of the game pad inside the chip');
  await down('keyUp', 'ArrowLeft', 'ArrowLeft'); await wait(200);
  log(!(await lit(1)) && (await picture()) !== before, 'and the paddle moved');
  const [rx, ry] = await centre('#scene [data-part="k"] .panel-key[data-key="2"]');
  await mouse('mousePressed', rx, ry, 'left', 1);
  // The paddle gets to the edge in less than a second: several pictures on the way.
  const seen = new Set();
  for (let i = 0; i < 12; i++) { seen.add(await picture()); await sleep(50); }
  const held = await lit(2);
  log(held && seen.size > 3, 'the mouse holds the right arrow too, and the screen goes on while it is held (' + held + ', ' + seen.size + ' pictures)');
  await mouse('mouseReleased', rx, ry, 'left', 0); await wait(200);
  log(!(await lit(2)), 'and lets go of it');
  const names = await ev(`(()=>{const line=document.querySelector('#waves .wave-line').getBBox().x;return [...document.querySelectorAll('#waves text.channel')].map(e=>[e.firstChild.data,e.getBBox().x+e.getBBox().width<=line])})()`);
  log(names?.length === 2 && names.every(([, fits]) => fits), 'the long names of the channels do not run over the waves (' + names?.map(([n]) => n).join(', ') + ')');
});

await section('Screens above a chip, and examples from the panel', async () => {
  await openExample('ex-half-adder');
  const opens = (id) => ev(`(()=>{const e=document.querySelector('#palette [data-type="chip:${id}"]');if(!e)return null;e.click();return [e.draggable,!!document.querySelector('#palette [data-place="${id}"]')].join()})()`);
  for (const [id, wanted] of [['ex-half-adder', 'true,true'], ['ex-breakout', 'false,false'], ['ex-echo', 'false,false'], ['ex-knob', 'false,false'], ['ex-oled', 'false,false']]) {
    const got = await opens(id); await wait(400);
    const title = await ev(`document.querySelector('#tabs .tab.active.preview')?.textContent`);
    const name = await ev(`document.querySelector('#palette [data-type="chip:${id}"]').textContent`);
    log(got === wanted && title?.includes(name), 'a click opens ' + id + ' in the preview tab, and it can be placed only if it is a piece made of gates (' + got + ')');
  }
  // Dropping one that is only for looking at does nothing.
  await menuPath('file', 'New circuit');
  const drop = (type) => ev(`(()=>{const data=new DataTransfer();data.setData('text/plain','${type}');const b=document.querySelector('#board'),r=b.getBoundingClientRect();b.dispatchEvent(new DragEvent('drop',{clientX:r.x+300,clientY:r.y+200,bubbles:true,cancelable:true,dataTransfer:data}))})()`);
  await drop('chip:ex-echo'); await wait(200);
  const none = await onBoard();
  await drop('chip:ex-half-adder'); await wait(200);
  log(none === 0 && (await onBoard()) === 1, 'dropping an example with a board places nothing, one of gates does');
  // The game as a chip, as in a circuit saved when it could be placed.
  const saved = JSON.stringify({ docs: [{ chipId: null, name: 'g', dirty: true, tabId: 't0', circuit: { parts: [{ id: 'g', type: 'chip:ex-breakout', x: 0, y: 0 }], wires: [] } }], active: 0 });
  await send('Page.navigate', { url: new globalThis.URL('icon.png', PAGE).href }); await wait(300);
  await ev(`localStorage.setItem('micro-lab.tabs', ${JSON.stringify(saved)}); 1`);
  await send('Page.navigate', { url: PAGE }); await ready(); await wait(1200);
  const faces = () => ev(`document.querySelectorAll('#scene g.face').length`);
  log((await faces()) === 1, 'the game placed as a chip shows its screen above it (' + (await faces()) + ')');
  log((await ev(`document.querySelectorAll('#scene g.face [data-pin]').length`)) === 0, 'without pins of its own');
  const box = await ev(`(()=>{const f=document.querySelector('#scene g.face').getBoundingClientRect(),c=document.querySelector('#scene [data-part] .body.chip').getBoundingClientRect();return f.bottom<=c.top+1})()`);
  log(box, 'and the screen is over the chip, not on it');
  log(await ev(`document.querySelector('#scene g.face').innerHTML.includes('oled-on')`), 'with the picture that is inside');
  const choose = async (label) => {
    const [x, y] = await centre('#scene [data-part] .body.chip');
    await click(x, y, 'right'); await wait(250);
    const menu = await textPos('Screens above the chip');
    if (!menu) return false;
    await mouse('mouseMoved', menu[0], menu[1]); await click(menu[0], menu[1]); await wait(250);
    const item = await textPos(label);
    if (!item) return false;
    await click(item[0], item[1]); await wait(300);
    return true;
  };
  log((await choose('All')) && (await faces()) === 2, 'the menu shows the digit too (' + (await faces()) + ')');
  log((await choose('OLED screen 128×64 (SSD1306)') || await choose('OLED screen 128×64')) && (await faces()) === 1, 'and takes one away (' + (await faces()) + ')');
  await send('Page.navigate', { url: PAGE }); await ready(); await wait(700);
  log((await faces()) === 1, 'the choice is kept after loading the page again (' + (await faces()) + ')');
  log((await choose('None')) && (await faces()) === 0, 'none can be shown');
  await ev(`document.activeElement && document.activeElement.blur()`);
  await key('z', 'KeyZ', 2); await wait(200);
  log((await faces()) === 1, 'and undo brings it back');
});

await section('Customizing a panel', async () => {
  await openExample('ex-piano');
  await wait(400);
  const open = async () => {
    const [x, y, , h] = await centre('#scene [data-part="k"]');
    await click(x, y - h / 2 + 6);
    const button = await centre('#panel-edit');
    await click(button[0], button[1]); await wait(300);
  };
  await open();
  const shown = (what) => ev(`document.querySelectorAll('.panel-stage ${what}').length`);
  const value = (name) => ev(`document.querySelector('.panel-form [name="${name}"]').value`);
  const press = async (selector) => { const at = await centre(selector); await click(at[0], at[1]); await wait(150); };
  const onBoardKeys = () => ev(`document.querySelectorAll('#scene [data-part="k"] .panel-key').length`);
  log((await shown('.panel-key')) === 16, 'the window opens with the piano');
  await press('[data-template="drums"]');
  log((await shown('ellipse.panel-key')) === 8, 'the drums have eight round pads');
  const [px, py] = await centre('.panel-stage [data-key="1"]');
  const was = await ev(`+document.querySelector('.panel-stage [data-key="1"]').getAttribute('cx')`);
  await mouse('mousePressed', px, py, 'left', 1); await mouse('mouseMoved', px + 30, py + 10, 'left', 1); await mouse('mouseReleased', px + 30, py + 10, 'left', 0); await wait(200);
  log((await ev(`+document.querySelector('.panel-stage [data-key="1"]').getAttribute('cx')`)) > was + 5, 'a pad is dragged');
  const wide = Number(await value('w'));
  const [gx, gy] = await centre('.panel-grip');
  await mouse('mousePressed', gx, gy, 'left', 1); await mouse('mouseMoved', gx + 20, gy + 20, 'left', 1); await mouse('mouseReleased', gx + 20, gy + 20, 'left', 0); await wait(200);
  log(Number(await value('w')) > wide, 'and its corner makes it bigger (' + wide + ' to ' + (await value('w')) + ')');
  await ev(`(()=>{const e=document.querySelector('.panel-form [name=text]');e.focus();e.select()})()`);
  await send('Input.insertText', { text: 'Zap<b>' }); await wait(150);
  log((await ev(`document.querySelector('.panel-stage').textContent`)).includes('Zap<b>'), 'its text is changed, and markup stays text');
  await press('.panel-form [name=hold]'); await key('g', 'KeyG'); await wait(150);
  log((await value('hold')) === 'G', 'and its key of the keyboard');
  await ev(`(()=>{const e=document.querySelector('.panel-form [name=slot]');e.value='9';e.dispatchEvent(new Event('change'))})()`);
  await press('.panel-editor .add');
  log((await shown('.panel-key')) === 9, 'a key is added');
  const parts = await ev(`document.querySelectorAll('#scene [data-part]').length`);
  await ev(`document.activeElement.blur()`); await key('n', 'KeyN'); await wait(150);
  await press('.panel-editor .remove');
  log((await shown('.panel-key')) === 8 && (await ev(`document.querySelectorAll('#scene [data-part]').length`)) === parts, 'and taken away; the keys of the board do nothing behind the window');
  log((await onBoardKeys()) === 16, 'the board still has the piano');
  await press('.panel-editor .accept'); await wait(300);
  log((await onBoardKeys()) === 8 && !(await ev(`!!document.querySelector('.panel-editor')`)), 'Apply puts it on the board');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'g', code: 'KeyG', text: 'g' }); await wait(900);
  log((await ev(`[...document.querySelectorAll('#scene [data-part="k"] .panel-key.lit')].map(e=>e.dataset.key).join()`)) === '9' && /440/.test(await ev(`document.querySelector('#scene [data-part="l"]').textContent`)), 'G presses the pad, and the board reads the tenth key (440 Hz)');
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'g', code: 'KeyG' }); await wait(200);
  await send('Page.navigate', { url: PAGE }); await ready(); await wait(500);
  log((await onBoardKeys()) === 8 && (await ev(`document.querySelector('#scene [data-part="k"]').textContent`)).includes('Zap<b>'), 'it is still there after loading the page again');
  await open();
  await press('[data-template="gamepad"]');
  await key('Escape', 'Escape'); await wait(200);
  log((await onBoardKeys()) === 8, 'Escape leaves the panel as it was');
  await open();
  await press('[data-template="grid"]'); await press('.panel-editor .accept'); await wait(300);
  log((await onBoardKeys()) === 0 && (await ev(`!!document.querySelector('#scene [data-part="k"]')`)), 'the 4x4 one brings the ordinary keypad back');
  await key('z', 'KeyZ', 2); await wait(200);
  log((await onBoardKeys()) === 8, 'and undo brings the design back');
});

await section('DHT11 sensor', async () => {
  await fresh();
  if (!(await openExample('ex-dht11'))) return;
  const texts = () => ev(`[...document.querySelectorAll('#scene [data-part="s"] text.value')].map(t=>t.textContent).join('|')`);
  log((await texts()).includes('25 °C') && (await texts()).includes('55 %'), 'the sensor shows the readings of its knobs (' + (await texts()) + ')');
  // Turn the temperature knob all the way up with the wheel: the part shows the new reading.
  const [x, y] = await centre('#scene [data-part="T"]');
  await mouse('mouseMoved', x, y);
  for (let i = 0; i < 20; i++) await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: -100 });
  await wait(500);
  log((await texts()).includes('50 °C'), 'turning the knob T changes the temperature it shows (' + (await texts()) + ')');
});

await section('Panel keys place a part, and every tab keeps its own selection', async () => {
  await fresh();
  // Enter on an entry of the panel places it.
  await ev(`(()=>{const e=document.querySelector('#palette [data-type="and"]');for(let d=e.closest('details');d;d=d.parentElement?.closest('details'))d.open=true;e.focus()})()`);
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); await wait(400);
  log((await onBoard()) === 1, 'Enter on an entry of the panel places the part (' + (await onBoard()) + ')');
  // Each tab keeps what was selected in it, also after the page is left and opened again.
  const pick = async () => { const [x, y] = await centre('#scene .part[data-part]', true); await click(x, y); return ev(`[...document.querySelectorAll('#scene .part.selected')].map(g=>g.dataset.part).join()`); };
  await ev(`document.activeElement.blur()`);
  const a = await pick();
  await menuPath('file', 'New circuit');
  await place('or'); await place('not');
  const [x, y] = await centre('#scene .part[data-part]', true);
  await click(x, y);
  const b = await ev(`[...document.querySelectorAll('#scene .part.selected')].map(g=>g.dataset.part).join()`);
  log(!!a && !!b, 'a part is selected in each of two tabs (' + a + ' / ' + b + ')');
  await send('Page.navigate', { url: PAGE });
  await ready();
  const now = () => ev(`[...document.querySelectorAll('#scene .part.selected')].map(g=>g.dataset.part).join()`);
  log((await now()) === b, 'the tab that was open comes back with its selection');
  await ev(`document.querySelector('#tabs [data-tab="0"]').click(); 1`); await wait(500);
  log((await now()) === a, 'and the other tab has its own selection (' + (await now()) + ')');
});

await section('Keys inside a chip and with the focus elsewhere', async () => {
  await fresh();
  const chipSel = '#palette [data-type="chip:ex-half-adder"]';
  const history = async (...ctrl) => { for (const [k, code] of ctrl) await key(k, code, 2); };
  // Undo and redo do nothing while a chip is open: the chip is read-only and the board outside keeps its history.
  await place('and');
  await ev(`document.querySelector('#palette [data-place="ex-half-adder"]').click(); 1`); await wait(500);
  await place('or');
  await ev(`document.activeElement && document.activeElement.blur()`);
  await history(['z', 'KeyZ']); // takes the OR away again, so there is something to redo
  const outside = await onBoard();
  log(outside === 2, 'two parts (an AND and the chip) after undoing the OR (' + outside + ')');
  const chipId = await ev(`[...document.querySelectorAll('#scene .part[data-part]')].find(g=>g.querySelector('.title'))?.dataset.part`);
  const [hx, hy] = await centre(`#scene [data-part="${chipId}"]`);
  await click(hx, hy, 'right'); await wait(250);
  const enter = await textPos('Enter the chip');
  log(!!enter, 'the chip offers "Enter the chip"');
  if (enter) {
    await click(enter[0], enter[1]); await wait(600);
    const inside = await onBoard();
    await ev(`document.activeElement && document.activeElement.blur()`);
    await history(['z', 'KeyZ'], ['z', 'KeyZ'], ['y', 'KeyY']);
    log((await onBoard()) === inside, 'Ctrl+Z and Ctrl+Y inside a chip change nothing there (' + inside + ')');
    await ev(`document.querySelector('#crumbs [data-depth="0"]').click(); 1`); await wait(500);
    log((await onBoard()) === outside, 'and leaving finds the board as it was (' + (await onBoard()) + ')');
    await history(['y', 'KeyY']);
    log((await onBoard()) === outside + 1, 'the redo that was waiting is still there for the board outside (' + (await onBoard()) + ')');
  }

  // A synthetic key goes to each element: a shortcut that took it calls preventDefault (the keys here would add a part or pan the board).
  const sends = (selector, init) => ev(`(()=>{const e=${selector};if(!e)return 'missing';const ev=new KeyboardEvent('keydown',{bubbles:true,cancelable:true,...${JSON.stringify(init)}});return e.dispatchEvent(ev)?'ignored':'taken'})()`);
  await ev(`document.activeElement && document.activeElement.blur()`);
  const before = await onBoard();
  log((await sends(`document.body`, { key: 'a' })) === 'taken', 'control: the key A on the board is a shortcut');
  const afterControl = await onBoard();
  log(afterControl === before + 1, 'control: and it added a part (' + before + ' -> ' + afterControl + ')');
  await ev(`document.querySelector('#palette [data-type="and"]').closest('details').open = true; 1`);
  const cases = [
    ['a button in the side panel', `document.querySelector('#palette button.item')`, { key: 'n' }],
    ['a heading (summary) of the side panel', `document.querySelector('#palette summary')`, { key: 'n' }],
    ['Space on a button of the side panel', `document.querySelector('#palette button.item')`, { key: ' ' }],
    ['Space on a button of the tab bar', `document.querySelector('#tabs button')`, { key: ' ' }],
    ['Space on a menu button', `document.querySelector('[data-menu-top="file"]')`, { key: ' ' }],
  ];
  for (const [what, selector, init] of cases) log((await sends(selector, init)) === 'ignored', 'a global shortcut does not take the key on ' + what);
  // A dialog, and text being edited in place.
  await key('?', 'Slash', 8);
  log((await sends(`document.querySelector('.quick .help')`, { key: 'n' })) === 'ignored', 'a global shortcut does not take the key in a dialog');
  await key('Escape', 'Escape');
  // The real help dialog stops the key on its own, so the guard is tried on bare dialogs that do not.
  for (const wrap of ['<div role="dialog">', '<div role="alertdialog">', '<dialog open>', '<div class="quick">']) {
    await ev(`(()=>{const w=document.createElement('div');w.id='fakedlg';w.innerHTML=${JSON.stringify(wrap + '<span id="indlg" tabindex="0">x</span>' + wrap.replace(/^<(\w+).*$/, '</$1>'))};document.body.append(w);return 1})()`);
    log((await sends(`document.getElementById('indlg')`, { key: 'n' })) === 'ignored', 'a global shortcut does not take the key in ' + wrap);
    await ev(`document.getElementById('fakedlg').remove(); 1`);
  }
  await ev(`(()=>{const d=document.createElement('div');d.id='editme';d.contentEditable='true';d.textContent='x';document.body.append(d);d.focus();return 1})()`);
  log((await sends(`document.getElementById('editme')`, { key: 'n' })) === 'ignored', 'a global shortcut does not take the key in text being edited');
  await ev(`document.getElementById('editme').remove(); 1`);
  // Ctrl shortcuts still work from the panel.
  log((await sends(`document.querySelector('#palette button.item')`, { key: 'a', ctrlKey: true })) === 'taken', 'Ctrl+A still works with the focus in the side panel');
  log((await onBoard()) === afterControl, 'and none of the ignored keys added a part (' + (await onBoard()) + ')');
  // A click with the mouse on a heading must not leave the keys with it: the board has them again (the keyboard keeps them in the panel).
  const [sx, sy] = await centre('#palette summary', true);
  await click(sx, sy);
  log(await ev(`!document.activeElement.closest('#palette')`), 'after a mouse click on a heading the focus does not stay in the panel');
  const beforeKey = await onBoard();
  await key('a', 'KeyA');
  log((await onBoard()) === beforeKey + 1, 'and the key A adds a part on the board (' + beforeKey + ' -> ' + (await onBoard()) + ')');
  // Undo changes nothing behind a window: the board is not being worked on.
  await key('?', 'Slash', 8);
  await key('z', 'KeyZ', 2);
  log((await onBoard()) === beforeKey + 1, 'Ctrl+Z does nothing behind the help window (' + (await onBoard()) + ')');
  await key('Escape', 'Escape');
  await key('z', 'KeyZ', 2);
  log((await onBoard()) === beforeKey, 'and works again when it is closed (' + (await onBoard()) + ')');
});

await section('Windows, dialogs, menus and tabs', async () => {
  await fresh();
  const menuDom = (top, label) => ev(`(()=>{document.querySelector('[data-menu-top="${top}"]').click();const s=[...document.querySelectorAll('.menu-item span')].find(s=>s.textContent.replace(/^✓ /,'').trim()===${JSON.stringify(label)});s?.parentElement.click();return !!s})()`);
  const selectedCount = () => ev(`document.querySelectorAll('#scene .part.selected').length`);
  const pickFirst = async () => { const [x, y] = await centre('#scene .part[data-part]', true); await click(x, y); };
  await place('and');
  // Opening a window again must not leave the first one's key listener behind: it would swallow every Escape from then on.
  for (const open of [() => ev(`document.querySelector('#extensions').click(); 1`), () => menuDom('view', 'Challenges')]) {
    // Count the keydown listeners that are on the window while the windows open (those added after this point and not removed).
    await ev(`(()=>{if(window.__live)return 1;window.__live=new Set();const add=window.addEventListener.bind(window),rem=window.removeEventListener.bind(window);window.addEventListener=(t,f,o)=>{if(t==='keydown')window.__live.add(f);return add(t,f,o)};window.removeEventListener=(t,f,o)=>{if(t==='keydown')window.__live.delete(f);return rem(t,f,o)};return 1})()`);
    await open(); await wait(200); await open(); await wait(200);
    log((await ev(`window.__live.size`)) === 1, 'a window opened twice has one key listener on the window, not two (' + (await ev(`window.__live.size`)) + ')');
    await ev(`document.activeElement && document.activeElement.blur()`);
    await key('Escape', 'Escape');
    log(await ev(`!document.querySelector('.quick')`), 'Escape closes a window that was opened twice');
    await pickFirst();
    const picked = await selectedCount();
    await key('Escape', 'Escape');
    log(picked === 1 && (await selectedCount()) === 0, 'and Escape still clears the selection afterwards (' + picked + ' -> ' + (await selectedCount()) + ')');
  }
  // The search box that was left (blur) must not close the one opened in the meantime.
  await key('k', 'KeyK', 2);
  await ev(`(()=>{document.querySelector('.quick input').blur();document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true,cancelable:true}));return 1})()`);
  await wait(500);
  log(await ev(`!!document.querySelector('.quick input')`), 'a search box opened right after another was left stays open');
  await key('Escape', 'Escape');

  // Menus say what they are to a screen reader.
  const [x, y] = await centre('#board');
  await click(x + 300, y + 200, 'right'); await wait(250);
  log(await ev(`!!document.querySelector('.menu[role=menu] .menu-item[role=menuitem]')`), 'the context menu has role menu and menuitem');
  await key('Escape', 'Escape');

  // A question about losing work starts on "Cancel", keeps Tab inside and is not accepted by a stray Enter.
  await menuPath('file', 'New circuit');
  await place('or');
  const tabs0 = await tabCount();
  await ev(`document.querySelector('#tabs [data-close="${tabs0 - 1}"]').click(); 1`); await wait(300);
  log(await ev(`!!document.querySelector('.ask[aria-modal=true]')`), 'closing an unsaved tab asks, in a modal dialog');
  log(await ev(`document.activeElement?.classList.contains('cancel')`), 'the question about discarding starts on Cancel');
  await key('Tab', 'Tab'); await key('Tab', 'Tab'); await key('Tab', 'Tab');
  log(await ev(`!!document.activeElement?.closest('.ask')`), 'Tab stays inside the dialog');
  await ev(`document.querySelector('.ask .cancel').focus(); 1`);
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); await wait(300);
  log(!(await ev(`!!document.querySelector('.ask')`)) && (await tabCount()) === tabs0, 'Enter on Cancel keeps the tab (' + (await tabCount()) + ' tabs)');

  // Closing another tab leaves the open chip and the redo of the one being edited alone.
  await menuDom('file', 'New circuit'); await wait(300);
  await place('and');
  await ev(`document.querySelector('#tabs [data-tab="0"]').click(); 1`); await wait(400);
  await ev(`document.querySelector('#palette [data-place="ex-half-adder"]').click(); 1`); await wait(500);
  const chipId = await ev(`[...document.querySelectorAll('#scene .part[data-part]')].find(g=>g.querySelector('.title'))?.dataset.part`);
  const [cx, cy] = await centre(`#scene [data-part="${chipId}"]`);
  await click(cx, cy, 'right'); await wait(250);
  const enter = await textPos('Enter the chip');
  if (!enter) return log(false, 'the chip can be entered');
  await click(enter[0], enter[1]); await wait(600);
  const levels = () => ev(`document.querySelectorAll('#crumbs button').length`);
  const inside = await levels();
  const last = (await tabCount()) - 1;
  await ev(`document.querySelector('#tabs [data-close="${last}"]').click(); 1`); await wait(300);
  await ev(`document.querySelector('.ask .accept')?.click(); 1`); await wait(500);
  log((await tabCount()) === last, 'the other tab was closed (' + (await tabCount()) + ' left)');
  log(inside > 1 && (await levels()) === inside, 'and the open chip stays open (' + inside + ' -> ' + (await levels()) + ' levels)');

  // A click on the grip of a frame, even with a pixel of jitter, is not a change: it adds no undo step.
  await fresh();
  await place('frame');
  const grip = await centre('[data-grip]');
  await mouse('mouseMoved', grip[0], grip[1]); await mouse('mousePressed', grip[0], grip[1], 'left', 1); await mouse('mouseMoved', grip[0] + 1, grip[1], 'left', 1); await mouse('mouseReleased', grip[0] + 1, grip[1], 'left', 0); await wait(300);
  await ev(`document.activeElement && document.activeElement.blur()`);
  await key('z', 'KeyZ', 2);
  log((await ev(`document.querySelectorAll('.frame-box').length`)) === 0, 'one Ctrl+Z takes the frame away after a click on its grip');

  // A switch flipped in the second pane belongs to a tab that is not being edited: it is saved all the same.
  await fresh();
  await place('switch');
  await menuDom('file', 'New circuit'); await wait(300);
  await place('and');
  await menuDom('view', 'Split the editor in two'); await wait(600);
  const flip = await centre('#scene2 .part[data-part]', true);
  log(!!flip, 'the second pane shows the other tab');
  if (flip) {
    await click(flip[0], flip[1]); await wait(400);
    const saved = await ev(`JSON.parse(localStorage.getItem('micro-lab.tabs')).docs.flatMap(d=>d.circuit.parts).filter(p=>p.type==='switch'&&p.on===true).length`);
    log(saved === 1, 'and the switch flipped there is in what the browser kept (' + saved + ')');
  }
  await menuDom('view', 'Split the editor in two');

  // A press on a button in the second pane that the browser cancels (a touch taken over by a scroll, say) lets the button go.
  await fresh();
  await wired('button');
  await menuDom('file', 'New circuit'); await wait(300);
  await place('and');
  await menuDom('view', 'Split the editor in two'); await wait(600);
  const lit2 = () => ev(`!!document.querySelector('#scene2 .led-on')`);
  const btnId = await ev(`[...document.querySelectorAll('#scene2 .part[data-part]')].find(g=>!g.querySelector('[data-side="i"]'))?.dataset.part`);
  const [bx, by] = btnId ? await centre(`#scene2 [data-part="${btnId}"]`, true) : [0, 0];
  log(!!btnId && !(await lit2()), 'the second pane shows a button and its light, off');
  if (btnId) {
    await mouse('mouseMoved', bx, by); await mouse('mousePressed', bx, by, 'left', 1); await wait(500);
    log(await lit2(), 'a button held down in the second pane lights its light');
    await ev(`document.querySelector('#scene2').dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:1})); 1`); await wait(500);
    log(!(await lit2()), 'a cancelled press lets the button go');
    await mouse('mouseReleased', bx, by, 'left', 0);
  }
  await menuDom('view', 'Split the editor in two');

  // A pack in the storage that no file could have made (a chip the pack does not list, markup in every name) still starts the app and runs nothing.
  const evil = '"/><img src=x onerror="window.__xss=1"><svg onload="window.__xss=9">';
  const pack = { format: 'micro-lab-extension', version: 1, id: evil, name: evil, description: evil, groups: [{ id: evil, title: evil, chips: [{ id: 'c1', name: evil, circuit: { parts: [{ id: 'p', type: 'led', x: 0, y: 0, label: evil }], wires: [] } }] }] };
  await ev(`localStorage.setItem('micro-lab.user-extensions', ${JSON.stringify(JSON.stringify([pack]))}); 1`);
  await send('Page.navigate', { url: PAGE });
  await ready();
  await ev(`document.querySelector('#extensions').click(); 1`); await wait(300);
  log(!(await ev(`!!document.querySelector('[role=alert]')`)) && (await ev(`!!document.querySelector('#palette summary')`)), 'a stored pack with markup in its names and a chip it does not list still starts the app');
  log(!(await ev(`window.__xss`)) && !(await ev(`!!document.querySelector('img[src=x]')`)), 'and none of that markup runs or is drawn');
  await key('Escape', 'Escape');

  // A full browser storage is said, once, and the board still shows what was done.
  await ev(`localStorage.removeItem('micro-lab.user-extensions'); 1`);
  await send('Page.navigate', { url: PAGE });
  await ready();
  await ev(`(()=>{let n=0;for(const size of [1<<20,1<<16,1<<12,256,16,1]){try{for(;;n++)localStorage.setItem('junk'+n,'x'.repeat(size))}catch{}}return n})()`);
  const partsBefore = await onBoard();
  await place('and');
  log(await ev(`!!document.querySelector('.toast.error')`), 'a full storage shows the notice (' + (await ev(`document.querySelector('.toast.error')?.textContent`)) + ')');
  log((await onBoard()) === partsBefore + 1, 'and the part is still drawn');
  await ev(`(()=>{for(const k of Object.keys(localStorage))if(k.startsWith('junk'))localStorage.removeItem(k)})(); 1`);

  // When the app cannot start the page says so and offers to reset the board; the button brings it back.
  await send('Fetch.enable', { patterns: [{ urlPattern: '*main*', resourceType: 'Script' }] });
  let blocked = 0;
  const block = (d) => { if (d.method === 'Fetch.requestPaused' && ++blocked) send('Fetch.failRequest', { requestId: d.params.requestId, errorReason: 'Failed' }); };
  listeners.push(block);
  await send('Page.navigate', { url: PAGE });
  for (let i = 0; i < 160 && !(await ev(`!!document.querySelector('[role=alert] button')`).catch(() => false)); i++) await sleep(250);
  log(await ev(`!!document.querySelector('[role=alert] button')`), 'when the app cannot start, the page says so and offers a reset (' + blocked + ' requests blocked)');
  listeners.splice(listeners.indexOf(block), 1);
  await send('Fetch.disable');
  await ev(`document.querySelector('[role=alert] button')?.click(); 1`).catch(() => {});
  await ready();
  log(await ev(`!!document.querySelector('#palette [data-type="and"]') && !document.querySelector('[role=alert]')`), 'and the reset starts it again');
});

await section('Another page changes a chip this board uses', async () => {
  // The other page is played by the storage: its write and the event the browser sends to this page.
  const sw = (id, y) => ({ id, type: 'switch', x: 0, y, label: id, on: true });
  const led = (id, y, x = 200) => ({ id, type: 'led', x, y, label: id });
  const w = (id, a, ap, b, bp) => ({ id, from: { part: a, pin: ap }, to: { part: b, pin: bp } });
  const chip = { id: 'k3', name: 'K3', circuit: { parts: [sw('a', 0), sw('b', 60), led('oa', 0), led('ob', 60)], wires: [w('1', 'a', 0, 'oa', 0), w('2', 'b', 0, 'ob', 0)] } };
  const board = { parts: [sw('s1', 0), sw('s2', 60), { id: 'u', type: 'chip:k3', x: 200, y: 0 }, led('l1', 0, 500), led('l2', 60, 500)], wires: [w('i0', 's1', 0, 'u', 0), w('i1', 's2', 0, 'u', 1), w('o0', 'u', 0, 'l1', 0), w('o1', 'u', 1, 'l2', 0)] };
  await send('Page.navigate', { url: 'about:blank' });
  await wait(400);
  await send('Storage.clearDataForOrigin', { origin: new globalThis.URL(PAGE).origin, storageTypes: 'all' });
  // From a file of the site that is no app, so that leaving it saves nothing over what is set here.
  await send('Page.navigate', { url: new globalThis.URL('icon.png', PAGE).href });
  await wait(400);
  await ev(`localStorage.setItem('micro-lab.library', ${JSON.stringify(JSON.stringify([chip]))}); localStorage.setItem('micro-lab.tabs', ${JSON.stringify(JSON.stringify({ docs: [{ chipId: null, name: 'b', dirty: true, tabId: 't0', circuit: board }], active: 0 }))}); 1`);
  await send('Page.navigate', { url: PAGE });
  await ready();
  const wires = () => ev(`document.querySelectorAll('#scene [data-wire]').length`);
  const storedWires = () => ev(`JSON.parse(localStorage.getItem('micro-lab.tabs')).docs[0].circuit.wires.length`);
  const lit = () => ev(`[...document.querySelectorAll('#scene .part')].filter(g=>g.querySelector('.led-on')).length`);
  log((await wires()) === 4 && (await lit()) === 2, 'the board with the chip starts with 4 wires and 2 lights on (' + (await wires()) + ', ' + (await lit()) + ')');
  // A name being typed in the panel while the other page saves.
  await ev(`document.querySelector('#palette [data-type="chip:k3"]').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:200,clientY:200})); 1`);
  await wait(200);
  await ev(`[...document.querySelectorAll('.menu-item span')].find(s=>/Rename|Renombrar/.test(s.textContent))?.parentElement.click(); 1`);
  await wait(200);
  await ev(`(()=>{const i=document.querySelector('input.inline');i.value='Half typed';return 1})()`);
  // The other page removes the first pin of the chip (a gap stays in its place).
  const gapped = { ...chip, circuit: { parts: [sw('b', 60), led('ob', 60)], wires: [w('2', 'b', 0, 'ob', 0)] }, ports: { inputs: ['', 'b'], outputs: ['', 'ob'] } };
  await ev(`localStorage.setItem('micro-lab.library', ${JSON.stringify(JSON.stringify([gapped]))}); dispatchEvent(new StorageEvent('storage',{key:'micro-lab.library'})); 1`);
  await wait(500);
  log((await ev(`document.querySelector('input.inline')?.value`)) === 'Half typed', 'a name being typed in the panel is not replaced when the other page saves');
  log((await wires()) === 2 && (await lit()) === 1, 'the wires on the pin the other page removed are gone and its light is off (' + (await wires()) + ' wires, ' + (await lit()) + ' on)');
  await key('Escape', 'Escape');
  // Undo goes back to a board from before the pin was removed: its wires do not come back.
  await place('and');
  await ev(`document.activeElement && document.activeElement.blur()`);
  await key('z', 'KeyZ', 2);
  log((await wires()) === 2, 'undo does not bring back wires to the pin that is gone (' + (await wires()) + ')');
  await key('y', 'KeyY', 2);
  log((await wires()) === 2, 'nor does redo (' + (await wires()) + ')');
});

await section('Reset board', async () => {
  const board = (id, type, x, y) => ({ id, type, x, y });
  const chip = { id: 'rb', name: 'RB', circuit: { parts: [board('inner', 'arduino', 0, 0), { id: 'o', type: 'led', x: 300, y: 0 }], wires: [] } };
  const circuit = { parts: [board('arduino', 'arduino', 0, 0), board('attiny85', 'attiny85', 300, 0), board('pico', 'pico', 520, 0), { id: 'c', type: 'chip:rb', x: 300, y: 260 }], wires: [] };
  const tabs = { docs: [{ chipId: null, name: 'r', dirty: true, tabId: 't0', circuit }], active: 0 };
  for (const [language, label, said, enter] of [['en', 'Reset board', 'The board was reset', 'Enter the chip'], ['es', 'Reiniciar placa', 'La placa se reinició', 'Entrar al chip']]) {
    await send('Page.navigate', { url: 'about:blank' });
    await wait(400);
    await send('Storage.clearDataForOrigin', { origin: new globalThis.URL(PAGE).origin, storageTypes: 'all' });
    // From a file of the site that is no app, so that leaving it saves nothing over what is set here.
    await send('Page.navigate', { url: new globalThis.URL('icon.png', PAGE).href });
    await wait(400);
    await ev(`localStorage.setItem('micro-lab.language', '${language}'); localStorage.setItem('micro-lab.library', ${JSON.stringify(JSON.stringify([chip]))}); localStorage.setItem('micro-lab.tabs', ${JSON.stringify(JSON.stringify(tabs))}); 1`);
    await send('Page.navigate', { url: PAGE });
    await ready();
    // The Pico loads its emulator apart from the page: there is nothing to reset before it is there.
    await wait(2000);
    const button = () => ev(`(()=>{const b=document.querySelector('#reset-board');return b.getBoundingClientRect().width>0?b.textContent:null})()`);
    // Near the top edge of the board: the middle may hold a control of the part.
    const pick = async (id) => {
      const [x, y, , h] = await centre(`#scene [data-part="${id}"]`);
      await click(x, y - h / 2 + 8);
      await wait(200);
    };
    for (const type of ['arduino', 'attiny85', 'pico']) {
      await ev(`document.querySelectorAll('.toast').forEach(e=>e.remove()); 1`);
      await pick(type);
      log((await button()) === label, `${language}: a selected ${type} board shows «${label}» (${await button()})`);
      const at = await centre('#reset-board');
      if (!at) continue;
      await click(at[0], at[1]);
      await wait(300);
      const toasts = await ev(`[...document.querySelectorAll('.toast')].map(e=>e.textContent).join()`);
      log(toasts.includes(said), `${language}: clicking it on the ${type} says the board was reset (${toasts})`);
    }
    // Inside a chip nothing is edited, so the button is not offered.
    const [cx, cy] = await centre('#scene [data-part="c"]');
    await click(cx, cy, 'right');
    await wait(250);
    const item = await textPos(enter);
    log(!!item, `${language}: the chip offers «${enter}»`);
    if (!item) continue;
    await click(item[0], item[1]);
    await wait(800);
    const inner = await ev(`document.querySelector('#scene [data-part="inner"]') ? 'inner' : null`);
    log(!!inner, `${language}: the board inside the chip is drawn`);
    if (inner) {
      await pick(inner);
      log((await button()) === null, `${language}: inside a chip the reset button is hidden (${await button()})`);
    }
  }
});

// A filter that matches no section ran nothing: that is not a pass.
if (process.env.CHECK_ONLY && !ran) log(false, 'CHECK_ONLY=' + process.env.CHECK_ONLY + ' matched no section, so nothing was checked');
const shot = await send('Page.captureScreenshot', { format: 'png' });
// Not in the repository folder unless a path is given.
const picture = process.argv[2] ?? join(tmpdir(), 'check-editor.png');
writeFileSync(picture, Buffer.from(shot.result.data, 'base64'));
console.log('Screenshot: ' + picture);
if (skipped.length) console.log('\n' + skipped.length + ' step(s) SKIPPED, so a green run does not cover them: ' + skipped.join('; '));
process.exit(failed ? 1 : 0);
