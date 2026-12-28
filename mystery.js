/* Mystery Artist Reel: hook, sketch, details, final touches, reveal */
let mystery = false, seconds = 35;
const AW = 270, AH = 480, an = document.createElement('canvas'), anCtx = an.getContext('2d', { willReadFrequently: true });
an.width = AW; an.height = AH;

// Thin dark marks (pencil lines). Smooth areas such as skin are mostly ignored.
function lines(bmp) {
  anCtx.drawImage(bmp, 0, 0, AW, AH);
  const d = anCtx.getImageData(0, 0, AW, AH).data, g = new Uint8Array(AW * AH), m = new Uint8Array(AW * AH);
  for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
  for (let y = 2; y < AH - 2; y++) for (let x = 2; x < AW - 2; x++) {
    const i = y * AW + x;
    if (g[i] > 90 && ((g[i - 2] + g[i + 2]) / 2 - g[i] > 9 || (g[i - 2 * AW] + g[i + 2 * AW]) / 2 - g[i] > 9)) m[i] = 1;
  }
  return { g, m };
}
function captureFinal() {
  const b = document.createElement('button');
  b.className = 'primary capture';
  b.textContent = 'Move hand away, then tap: Capture art';
  document.body.append(b);
  return new Promise(ok => b.onclick = async () => { b.remove(); ok(await createImageBitmap(clean)); });
}
// Drops idle moments and finds where new lines appeared (only lines that exist in the finished art count).
async function analyse(mask) {
  const kept = [], seen = new Uint8Array(AW * AH);
  let prev, x = 0.5, y = 0.5;
  for (const blob of frames) {
    const bmp = await createImageBitmap(blob), { g, m } = lines(bmp);
    bmp.close();
    let changed = 0, n = 0, sx = 0, sy = 0;
    for (let i = 0; i < g.length; i++) {
      if (!prev || Math.abs(g[i] - prev[i]) > 20) changed++;
      if (mask[i] && m[i] && !seen[i]) { seen[i] = 1; n++; sx += i % AW; sy += Math.floor(i / AW); }
    }
    if (changed < g.length * 0.004) continue;
    prev = g;
    if (n > 8) { x = sx / n / AW; y = sy / n / AH; }
    kept.push({ blob, x, y, stage: blob.stage });
  }
  return kept;
}
// The busiest part of the finished drawing, used for the hook.
function busiest(mask) {
  const count = new Array(48).fill(0);
  mask.forEach((v, i) => { if (v) count[Math.floor(i / AW / 80) * 8 + Math.floor((i % AW) / 33.75)]++; });
  const t = count.indexOf(Math.max(...count));
  return { x: (t % 8 + 0.5) / 8, y: (Math.floor(t / 8) + 0.5) / 6 };
}
async function buildMystery() {
  const final = await captureFinal();
  toast('Editing your Mystery Reel. Keep TraceX open.');
  const mask = lines(final).m, kept = await analyse(mask), hot = marks[0] || busiest(mask);
  const groups = [1, 2, 3].map(n => kept.map((k, i) => k.stage === n ? i : -1).filter(i => i >= 0));
  if (!kept.length) throw new Error('no drawing activity found');
  const out = document.createElement('canvas'), o = out.getContext('2d');
  out.width = 1080; out.height = 1920;
  const D = seconds, hook = D * 4 / 35, sketch = D * 12 / 35, detail = D * 23 / 35, reveal = D - 5.3;
  const slots = Math.min(kept.length, Math.round((reveal - hook) * 8));
  const shot = (img, cx, cy, z) => {
    const w = 1080 / z, h = 1920 / z;
    o.drawImage(img, Math.max(0, Math.min(1080 - w, cx * 1080 - w / 2)), Math.max(0, Math.min(1920 - h, cy * 1920 - h / 2)), w, h, 0, 0, 1080, 1920);
  };
  let bmp, index = -1, fx = kept[0].x, fy = kept[0].y, rec, start;
  for (let t = 0; t < D; t = (performance.now() - start) / 1000) {
    if (t >= hook && t < reveal) {
      const slot = Math.floor((t - hook) / (reveal - hook) * slots);
      let i = Math.floor(slot * kept.length / slots);
      if (groups[1].length || groups[2].length) { // you marked stages
        const n = t < sketch ? 0 : t < detail ? 1 : 2, from = [hook, sketch, detail][n], to = [sketch, detail, reveal][n];
        if (groups[n].length) i = groups[n][Math.floor((t - from) / (to - from) * groups[n].length)] ?? i;
      }
      if (i !== index) { const next = await createImageBitmap(kept[i].blob); bmp?.close(); bmp = next; index = i; }
      fx += (kept[index].x - fx) * 0.05;
      fy += (kept[index].y - fy) * 0.05;
      const z = t < sketch ? 1.7 : t < detail ? 2.1 + 0.25 * Math.sin((t - sketch) * 1.1) : 1.9 + 0.3 * (t - detail) / (reveal - detail);
      const mark = t >= sketch && t < detail && marks.length ? marks[Math.floor((t - sketch) / 3) % marks.length] : null;
      shot(bmp, mark ? mark.x : fx, mark ? mark.y : fy, z);
    } else if (t < hook) {
      shot(final, hot.x + 0.03 * (t / hook - 0.5), hot.y, 3.6 - 0.4 * t / hook);
    } else {
      const q = Math.min(1, (t - reveal) / 1.3), e = q * q * (3 - 2 * q);
      shot(final, fx + (0.5 - fx) * e, fy + (0.5 - fy) * e, 2.2 - 1.2 * e);
    }
    if (t < reveal) { o.fillStyle = 'rgba(8,4,20,.18)'; o.fillRect(0, 0, 1080, 1920); }
    const dip = Math.max(...[hook, sketch, detail, reveal].map(b => 1 - Math.abs(t - b) / 0.25), 0);
    if (dip) { o.fillStyle = `rgba(0,0,0,${dip})`; o.fillRect(0, 0, 1080, 1920); }
    if (opt.hook && t < 3) {
      o.font = 'bold 84px system-ui'; o.textAlign = 'center'; o.lineWidth = 10;
      o.strokeStyle = '#000'; o.fillStyle = '#fff';
      o.strokeText(opt.text, 540, 360, 980); o.fillText(opt.text, 540, 360, 980);
    }
    if (!rec) { rec = makeRecorder(out); rec.start(1000); start = performance.now(); }
    $('rec').textContent = Math.round(t / D * 100) + '%';
    await new Promise(r => setTimeout(r, 33));
  }
  rec.stop();
  bmp?.close();
  final.close();
  frames = [];
  return rec.done;
}
