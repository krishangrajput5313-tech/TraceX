/* Page Lock: follows two page corners and keeps the overlay attached to the paper */
const PW = 270, R = 12;
// Difference between a saved patch and the frame at x,y (brightness changes are cancelled out)
function patch(g, w, x, y) {
  const p = new Float32Array((2 * R + 1) ** 2);
  let n = 0, mean = 0;
  for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) mean += p[n++] = g[(y + j) * w + x + i];
  mean /= n;
  let dev = 0;
  for (let k = 0; k < n; k++) { p[k] -= mean; dev += Math.abs(p[k]); }
  return { p, dev: dev / n };
}
function find(g, w, h, point, reach) {
  let best = { score: Infinity };
  for (let y = Math.max(R, point.y - reach); y <= Math.min(h - R - 1, point.y + reach); y++)
    for (let x = Math.max(R, point.x - reach); x <= Math.min(w - R - 1, point.x + reach); x++) {
      const c = patch(g, w, x, y).p;
      let sum = 0;
      for (let k = 0; k < c.length; k++) sum += Math.abs(c[k] - point.t.p[k]);
      const score = sum / c.length / point.t.dev;
      if (score < best.score) best = { x, y, score };
    }
  return best.score < 0.5 ? best : null; // hidden or unclear: do not guess
}
// New overlay position after the two corners moved from a0,b0 to a,b
function follow(a0, b0, a, b, base) {
  const s = Math.hypot(b.x - a.x, b.y - a.y) / Math.hypot(b0.x - a0.x, b0.y - a0.y);
  let turn = Math.atan2(b.y - a.y, b.x - a.x) - Math.atan2(b0.y - a0.y, b0.x - a0.x);
  turn = Math.atan2(Math.sin(turn), Math.cos(turn));
  if (s < 0.7 || s > 1.4 || Math.abs(turn) > 0.35) return null;
  const dx = base.cx - a0.x, dy = base.cy - a0.y, cos = Math.cos(turn) * s, sin = Math.sin(turn) * s;
  return { cx: a.x + dx * cos - dy * sin, cy: a.y + dx * sin + dy * cos, scale: base.scale * s, rot: base.rot + turn };
}

if (typeof document !== 'undefined') {
  const c = document.createElement('canvas'), cx = c.getContext('2d', { willReadFrequently: true });
  let points = [], base, last, aligning = false, lostAt = 0;
  window.isAligning = () => aligning;
  const button = make('button', { textContent: 'Page Lock' }, tools);
  const gray = () => {
    c.width = PW; c.height = Math.round(PW * stage.height / stage.width);
    const k = Math.max(c.width / video.videoWidth, c.height / video.videoHeight);
    const w = video.videoWidth * k, h = video.videoHeight * k;
    cx.drawImage(video, (c.width - w) / 2, (c.height - h) / 2, w, h);
    const d = cx.getImageData(0, 0, c.width, c.height).data, g = new Float32Array(d.length / 4);
    for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
    return g;
  };
  const px = p => ({ x: p.x * stage.width / PW, y: p.y * stage.width / PW });
  const stop = () => { points = []; base = null; aligning = false; button.classList.remove('on'); };
  const rebase = () => { // remember where the corners and overlay are now
    base = { a: px(points[0]), b: px(points[1]), cx: stage.width / 2 + view.x, cy: stage.height / 2 + view.y, scale: view.scale, rot: view.rot };
    last = JSON.stringify(view);
  };
  button.onclick = () => {
    if (points.length || aligning) { stop(); return toast('Page Lock off.'); }
    if (!img || !video.videoWidth) return toast('Choose a picture first.');
    aligning = true; more.hidden = true;
    button.classList.add('on');
    toast('Line up your picture first, then tap one page corner.');
  };
  stage.addEventListener('pointerup', e => {
    if (!aligning) return;
    const k = PW / innerWidth, g = gray();
    const x = Math.round(e.clientX * k), y = Math.round(e.clientY * k);
    if (x < R || y < R || x >= c.width - R || y >= c.height - R) return toast('Too close to the screen edge.');
    const t = patch(g, c.width, x, y);
    if (t.dev < 8) return toast('Too plain there. Tap a clear corner against a darker surface.');
    if (points.length && Math.hypot(x - points[0].x, y - points[0].y) < 60) return toast('Pick a corner farther away.');
    points.push({ x, y, t });
    if (points.length < 2) return toast('Now tap a second corner, far from the first.');
    rebase();
    setTimeout(() => aligning = false, 100);
    toast('Page Lock on.');
  });
  $('lens').addEventListener('click', stop);
  addEventListener('resize', stop);
  setInterval(() => {
    if (!base || aligning || document.hidden || !$('start').hidden || !video.videoWidth) return;
    if (JSON.stringify(view) !== last) return rebase(); // you moved it yourself
    const g = gray();
    const found = points.map(p => find(g, c.width, c.height, p, lostAt && Date.now() - lostAt > 1000 ? 36 : 14));
    if (!found[0] || !found[1]) {
      if (!lostAt) lostAt = Date.now();
      else if (Date.now() - lostAt > 4000) { toast('A page corner is hidden. Overlay is holding still.'); lostAt = Date.now() - 1000; }
      return;
    }
    const next = follow(base.a, base.b, px(found[0]), px(found[1]), base);
    if (!next) return;
    lostAt = 0;
    found.forEach((f, i) => Object.assign(points[i], { x: f.x, y: f.y }));
    const x = next.cx - stage.width / 2, y = next.cy - stage.height / 2;
    if (Math.hypot(x - view.x, y - view.y) < 3 && Math.abs(next.rot - view.rot) < 0.008) return; // ignore jitter
    Object.assign(view, { x, y, scale: next.scale, rot: next.rot });
    last = JSON.stringify(view);
  }, 250);
  const drawExtras = extras;
  extras = () => {
    drawExtras();
    if (!$('show').hidden) return;
    ctx.fillStyle = '#4f7cf7';
    for (const p of points) { const q = px(p); ctx.beginPath(); ctx.arc(q.x, q.y, 9, 0, 7); ctx.fill(); }
  };
}
if (typeof module !== 'undefined') module.exports = { patch, find, follow };
