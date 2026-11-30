// Genie page check in headless Chrome: the CSS path, the pinch while scrolling, the snap back, and the
// HTML-in-Canvas path when this Chrome has it (CANVAS=1 adds --enable-blink-features=CanvasDrawElement; CSS=1 forces the CSS path).
// Run (with the site served on :4321):  node test/genie.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const URL = (process.env.SITE || 'http://127.0.0.1:4321/') + 'genie/' + (process.env.CSS ? '?css' : '');
const PORT = 9334;
const chrome = spawn('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', [
  '--headless=new', `--remote-debugging-port=${PORT}`, '--hide-scrollbars', '--no-first-run',
  ...(process.env.CANVAS ? ['--enable-blink-features=CanvasDrawElement'] : []),
  `--user-data-dir=${mkdtempSync(join(tmpdir(), 'chrome-'))}`, 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl;
for (let i = 0; i < 50 && !wsUrl; i++) {
  await sleep(200);
  try { wsUrl = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === 'page')?.webSocketDebuggerUrl; } catch {}
}
const ws = new WebSocket(wsUrl);
await new Promise((r) => (ws.onopen = r));
let id = 0;
const pending = new Map();
const errors = [];
ws.onmessage = (m) => {
  const d = JSON.parse(m.data);
  if (d.id) { pending.get(d.id)?.(d); pending.delete(d.id); }
  if (d.method === 'Runtime.exceptionThrown') errors.push(d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
};
const send = (method, params = {}) => new Promise((resolve, reject) => {
  pending.set(++id, (d) => (d.error ? reject(new Error(`${method}: ${d.error.message}`)) : resolve(d.result)));
  ws.send(JSON.stringify({ id, method, params }));
});
const js = async (expr) => (await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true })).result.value;

async function load(width, height, reduce = false) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: reduce ? 'reduce' : 'no-preference' }] });
  await send('Page.navigate', { url: URL });
  for (let i = 0; i < 50; i++) { await sleep(100); if ((await js('document.readyState')) === 'complete') break; }
  await sleep(800);
}
// Scroll in small steps, like a wheel, and report the most pinched card's clip-path while moving.
const flick = () => js(`new Promise((done) => {
  let n = 0, seen = '';
  const t = setInterval(() => {
    scrollBy(0, 60);
    seen ||= [...document.querySelectorAll('.card')].map((c) => c.style.clipPath).find((c) => c) || '';
    if (++n === 15) { clearInterval(t); done(seen); }
  }, 16);
})`);

await send('Page.enable');
await send('Runtime.enable');
try {
  await load(1440, 900);
  const canvasMode = await js('!document.querySelector(".gl").hidden');
  console.log(`genie: ${canvasMode ? 'HTML-in-Canvas' : 'CSS'} path`);
  assert.equal(await js('document.querySelectorAll(".card").length'), 7, 'seven cards');
  assert.equal(await js('document.querySelector(".bar .back").getAttribute("href")'), '../', 'back button goes to the main page');
  assert.ok(await js('document.body.scrollHeight > innerHeight * 3'), 'the page is tall enough to scroll');
  assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways scroll');

  if (!canvasMode) {
    assert.match(await js('document.querySelector(".mode").textContent'), /CSS 3D/, 'says which mode it is in');
    assert.match(await flick(), /^polygon\(/, 'cards pinch while scrolling');
    assert.match(await js('document.querySelector(".card").style.transform'), /^matrix3d\(/, 'cards sit on the tilted plane');
    await sleep(1500);
    assert.equal(await js('[...document.querySelectorAll(".card")].every((c) => !c.style.clipPath)'), true, 'cards snap back when scrolling stops');
  } else {
    await flick();
    await sleep(1500);
    assert.ok(await js('(() => { const c = document.querySelector(".gl"); return c.getElementTransform(c.querySelector(".card")).m34 !== 0; })()'), 'links follow the tilted cards');
  }

  // Phone width and reduced motion: still no sideways scroll, nothing pinches.
  await load(390, 844, true);
  assert.equal(await js('document.documentElement.scrollWidth <= innerWidth'), true, 'no sideways scroll at 390');
  if (!(await js('!document.querySelector(".gl").hidden'))) {
    assert.equal(await flick(), '', 'reduced motion: no pinch');
  }

  assert.deepEqual(errors, [], 'no script errors');
  console.log('genie: all checks passed');
} finally {
  ws.close();
  chrome.kill();
}
