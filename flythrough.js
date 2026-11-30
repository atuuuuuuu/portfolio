// Scroll tilt: when you scroll fast, the page leans back a few degrees into a 3D world drawn on a canvas behind it,
// and eases back to flat when you slow down. The page stays real HTML: the hero, ticker, sections and footer share
// one perspective matrix, so they lean as a single sheet.
//
// Limits follow the usual scroll-velocity effect practice (clamp to about 4 degrees, smooth the velocity, ease back
// to neutral, keep text steady) and web.dev's vestibular advice: no zoom, no parallax, nothing streaming past.
// Normal reading-speed scrolling does nothing at all.

const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const PERSPECTIVE = 1600;  // far camera: a gentle lean, not a dive
const MAX_TILT = 4;        // degrees, at a hard flick
const DEAD_ZONE = 600;     // px/s: reading-speed scrolling stays flat
const FULL = 4000;         // px/s where the tilt reaches MAX_TILT
const GRID = 96;

const blocks = [...document.querySelectorAll('body > .hero, body > .ticker, main > .section, body > .footer')];
const canvas = Object.assign(document.createElement('canvas'), { className: 'world' });
canvas.setAttribute('aria-hidden', 'true');
// Inline, so a cached older styles.css can never leave the canvas in the page flow.
canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:-1;pointer-events:none';
document.body.prepend(canvas);
const ctx = canvas.getContext('2d');

let tilt = 0, tiltVel = 0, vel = 0, lastY = scrollY, lastT = 0, running = false;
let W = 0, H = 0, dpr = 1;

function resize() {
  W = document.documentElement.clientWidth;
  H = innerHeight;
  dpr = Math.min(2, devicePixelRatio || 1);
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
}

// Lean back around the middle of the screen. Positive rotateX sends the top away and brings the bottom closer;
// a matching push back keeps the bottom edge from growing, so nothing zooms.
const sheet = (t) => new DOMMatrix()
  .translate(W / 2, H / 2)
  .multiply(new DOMMatrix([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -1 / PERSPECTIVE, 0, 0, 0, 1]))
  .translate(0, 0, -(H / 2) * Math.sin((t * Math.PI) / 180))
  .rotate(t, 0, 0)
  .translate(-W / 2, -H / 2);

// The world: a flat navy ground with a grid that moves with the page (no parallax), seen only in the slivers the
// lean opens up around the sheet.
function drawWorld(m, y) {
  const css = getComputedStyle(document.documentElement);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.globalAlpha = Math.min(1, tilt / 1.5);
  ctx.fillStyle = css.getPropertyValue('--world').trim() || '#0B1240';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = css.getPropertyValue('--world-grid').trim() || 'rgba(220,227,255,0.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  const off = y % GRID;
  for (let gy = -off - GRID; gy < H + GRID; gy += GRID) {
    const a = m.transformPoint({ x: -W, y: gy }), b = m.transformPoint({ x: W * 2, y: gy });
    ctx.moveTo(a.x / a.w, a.y / a.w); ctx.lineTo(b.x / b.w, b.y / b.w);
  }
  for (let gx = -W; gx < W * 2; gx += GRID) {
    const a = m.transformPoint({ x: gx, y: -GRID }), b = m.transformPoint({ x: gx, y: H + GRID });
    ctx.moveTo(a.x / a.w, a.y / a.w); ctx.lineTo(b.x / b.w, b.y / b.w);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function frame(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - (lastT || now - 16)) / 1000));
  lastT = now;
  const y = scrollY;
  vel += ((y - lastY) / dt - vel) * (1 - Math.exp(-dt * 6));   // ~170 ms smoothing: trackpad spikes don't jolt it
  lastY = y;
  if (Math.abs(vel) < 2) vel = 0;

  const speed = Math.min(1, Math.max(0, (Math.abs(vel) - DEAD_ZONE) / (FULL - DEAD_ZONE)));
  const target = reduce.matches ? 0 : MAX_TILT * speed * speed * (3 - 2 * speed);
  tiltVel += (40 * (target - tilt) - 2 * Math.sqrt(40) * tiltVel) * dt;   // critically damped: eases back, never overshoots
  tilt = Math.max(0, tilt + tiltVel * dt);
  const moving = vel !== 0 || tilt > 0.01 || Math.abs(tiltVel) > 0.01;
  if (!moving) tilt = tiltVel = 0;

  // Reads first, then writes.
  const boxes = blocks.map((el) => ({ left: el.offsetLeft, top: el.offsetTop - y, h: el.offsetHeight }));
  const m = sheet(tilt);
  blocks.forEach((el, i) => {
    const { left, top, h } = boxes[i];
    if (!tilt || top > H * 2 || top + h < -H) { el.style.transform = el.style.transformOrigin = ''; return; }
    el.style.transformOrigin = '0 0';
    // Same sheet matrix for every block, moved into the block's own coordinates.
    el.style.transform = new DOMMatrix().translate(-left, -top).multiply(m).translate(left, top).toString();
  });
  document.documentElement.classList.toggle('flying', tilt > 0);
  if (tilt > 0) drawWorld(m, y); else ctx.clearRect(0, 0, canvas.width, canvas.height);

  running = moving;
  if (running) requestAnimationFrame(frame);
}

function kick() {
  if (running || reduce.matches) return;
  running = true;
  lastT = 0;
  requestAnimationFrame(frame);
}

resize();
addEventListener('resize', resize);
addEventListener('scroll', kick, { passive: true });
