const $ = id => document.getElementById(id);
const video = $('video'), stage = $('stage'), ctx = stage.getContext('2d');
const clean = document.createElement('canvas'), cleanCtx = clean.getContext('2d'); // recorded: camera only
clean.width = 1080; clean.height = 1920; // 9:16 for Reels
let camera, img, locked = false, torchOn = false;
let view = { x: 0, y: 0, scale: 1, rot: 0 };
let recorder, state = 'idle', timelapse = true, frames = [], every = 500, grabber;
let elapsed = 0, since = 0, videoFile, wake;

function toast(msg) {
  $('toast').textContent = msg;
  $('toast').classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => $('toast').classList.remove('on'), 3500);
}

/* ---------- Camera ---------- */
let wide = false, lensId = null; // remembers 0.5x
async function startCamera(deviceId) {
  if (typeof deviceId !== 'string' && lensId) deviceId = lensId;
  if (!navigator.mediaDevices?.getUserMedia) return toast('Camera needs an https:// address or localhost.');
  try {
    camera?.getTracks().forEach(t => t.stop());
    camera = await navigator.mediaDevices.getUserMedia({
      video: { ...(typeof deviceId === 'string' ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } }), width: { ideal: 1920 }, height: { ideal: 1080 } },
      audio: false
    });
    wide = typeof deviceId === 'string';
    $('lens').textContent = wide ? '0.5×' : '1×';
    video.srcObject = camera;
    await video.play();
    torchOn = false; $('torch').classList.remove('on');
    $('start').hidden = true; $('top').hidden = false; $('panel').hidden = false;
    keepAwake();
  } catch (e) {
    if (lensId) { lensId = null; return startCamera(); }
    toast('Camera failed: ' + e.name + '. Allow camera access and try again.');
  }
}
async function keepAwake() {
  try { wake = await navigator.wakeLock?.request('screen'); } catch (e) {}
}

$('lens').onclick = async () => {
  if (wide) { lensId = null; return startCamera(); }
  const list = await navigator.mediaDevices.enumerateDevices();
  const ultra = list.find(d => d.kind === 'videoinput' && /ultra ?wide/i.test(d.label));
  if (!ultra) return toast('This browser doesn’t offer the 0.5× camera.');
  lensId = ultra.deviceId;
  startCamera(lensId);
};

/* ---------- Drawing: the recording leaves out the overlay ---------- */
function resize() {
  if (state !== 'idle') return;
  const s = Math.min(devicePixelRatio || 1, 2);
  stage.width = Math.round(innerWidth * s / 2) * 2;
  stage.height = Math.round(innerHeight * s / 2) * 2;
}
function draw() {
  const W = stage.width, H = stage.height;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  if (video.videoWidth) {
    const k = Math.max(W / video.videoWidth, H / video.videoHeight);
    const w = video.videoWidth * k, h = video.videoHeight * k;
    ctx.drawImage(video, (W - w) / 2, (H - h) / 2, w, h);
  }
  record(); // runs before the overlay is drawn
  if (img) {
    const fit = Math.min(W / img.width, H / img.height) * 0.85;
    ctx.save();
    ctx.translate(W / 2 + view.x, H / 2 + view.y);
    ctx.rotate(view.rot);
    ctx.scale((opt.flip ? -fit : fit) * view.scale, fit * view.scale);
    ctx.globalAlpha = opt.blink && Date.now() % 1400 > 900 ? 0 : $('opacity').value / 100;
    ctx.drawImage(styled(img), -img.width / 2, -img.height / 2);
    ctx.restore();
  }
  extras();
  if (crop && $('show').hidden) { // guide on screen only, never recorded
    ctx.strokeStyle = '#8b5cf6';
    ctx.lineWidth = 4;
    ctx.strokeRect(crop.x, crop.y, crop.w, crop.h);
  }
  $('timer').textContent = clock();
  requestAnimationFrame(draw);
}

/* ---------- Reel mode: follow the drawing hand ---------- */
const small = document.createElement('canvas'), smallCtx = small.getContext('2d', { willReadFrequently: true });
let reel = 0, last, lastLook = 0, target, focus, zoom = 1, crop; // reel: 0 off, 1 right hand, -1 left hand

// Compares two small frames. The tip is taken as the moving part furthest up and away from the arm.
function findTip() {
  small.width = 96;
  small.height = Math.round(96 * stage.height / stage.width);
  smallCtx.drawImage(stage, 0, 0, small.width, small.height);
  const d = smallCtx.getImageData(0, 0, small.width, small.height).data;
  const gray = new Float32Array(d.length / 4), moved = [];
  for (let i = 0; i < gray.length; i++) {
    gray[i] = (d[i * 4] + d[i * 4 + 1] + d[i * 4 + 2]) / 3;
    if (last?.length === gray.length && Math.abs(gray[i] - last[i]) > 22)
      moved.push({ x: i % small.width, y: Math.floor(i / small.width) });
  }
  last = gray;
  // Too little is noise. Too much means the phone or the light changed.
  if (moved.length < gray.length * 0.003 || moved.length > gray.length * 0.35) return;
  moved.sort((a, b) => (a.x * reel + a.y) - (b.x * reel + b.y));
  const tip = moved.slice(0, Math.ceil(moved.length * 0.08));
  const k = stage.width / small.width;
  const x = tip.reduce((s, p) => s + p.x, 0) / tip.length * k;
  const y = tip.reduce((s, p) => s + p.y, 0) / tip.length * k;
  if (!target || Math.hypot(x - target.x, y - target.y) > stage.width * 0.05) target = { x, y };
}

function record() {
  const W = stage.width, H = stage.height;
  if (reel && video.videoWidth && Date.now() - lastLook > 150) { lastLook = Date.now(); findTip(); }
  const goal = reel && target && !mystery ? target : { x: W / 2, y: H / 2 };
  focus ||= { x: W / 2, y: H / 2 };
  focus.x += (goal.x - focus.x) * 0.06;
  focus.y += (goal.y - focus.y) * 0.06;
  zoom += ((reel && target && !mystery ? 2.2 : 1) - zoom) * 0.04;
  const w = Math.min(W, H * 9 / 16) / zoom, h = w * 16 / 9;
  crop = { w, h, x: Math.max(0, Math.min(W - w, focus.x - w / 2)), y: Math.max(0, Math.min(H - h, focus.y - h / 2)) };
  if (!video.videoWidth) return;
  const k = Math.max(W / video.videoWidth, H / video.videoHeight);
  const left = (W - video.videoWidth * k) / 2, top = (H - video.videoHeight * k) / 2;
  cleanCtx.drawImage(video, (crop.x - left) / k, (crop.y - top) / k, w / k, h / k, 0, 0, clean.width, clean.height);
}
$('reel').onclick = () => {
  reel = reel === 0 ? 1 : reel === 1 ? -1 : 0;
  target = last = null;
  $('reel').textContent = reel === 0 ? 'Follow off' : reel === 1 ? 'Right hand' : 'Left hand';
  $('reel').classList.toggle('on', reel !== 0);
};

/* ---------- Image import ---------- */
$('pick').onclick = () => $('file').click();
$('file').onchange = e => {
  const file = e.target.files[0];
  if (!file) return;
  const url = URL.createObjectURL(file), pic = new Image();
  pic.onload = () => { useImage(pic); URL.revokeObjectURL(url); };
  pic.onerror = () => toast('That image could not be opened. Use PNG or JPG.');
  pic.src = url;
  e.target.value = '';
};

function useImage(pic) {
  img = pic;
  resetView();
  newArt(pic);
  if (camera) $('start').hidden = true;
  else startCamera();
}
function loadFile(file) { // local copy, so the canvas can still read its pixels
  const url = URL.createObjectURL(file), pic = new Image();
  pic.onload = () => { useImage(pic); URL.revokeObjectURL(url); };
  pic.onerror = () => toast('That image could not be opened.');
  pic.src = url;
}

/* ---------- Home screen ---------- */
$('gallery').onclick = () => $('file').click();
$('home').onclick = () => {
  if (state !== 'idle') return toast('Stop recording first.');
  $('start').hidden = false;
  saveArt().then(showArts);
};
for (const name of ['Anime', 'Flowers', 'Animals', 'Portraits', 'Tattoo']) {
  const a = document.createElement('a');
  a.textContent = name;
  a.href = 'https://www.pinterest.com/search/pins/?q=' + encodeURIComponent(name + ' drawing outline');
  a.target = '_blank';
  a.rel = 'noopener';
  $('pins').append(a);
}
async function commons(params, width) {
  const url = 'https://commons.wikimedia.org/w/api.php?' + new URLSearchParams({
    action: 'query', format: 'json', origin: '*', prop: 'imageinfo', iiprop: 'url', iiurlwidth: width, ...params });
  const data = await (await fetch(url)).json();
  return Object.values(data.query?.pages || {}).filter(p => p.imageinfo?.[0].thumburl);
}
async function addRow(title, query) {
  const box = document.createElement('section'), strip = document.createElement('div');
  box.innerHTML = `<h2>${title}</h2>`;
  strip.className = 'strip';
  strip.textContent = 'Loading…';
  box.append(strip);
  $('rows').append(box);
  try {
    const pages = await commons({ generator: 'search', gsrnamespace: 6, gsrlimit: 24, gsrsearch: query + ' filetype:bitmap|drawing' }, 330);
    strip.textContent = pages.length ? '' : 'Nothing found.';
    for (const page of pages) {
      const thumb = new Image();
      thumb.src = page.imageinfo[0].thumburl;
      thumb.alt = page.title.replace('File:', '');
      thumb.loading = 'lazy';
      thumb.onclick = async () => {
        toast('Loading picture…');
        try {
          const [full] = await commons({ pageids: page.pageid }, 1280);
          loadFile(await (await fetch(full.imageinfo[0].thumburl)).blob());
        } catch (e) { toast('Download failed. Check your internet.'); }
      };
      strip.append(thumb);
    }
  } catch (e) { strip.textContent = 'Needs internet. Reopen to retry.'; }
}
addRow('Flowers', 'flower line drawing');
addRow('Animals', 'animal line art coloring');
addRow('Birds', 'bird drawing illustration');
addRow('Cartoons', 'cartoon line drawing');

/* ---------- Move, zoom, rotate ---------- */
const fingers = new Map();
const scaleBy = f => view.scale = Math.min(10, Math.max(0.1, view.scale * f));
const resetView = () => view = { x: 0, y: 0, scale: 1, rot: 0 };
stage.onpointerdown = e => {
  stage.setPointerCapture(e.pointerId);
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
};
stage.onpointerup = stage.onpointercancel = e => fingers.delete(e.pointerId);
stage.onpointermove = e => {
  if (!fingers.has(e.pointerId)) return;
  const before = [...fingers.values()].slice(0, 2);
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (window.isAligning?.() || marking || locked || !img || !$('show').hidden) return;
  const after = [...fingers.values()].slice(0, 2);
  const px = stage.width / innerWidth;
  const mid = p => ({ x: p.reduce((a, q) => a + q.x, 0) / p.length, y: p.reduce((a, q) => a + q.y, 0) / p.length });
  view.x += (mid(after).x - mid(before).x) * px;
  view.y += (mid(after).y - mid(before).y) * px;
  if (after.length === 2) {
    const dx = p => p[1].x - p[0].x, dy = p => p[1].y - p[0].y;
    const d0 = Math.hypot(dx(before), dy(before));
    if (d0) scaleBy(Math.hypot(dx(after), dy(after)) / d0);
    view.rot += Math.atan2(dy(after), dx(after)) - Math.atan2(dy(before), dx(before));
  }
};
$('opacity').oninput = () => $('pct').textContent = $('opacity').value + '%';
$('in').onclick = () => scaleBy(1.1);
$('out').onclick = () => scaleBy(1 / 1.1);
$('rotate').onclick = () => view.rot += Math.PI / 12;
$('reset').onclick = resetView;
$('lock').onclick = () => {
  locked = !locked;
  $('lock').classList.toggle('on', locked);
  $('lock').textContent = locked ? 'Locked' : 'Lock';
  ['pick', 'in', 'out', 'rotate', 'reset'].forEach(id => $(id).disabled = locked);
};

/* ---------- Flashlight, fullscreen ---------- */
$('torch').onclick = async () => {
  const track = camera.getVideoTracks()[0];
  if (!track.getCapabilities?.().torch) return toast('This browser can’t control the light. Turn it on in Control Center.');
  try {
    await track.applyConstraints({ advanced: [{ torch: !torchOn }] });
    torchOn = !torchOn;
    $('torch').classList.toggle('on', torchOn);
  } catch (e) { toast('The light could not be switched.'); }
};
$('hide').onclick = () => { $('top').hidden = $('panel').hidden = true; $('show').hidden = false; };
$('show').onclick = () => { $('top').hidden = $('panel').hidden = false; $('show').hidden = true; };

/* ---------- Recording ---------- */
function clock() {
  const s = Math.floor((elapsed + (state === 'recording' ? Date.now() - since : 0)) / 1000);
  return [Math.floor(s / 60), s % 60].map(n => String(n).padStart(2, '0')).join(':');
}
function makeRecorder(canvas) {
  const type = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(canvas.captureStream(30), { mimeType: type, videoBitsPerSecond: 6000000 });
  const chunks = [];
  rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  rec.done = new Promise(ok => rec.onstop = () => {
    const mime = type.split(';')[0];
    ok(new File(chunks, `tracex-${Date.now()}.${mime.split('/')[1]}`, { type: mime }));
  });
  return rec;
}
function grabFrame() {
  if (state === 'recording') clean.toBlob(b => b && frames.push(Object.assign(b, { stage: stageNo })), 'image/jpeg', 0.7);
}
// Long sessions: keep every second frame and capture half as often. Caps the Reel at about 40 seconds.
function startGrabbing() {
  clearInterval(grabber);
  grabber = setInterval(() => {
    grabFrame();
    if (frames.length >= 1200) {
      frames = frames.filter((_, i) => i % 2 === 0);
      every *= 2;
      startGrabbing();
    }
  }, every);
}
function setState(next) {
  state = next;
  $('rec').textContent = { idle: 'Record', recording: 'Pause', paused: 'Resume', saving: 'Working…' }[next];
  $('rec').disabled = next === 'saving';
  $('stop').disabled = next === 'idle' || next === 'saving';
  $('mode').disabled = $('lens').disabled = next !== 'idle';
  $('timer').classList.toggle('live', next === 'recording');
}
function pause() {
  elapsed += Date.now() - since;
  recorder?.pause();
  setState('paused');
}
$('mode').onclick = () => { // Timelapse -> Mystery -> Normal
  if (mystery) { mystery = false; timelapse = false; }
  else if (timelapse) mystery = true;
  else timelapse = true;
  $('mode').textContent = mystery ? 'Mystery' : timelapse ? 'Timelapse' : 'Normal';
  $('mode').classList.toggle('on', timelapse);
};
$('length').onclick = () => {
  seconds = seconds === 40 ? 30 : seconds + 5;
  $('length').textContent = seconds + 's';
};
$('rec').onclick = () => {
  if (state === 'recording') return pause();
  if (state === 'paused') { recorder?.resume(); since = Date.now(); return setState('recording'); }
  if (!window.MediaRecorder || !stage.captureStream) return toast('Recording is not supported in this browser.');
  elapsed = 0; since = Date.now(); frames = []; recorder = null;
  setState('recording');
  if (timelapse) { every = 500; if (mystery) zoom = 1; grabFrame(); startGrabbing(); }
  else { recorder = makeRecorder(clean); recorder.start(1000); }
};
$('stop').onclick = async () => {
  if (state === 'recording') elapsed += Date.now() - since;
  setState('saving');
  clearInterval(grabber);
  try {
    if (recorder) { recorder.stop(); videoFile = await recorder.done; }
    else videoFile = await (mystery ? buildMystery() : buildTimelapse());
    $('preview').src = URL.createObjectURL(videoFile);
    $('save').hidden = false;
  } catch (e) { toast('Could not make the video: ' + e.message); }
  setState('idle');
  resize();
};
async function buildTimelapse() {
  if (!frames.length) throw new Error('no frames captured');
  toast('Building timelapse. Keep TraceX open.');
  const out = document.createElement('canvas'), o = out.getContext('2d');
  out.width = clean.width; out.height = clean.height;
  const rec = makeRecorder(out);
  const hold = Math.max(1000 / 15, 3000 / frames.length); // at least 3 seconds long
  for (let i = 0; i < frames.length; i++) {
    const bmp = await createImageBitmap(frames[i]);
    o.drawImage(bmp, 0, 0, out.width, out.height);
    if (i === 0) rec.start();
    await new Promise(r => setTimeout(r, hold));
    $('rec').textContent = Math.round((i + 1) / frames.length * 100) + '%';
    bmp.close();
  }
  await new Promise(r => setTimeout(r, 500));
  rec.stop();
  frames = [];
  return rec.done;
}

/* ---------- Save to Photos ---------- */
$('share').onclick = async () => {
  const data = { files: [videoFile] };
  if (navigator.canShare?.(data)) {
    try { await navigator.share(data); } catch (e) { if (e.name !== 'AbortError') toast('Sharing failed. Tap Save video again.'); }
  } else {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(videoFile);
    a.download = videoFile.name;
    a.click();
  }
};
$('close').onclick = () => {
  if (confirm('Close this video? Unsaved videos are lost.')) {
    $('save').hidden = true;
    URL.revokeObjectURL($('preview').src);
    $('preview').removeAttribute('src');
    videoFile = null;
  }
};

/* ---------- App lifecycle ---------- */
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (state === 'recording') pause(); }
  else if (camera) {
    if (camera.getVideoTracks()[0].readyState === 'ended' || video.paused) startCamera();
    keepAwake();
  }
});
$('startBtn').onclick = startCamera;
addEventListener('resize', resize);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
resize();
addEventListener('DOMContentLoaded', draw); // wait until every script has loaded

/* ---------- My artworks: saved on this phone only ---------- */
let art, dbReady;
function db(mode, action) {
  dbReady ||= new Promise((ok, no) => {
    const open = indexedDB.open('tracex', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('arts', { keyPath: 'id' });
    open.onsuccess = () => ok(open.result);
    open.onerror = () => no(open.error);
  });
  return dbReady.then(d => new Promise((ok, no) => {
    const tx = d.transaction('arts', mode), req = action(tx.objectStore('arts'));
    tx.oncomplete = () => ok(req.result);
    tx.onerror = tx.onabort = () => no(tx.error);
  }));
}
const duration = ms => new Date(ms).toISOString().slice(11, 19);
function shrink(source, max, type) {
  const c = document.createElement('canvas'), k = Math.min(1, max / Math.max(source.width, source.height));
  c.width = source.width * k;
  c.height = source.height * k;
  c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
  return c.toDataURL(type, 0.8);
}
function newArt(pic) {
  art = { id: Date.now(), ref: shrink(pic, 1600, 'image/png'), shot: shrink(pic, 400, 'image/png'), time: 0 };
  saveArt();
}
async function saveArt() {
  if (!art) return;
  art.view = { ...view };
  art.opacity = $('opacity').value;
  try { await db('readwrite', s => s.put(art)); }
  catch (e) { toast('Could not save this artwork. Phone storage may be full.'); }
}
function resume(saved) {
  const pic = new Image();
  pic.onload = () => {
    art = saved;
    img = pic;
    view = { ...saved.view };
    $('opacity').value = saved.opacity;
    $('pct').textContent = saved.opacity + '%';
    if (camera) $('start').hidden = true;
    else startCamera();
  };
  pic.src = saved.ref;
}
async function showArts() {
  let list = [];
  try { list = await db('readonly', s => s.getAll()); } catch (e) {}
  $('arts').textContent = list.length ? '' : 'Your drawings will appear here.';
  for (const saved of list.reverse()) {
    const card = document.createElement('div'), pic = new Image(), label = document.createElement('p');
    const go = document.createElement('button'), del = document.createElement('button');
    card.className = 'card';
    pic.src = saved.shot;
    label.textContent = duration(saved.time);
    go.textContent = 'Continue';
    go.className = 'primary';
    go.onclick = () => resume(saved);
    del.textContent = 'Delete';
    del.onclick = async () => {
      if (!confirm('Delete this artwork?')) return;
      if (art?.id === saved.id) art = img = null;
      await db('readwrite', s => s.delete(saved.id));
      showArts();
    };
    card.append(pic, label, go, del);
    $('arts').append(card);
  }
}
// Counts time only while you are on the drawing screen.
setInterval(() => {
  if (!art || !camera || document.hidden || !$('start').hidden || !$('save').hidden) return;
  art.time += 1000;
  $('spent').textContent = 'Drawing time ' + duration(art.time);
  if (art.time % 5000 === 0) {
    if (video.videoWidth) art.shot = shrink(clean, 480, 'image/jpeg');
    saveArt();
  }
}, 1000);
document.addEventListener('visibilitychange', () => { if (document.hidden) saveArt(); });
showArts();
