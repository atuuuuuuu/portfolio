// Genie scroll: the page tilts back into 3D as you scroll and the cards pinch toward the edge of the
// screen like the macOS Genie effect, then spring back when scrolling stops.
//
// Two renderers share the same maths:
// - "canvas": Chrome's HTML-in-Canvas API (https://github.com/WICG/html-in-canvas). The cards live inside
//   <canvas content="drawable">, each card is uploaded as a WebGL texture with texElementSubImage2D and
//   drawn as a bent mesh. updateElementGeometry keeps links clickable where the card is drawn.
// - "css": everywhere else. The same cards get a matrix3d transform and a curved clip-path.

const canvas = document.querySelector('.gl');
const deck = document.querySelector('.deck');
const floor = document.querySelector('.floor');
const spacer = document.querySelector('.spacer');
const modeLabel = document.querySelector('.mode');
const cards = [...document.querySelectorAll('.card')];
const reduce = matchMedia('(prefers-reduced-motion: reduce)');

const PERSPECTIVE = 1600;  // px, like CSS perspective(); far camera for a gentle lean
const TOP = 88;            // first card's top, below the back button
const GAP = 40;
const GRID = 80;           // floor grid cell, px

let W = 0, H = 0, layout = [];

// ---- genie maths (mirrored in the vertex shader) ----

let pinch = 0, pinchVel = 0;      // 0 = flat card, 1 = fully pinched, < 0 = small bulge on the rebound
let tiltKick = 0, tiltKickVel = 0; // extra tilt from scroll speed, degrees
let dirS = 1;                     // 1 = scrolling down (funnel at the top), 0 = up (funnel at the bottom)
let vel = 0, lastY = scrollY, lastT = performance.now();

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// Tuned against the real effect (BCGenieEffect, github.com/Ciechan/BCGenieEffect): the sides bend along an
// ease-in-out curve toward the target edge and the content slides along them; nothing is squashed.
// Scroll only borrows the very start of that motion: cards narrow at most 12%, only near the edge, and only on a
// fast flick (reading-speed scrolling does nothing). Same limits as the main page's tilt (see flythrough.js).
const NARROW = 0.12;               // how much a card narrows right at the edge, at full speed
const REACH = 0.6;                 // how far up the screen the curve reaches, in screen heights
const throat = () => H * (1 - dirS);   // the top edge when scrolling down, the bottom edge when scrolling up
const funnel = (y) => smooth(0, 1, 1 - Math.abs(y - throat()) / (REACH * H));
const warpX = (x, y) => W / 2 + (x - W / 2) * (1 - NARROW * pinch * funnel(y));

function step() {
  const now = performance.now();
  const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
  lastT = now;
  const y = scrollY;
  vel += ((y - lastY) / dt - vel) * (1 - Math.exp(-dt * 6));    // smoothed px/s, ~170 ms
  lastY = y;
  if (Math.abs(vel) < 1) vel = 0;
  if (vel > 40) dirS += (1 - dirS) * 0.2; else if (vel < -40) dirS += (0 - dirS) * 0.2;

  const still = reduce.matches;
  // Underdamped springs: they overshoot a little when the target drops to 0, which is the "snap back".
  const speed = Math.min(1, Math.max(0, (Math.abs(vel) - 600) / 3400));   // 600 px/s dead zone, full at 4000
  const ease = speed * speed * (3 - 2 * speed);
  const pinchTarget = still ? 0 : ease;
  pinchVel += (60 * (pinchTarget - pinch) - 14 * pinchVel) * dt;           // damping 0.9: eases back, barely settles
  pinch = Math.max(0, pinch + pinchVel * dt);
  const tiltTarget = still ? 0 : 4 * ease;                                 // 4 degrees at most
  tiltKickVel += (40 * (tiltTarget - tiltKick) - 12.6 * tiltKickVel) * dt;   // critically damped
  tiltKick += tiltKickVel * dt;

  const tilt = still ? 0 : tiltKick;   // flat at rest, so text stays sharp
  const m = new DOMMatrix()
    .translate(W / 2, H * 0.55)
    .multiply(new DOMMatrix([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -1 / PERSPECTIVE, 0, 0, 0, 1]))
    .translate(0, 0, -H * 0.45 * Math.sin((tilt * Math.PI) / 180))   // no zoom: the bottom edge never grows
    .rotate(tilt, 0, 0)
    .translate(-W / 2, -H * 0.55);

  const moving = vel !== 0 || Math.abs(pinch) > 0.001 || Math.abs(pinchVel) > 0.01
    || Math.abs(tiltKick) > 0.01 || Math.abs(tiltKickVel) > 0.01;
  if (!moving) { pinch = pinchVel = tiltKick = tiltKickVel = 0; }
  return { m, y, moving };
}

// ---- layout ----

function measure() {
  W = document.documentElement.clientWidth;
  H = innerHeight;
  const w = Math.min(760, W - 32);
  let y = TOP;
  layout = cards.map((el) => {
    el.style.width = `${w}px`;
    const r = { el, x: (W - w) / 2, top: y, w, h: el.offsetHeight };
    y += r.h + GAP;
    return r;
  });
  spacer.style.height = `${y - GAP + 120}px`;
  kick();
}

// ---- CSS renderer ----

function drawCSS({ m, y }) {
  for (const r of layout) {
    const ry = r.top - y;
    r.el.style.visibility = ry > H * 2 || ry + r.h < -H * 2 ? 'hidden' : '';
    r.el.style.transform = m.translate(r.x, ry).toString();
    if (Math.abs(pinch) < 0.002) { r.el.style.clipPath = ''; continue; }
    const left = [], right = [];
    for (let i = 0; i <= 16; i++) {
      const sy = ry + (r.h * i) / 16;
      const py = (sy - ry).toFixed(1);
      left.push(`${(warpX(r.x, sy) - r.x).toFixed(1)}px ${py}px`);
      right.unshift(`${(warpX(r.x + r.w, sy) - r.x).toFixed(1)}px ${py}px`);
    }
    r.el.style.clipPath = `polygon(${left.concat(right).join(',')})`;
  }
  floor.style.width = `${W * 3}px`;
  floor.style.height = `${H * 4}px`;
  floor.style.backgroundPosition = `${W % GRID}px ${-y % GRID}px`;
  floor.style.transform = m.translate(-W, -H * 2).toString();
}

// ---- WebGL renderer (HTML-in-Canvas) ----

const VS = `#version 300 es
in vec2 aUV;
uniform vec4 uRect;      // x, y, w, h in screen px before the tilt
uniform mat4 uM;         // tilt + perspective, px to px
uniform vec2 uView;
uniform float uPinch, uThroat, uScroll;
out vec2 vUV; out vec2 vP; out float vFog;
void main() {
  vec2 p = uRect.xy + aUV * uRect.zw;
  vP = p + vec2(0.0, uScroll);
  float k = uPinch * smoothstep(0.0, 1.0, 1.0 - abs(p.y - uThroat) / (${REACH.toFixed(2)} * uView.y));
  p.x = uView.x * 0.5 + (p.x - uView.x * 0.5) * (1.0 - ${NARROW.toFixed(2)} * k);
  vec4 q = uM * vec4(p, 0.0, 1.0);
  gl_Position = vec4(q.x / uView.x * 2.0 - q.w, q.w - q.y / uView.y * 2.0, 0.0, q.w);
  vUV = aUV;
  vFog = clamp((q.w - 1.0) * 1.4, 0.0, 0.7);
}`;
const FS = `#version 300 es
precision highp float;
in vec2 vUV; in vec2 vP; in float vFog;
uniform sampler2D uTex;
uniform bool uFloor;
uniform vec4 uGrid;
uniform vec3 uFog;
out vec4 o;
void main() {
  if (uFloor) {
    vec2 c = abs(fract(vP / ${GRID.toFixed(1)} - 0.5) - 0.5) * ${GRID.toFixed(1)} / fwidth(vP);
    float line = 1.0 - min(min(c.x, c.y), 1.0);
    float a = uGrid.a * line * (1.0 - vFog);
    o = vec4(uGrid.rgb * a, a);
    return;
  }
  vec4 c = texture(uTex, vUV);   // premultiplied
  o = vec4(mix(c.rgb, uFog * c.a, vFog), c.a);
}`;

function cssColor(name) {
  const probe = document.createElement('i');
  probe.style.color = `var(${name})`;
  document.body.append(probe);
  const [r, g, b, a = 1] = getComputedStyle(probe).color.match(/[\d.]+/g).map(Number);
  probe.remove();
  return [r / 255, g / 255, b / 255, a];
}

function startGL() {
  if (!('requestPaint' in HTMLCanvasElement.prototype) || !('updateElementGeometry' in HTMLCanvasElement.prototype)) return null;
  canvas.hidden = false;
  const gl = canvas.getContext('webgl2', { premultipliedAlpha: true, antialias: true });
  if (!gl || typeof gl.texElementSubImage2D !== 'function') { canvas.hidden = true; return null; }

  const sh = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);
  const u = Object.fromEntries(['uRect', 'uM', 'uView', 'uPinch', 'uThroat', 'uScroll', 'uTex', 'uFloor', 'uGrid', 'uFog']
    .map((n) => [n, gl.getUniformLocation(prog, n)]));

  // One grid mesh, reused for every card and the floor; enough rows for the funnel curve to look smooth.
  const NX = 24, NY = 48, uv = [], idx = [];
  for (let j = 0; j <= NY; j++) for (let i = 0; i <= NX; i++) uv.push(i / NX, j / NY);
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const a = j * (NX + 1) + i, b = a + NX + 1;
    idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(uv), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'aUV');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const aniso = gl.getExtension('EXT_texture_filter_anisotropic');

  const colors = {};
  const readColors = () => { colors.fog = cssColor('--bg-deep').slice(0, 3); colors.grid = cssColor('--grid'); kick(); };
  readColors();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', readColors);

  const textures = new Map();
  deck.append(canvas);
  for (const el of cards) {
    el.setAttribute('drawable', '');
    canvas.append(el);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    textures.set(el, { tex, ready: false });
  }
  floor.hidden = true;

  const upload = (el) => {
    const t = textures.get(el);
    if (!t) return;
    const { width, height } = canvas.getElementImageDefaultSize(el);
    if (!width || !height) return;
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    // Sizes can be fractional (765.06); a texture one row short makes texElementSubImage2D fail with INVALID_VALUE.
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, Math.ceil(width), Math.ceil(height), 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texElementSubImage2D(gl.TEXTURE_2D, 0, 0, 0, el);
    gl.generateMipmap(gl.TEXTURE_2D);
    t.ready = true;
  };

  new ResizeObserver(([e]) => {
    const box = e.devicePixelContentBoxSize?.[0];
    canvas.width = box ? box.inlineSize : Math.round(e.contentRect.width * devicePixelRatio);
    canvas.height = box ? box.blockSize : Math.round(e.contentRect.height * devicePixelRatio);
    kick();
  }).observe(canvas, { box: 'device-pixel-content-box' });

  const draw = ({ m, y }) => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniformMatrix4fv(u.uM, false, m.toFloat32Array());
    gl.uniform2f(u.uView, W, H);
    gl.uniform1f(u.uThroat, throat());
    gl.uniform1f(u.uScroll, y);
    gl.uniform3fv(u.uFog, colors.fog);
    gl.uniform4fv(u.uGrid, colors.grid);

    gl.uniform1i(u.uFloor, 1);
    gl.uniform1f(u.uPinch, 0);
    gl.uniform4f(u.uRect, -W, -H * 2, W * 3, H * 4);
    gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_SHORT, 0);

    gl.uniform1i(u.uFloor, 0);
    gl.uniform1f(u.uPinch, pinch);
    for (const r of layout) {
      const ry = r.top - y;
      // Hit testing follows the unbent card; at rest (pinch 0) that is exactly where it is drawn.
      canvas.updateElementGeometry(r.el, { canvasTransform: m.translate(r.x, ry) });
      const t = textures.get(r.el);
      if (!t.ready || ry > H * 2 || ry + r.h < -H * 2) continue;
      gl.bindTexture(gl.TEXTURE_2D, t.tex);
      gl.uniform4f(u.uRect, r.x, ry, r.w, r.h);
      gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_SHORT, 0);
    }
  };

  canvas.addEventListener('paint', (e) => {
    // The first snapshot can arrive before a card is marked changed, so also retry any card not uploaded yet.
    const changed = new Set(e.changedElements ?? []);
    for (const [el, t] of textures) {
      if (t.ready && !changed.has(el)) continue;
      try { upload(el); } catch (err) { console.warn('Genie: upload failed', err); }
    }
    frame();
  });
  return { draw, schedule: () => canvas.requestPaint() };
}

// ---- loop ----

let renderer = null, running = false;

function frame() {
  const s = step();
  renderer.draw(s);
  running = s.moving;
  if (running) renderer.schedule();
}
function kick() {
  if (!renderer || running) return;
  running = true;
  renderer.schedule();
}

try {
  renderer = new URLSearchParams(location.search).has('css') ? null : startGL();   // ?css forces the CSS path
} catch (err) {
  console.warn('Genie: WebGL path failed, using CSS', err);
  renderer = null;
}
if (renderer) {
  modeLabel.textContent = 'Drawn with HTML-in-Canvas + WebGL';
} else {
  canvas.hidden = true;
  floor.hidden = false;
  if (canvas.parentNode !== document.body) for (const el of cards) { el.removeAttribute('drawable'); deck.append(el); }
  renderer = { draw: drawCSS, schedule: () => requestAnimationFrame(frame) };
  modeLabel.textContent = 'CSS 3D mode. Full effect: Chrome with chrome://flags/#canvas-draw-element';
}

addEventListener('scroll', kick, { passive: true });
addEventListener('resize', measure);
reduce.addEventListener('change', kick);
new ResizeObserver(measure).observe(document.documentElement);
for (const img of document.images) if (!img.complete) img.addEventListener('load', measure, { once: true });
document.fonts?.ready.then(measure);

// Keyboard: when Tab lands in a card, scroll that card into view (the cards are not where the page scroll puts them).
document.addEventListener('focusin', (e) => {
  const r = layout.find((l) => l.el.contains(e.target));
  if (!r) return;
  const ry = r.top - scrollY;
  if (ry < TOP - 1 || ry + Math.min(r.h, H - TOP) > H) scrollTo({ top: r.top - TOP, behavior: reduce.matches ? 'auto' : 'smooth' });
});

measure();
running = false;
kick();
