// Scroll flythrough: while you scroll, the whole page tilts back into a 3D world drawn on a canvas behind it,
// and levels out when you stop. The page stays real HTML (links, menu, reveals all keep working): each top-level
// block gets the same perspective matrix, so together they move as one sheet. The world (a grid plane and stars
// at different depths) is drawn with the Canvas 2D API from the same matrix, so it lines up with the sheet.

const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const PERSPECTIVE = 900;
const MAX_TILT = 20;      // degrees at full speed
const GRID = 96;

const blocks = [...document.querySelectorAll('body > .hero, body > .ticker, main > .section, body > .footer')];
const canvas = Object.assign(document.createElement('canvas'), { className: 'world' });
canvas.setAttribute('aria-hidden', 'true');
// Inline, so a cached older styles.css can never leave the canvas in the page flow.
canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:-1;pointer-events:none';
document.body.prepend(canvas);
const ctx = canvas.getContext('2d');

// Stars in a slab behind the page: x, y in page px (y wraps with scroll), z = depth behind the sheet.
const stars = Array.from({ length: 160 }, () => ({ x: Math.random(), y: Math.random(), z: 150 + Math.random() * 1400 }));

let tilt = 0, tiltVel = 0, vel = 0, lastY = scrollY, lastT = 0, running = false;
let W = 0, H = 0, dpr = 1;

function resize() {
  W = document.documentElement.clientWidth;
  H = innerHeight;
  dpr = Math.min(2, devicePixelRatio || 1);
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
}

const sheet = (t, extraZ = 0) => new DOMMatrix()
  .translate(W / 2, H / 2)
  .multiply(new DOMMatrix([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -1 / PERSPECTIVE, 0, 0, 0, 1]))
  .translate(0, 0, -t * 12 - extraZ)   // push back as it tilts, so nothing swings past the camera
  .rotate(t, 0, 0)
  .translate(-W / 2, -H / 2);

function drawWorld(m, y) {
  const css = getComputedStyle(document.documentElement);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  ctx.globalAlpha = Math.min(1, tilt / 4);   // fade the world in over the first few degrees
  ctx.fillStyle = css.getPropertyValue('--world').trim() || '#0B1240';
  ctx.fillRect(0, 0, W, H);

  // A grid plane 500px behind the sheet, scrolling at 60% speed: the parallax is what reads as depth.
  const g = sheet(tilt, 500);
  const off = (y * 0.6) % GRID;
  ctx.strokeStyle = css.getPropertyValue('--world-grid').trim() || 'rgba(220,227,255,0.18)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let gy = -H * 2 - off; gy < H * 3; gy += GRID) {
    const a = g.transformPoint({ x: -W * 2, y: gy }), b = g.transformPoint({ x: W * 3, y: gy });
    ctx.moveTo(a.x / a.w, a.y / a.w); ctx.lineTo(b.x / b.w, b.y / b.w);
  }
  for (let gx = -W * 2; gx < W * 3; gx += GRID) {
    const a = g.transformPoint({ x: gx, y: -H * 2 }), b = g.transformPoint({ x: gx, y: H * 3 });
    ctx.moveTo(a.x / a.w, a.y / a.w); ctx.lineTo(b.x / b.w, b.y / b.w);
  }
  ctx.stroke();

  // Stars: farther ones drift slower, nearer ones stream past.
  ctx.fillStyle = css.getPropertyValue('--world-star').trim() || '#F3F5FA';
  for (const s of stars) {
    const span = H * 3, speed = 1 - s.z / 1800;
    const sy = ((((s.y * span - y * speed) % span) + span) % span) - H;
    const p = sheet(tilt, s.z).transformPoint({ x: (s.x - 0.5) * W * 3 + W / 2, y: sy });
    const r = Math.max(0.4, 2.2 * (1 - s.z / 1600));
    ctx.fillRect(p.x / p.w - r / 2, p.y / p.w - r / 2, r, r);
  }
  ctx.globalAlpha = 1;
}

function frame(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - (lastT || now - 16)) / 1000));
  lastT = now;
  const y = scrollY;
  vel += ((y - lastY) / dt - vel) * (1 - Math.exp(-dt * 10));
  lastY = y;
  if (Math.abs(vel) < 2) vel = 0;

  const target = reduce.matches ? 0 : MAX_TILT * (1 - Math.exp(-Math.abs(vel) / 2000));
  tiltVel += (90 * (target - tilt) - 15 * tiltVel) * dt;   // damping ~0.8: levels out with no wobble
  tilt += tiltVel * dt;
  const moving = vel !== 0 || Math.abs(tilt) > 0.02 || Math.abs(tiltVel) > 0.02;
  if (!moving) tilt = tiltVel = 0;

  // Reads first, then writes.
  const boxes = blocks.map((el) => ({ left: el.offsetLeft, top: el.offsetTop - y, h: el.offsetHeight }));
  const m = sheet(tilt);
  blocks.forEach((el, i) => {
    const { left, top, h } = boxes[i];
    if (!tilt || top > H * 2 || top + h < -H * 1.5) { el.style.transform = el.style.transformOrigin = ''; return; }
    el.style.transformOrigin = '0 0';
    // Same sheet matrix for every block, moved into the block's own coordinates (transform-origin 0 0 in CSS).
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
