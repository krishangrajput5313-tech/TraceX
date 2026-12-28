/* Optional features and the simpler UI. Loaded after app.js */
let opt = {}, marks = [], marking = false, stageNo = 1;
try { opt = JSON.parse(localStorage.getItem('tracex-opt')) || {}; } catch (e) {}
const make = (tag, props, parent) => { const el = Object.assign(document.createElement(tag), props); parent?.append(el); return el; };

// Simpler drawing screen: everything else lives under More
const more = make('div', { id: 'more', hidden: true }), tools = make('div', { className: 'grid' }, more);
['pick', 'out', 'in', 'rotate', 'reset', 'mode', 'length', 'reel'].forEach(id => tools.append($(id)));
$('panel').querySelector('label').after(more);
const main = $('rec').parentElement;
main.prepend($('lock'));
make('button', { textContent: 'More', onclick: () => more.hidden = !more.hidden }, main);

function toggle(key, label, onChange) {
  const b = make('button', { textContent: label }, tools);
  b.classList.toggle('on', !!opt[key]);
  b.onclick = async () => {
    const value = !opt[key];
    if (onChange && await onChange(value) === false) return;
    opt[key] = value;
    b.classList.toggle('on', value);
    try { localStorage.setItem('tracex-opt', JSON.stringify(opt)); } catch (e) {}
  };
}
toggle('line', 'Line art');
toggle('flip', 'Flip');
toggle('grid', 'Grid');
toggle('stages', 'Stages');
toggle('guide', 'Guide');
toggle('hook', 'Hook text', on => {
  if (!on) return;
  const text = prompt('Text for the first seconds of your Mystery Reel', opt.text || 'Guess who?');
  if (!text) return false;
  opt.text = text;
});
toggle('steady', 'Steady alert', async on => {
  if (!on) return;
  try {
    if (DeviceMotionEvent.requestPermission && await DeviceMotionEvent.requestPermission() !== 'granted') return false;
  } catch (e) { toast('Tap again and allow motion access.'); return false; }
});
let warned = 0;
addEventListener('devicemotion', e => {
  const a = e.acceleration;
  if (opt.steady && a && Math.hypot(a.x, a.y, a.z) > 0.8 && Date.now() - warned > 5000) {
    warned = Date.now();
    toast('Phone moved. Check that your lines still match.');
  }
});

// Close-ups: tap up to two spots to feature in the Mystery Reel
const markButton = make('button', { textContent: 'Close-up' }, tools);
markButton.onclick = () => {
  marking = true;
  more.hidden = true;
  toast('Tap the spot on your paper, such as an eye.');
};
stage.addEventListener('pointerdown', e => {
  if (!marking || !crop) return;
  const k = stage.width / innerWidth;
  marks = [...marks, { x: (e.clientX * k - crop.x) / crop.w, y: (e.clientY * k - crop.y) / crop.h }].slice(-2);
  setTimeout(() => marking = false, 300);
  toast('Close-up ' + marks.length + ' saved.');
});

// Line art: purple outlines on a see-through background
const outlines = new WeakMap();
function outline(pic) {
  if (outlines.has(pic)) return outlines.get(pic);
  const c = make('canvas', {}), k = Math.min(1, 900 / Math.max(pic.width, pic.height));
  const w = c.width = Math.round(pic.width * k), h = c.height = Math.round(pic.height * k), x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(pic, 0, 0, w, h);
  const d = x.getImageData(0, 0, w, h).data, out = x.createImageData(w, h);
  const g = i => d[i * 4] * 0.3 + d[i * 4 + 1] * 0.59 + d[i * 4 + 2] * 0.11;
  for (let y = 1; y < h - 1; y++) for (let px = 1; px < w - 1; px++) {
    const i = y * w + px, edge = Math.hypot(g(i + 1) - g(i - 1), g(i + w) - g(i - w));
    out.data.set([91, 33, 182, edge > 20 ? Math.min(255, edge * 5) : 0], i * 4);
  }
  x.putImageData(out, 0, 0);
  // keep the original size so zoom stays the same
  const full = make('canvas', { width: pic.width, height: pic.height });
  full.getContext('2d').drawImage(c, 0, 0, pic.width, pic.height);
  outlines.set(pic, full);
  return full;
}
function extras() { // screen only, never recorded
  if (!$('show').hidden) return;
  ctx.strokeStyle = '#3b82f688';
  ctx.lineWidth = 2;
  if (opt.grid) {
    ctx.beginPath();
    for (let i = 1; i < 4; i++) { ctx.moveTo(stage.width * i / 4, 0); ctx.lineTo(stage.width * i / 4, stage.height); }
    for (let i = 1; i < 6; i++) { ctx.moveTo(0, stage.height * i / 6); ctx.lineTo(stage.width, stage.height * i / 6); }
    ctx.stroke();
  }
  if (crop) for (const m of marks) { ctx.beginPath(); ctx.arc(crop.x + m.x * crop.w, crop.y + m.y * crop.h, 24, 0, 7); ctx.stroke(); }
}

// Stage buttons and three-step guide
const bar = make('div', { id: 'stagebar' }, document.body), guide = make('div', { id: 'guide' }, bar), row = make('div', { className: 'row' }, bar);
['Sketch', 'Details', 'Final'].forEach((name, i) => make('button', {
  textContent: name,
  onclick: () => { stageNo = i + 1; [...row.children].forEach((b, n) => b.classList.toggle('on', n === i)); }
}, row));
$('rec').addEventListener('click', () => { if (state === 'idle') row.firstChild.click(); }, true);
setInterval(() => {
  const active = $('start').hidden && $('show').hidden;
  row.hidden = !(active && opt.stages && mystery && state !== 'idle' && state !== 'saving');
  guide.hidden = !(active && opt.guide && mystery);
  guide.textContent = state === 'idle' ? '1 of 3: fit your whole drawing in the box' : state === 'saving' ? '3 of 3: move your hand, capture the art' : '2 of 3: draw';
}, 300);

// Bottom tabs on the start screen
const home = $('start'), nav = make('nav', {}, document.body);
$('arts').previousElementSibling.classList.add('mine');
home.dataset.tab = 'home';
const tab = name => { home.dataset.tab = name; home.scrollTop = 0; };
make('button', { textContent: 'Home', onclick: () => { home.hidden = false; tab('home'); } }, nav);
make('button', { textContent: 'Draw', onclick: () => $('startBtn').click() }, nav);
make('button', { textContent: 'My Artworks', onclick: () => tab('art') }, nav);
new MutationObserver(() => nav.hidden = home.hidden).observe(home, { attributes: true, attributeFilter: ['hidden'] });

/* Tracing aids: Blink, Grey, Shading */
toggle('blink', 'Blink');
toggle('grey', 'Grey');
toggle('tones', 'Shading');
const toned = new WeakMap();
function styled(pic) {
  if (opt.line) return outline(pic);
  if (!opt.grey && !opt.tones) return pic;
  const cache = toned.get(pic) || {}, key = opt.tones ? 'tones' : 'grey';
  toned.set(pic, cache);
  if (cache[key]) return cache[key];
  const c = make('canvas', { width: pic.width, height: pic.height }), x = c.getContext('2d');
  x.drawImage(pic, 0, 0);
  const data = x.getImageData(0, 0, c.width, c.height), d = data.data;
  for (let i = 0; i < d.length; i += 4) {
    let v = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
    if (opt.tones) v = Math.round(v / 85) * 85; // four flat tones show where to shade
    d[i] = d[i + 1] = d[i + 2] = v;
  }
  x.putImageData(data, 0, 0);
  return cache[key] = c;
}

/* More shelves */
for (const [title, query] of [
  ['Butterflies', 'butterfly line drawing'], ['Dragons', 'dragon line art'], ['Mandalas', 'mandala coloring'],
  ['Cars', 'car line drawing'], ['Trees', 'tree line drawing'], ['Fish', 'fish line drawing'],
  ['Hands', 'hand drawing study sketch'], ['Eyes', 'eye drawing study']
]) addRow(title, query);
