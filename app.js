const $ = id => document.getElementById(id);
const video = $('video'), stage = $('stage'), ctx = stage.getContext('2d');
const clean = document.createElement('canvas'), cleanCtx = clean.getContext('2d'); // recorded: camera only
let camera, img, locked = false, torchOn = false;
let view = { x: 0, y: 0, scale: 1, rot: 0 };
let recorder, state = 'idle', timelapse = false, frames = [], grabber;
let elapsed = 0, since = 0, videoFile, wake;

function toast(msg) {
  $('toast').textContent = msg;
  $('toast').classList.add('on');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => $('toast').classList.remove('on'), 3500);
}

/* ---------- Camera ---------- */
let wide = false;
async function startCamera(deviceId) {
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
    toast('Camera failed: ' + e.name + '. Allow camera access and try again.');
  }
}
async function keepAwake() {
  try { wake = await navigator.wakeLock?.request('screen'); } catch (e) {}
}

$('lens').onclick = async () => {
  if (wide) return startCamera();
  const list = await navigator.mediaDevices.enumerateDevices();
  const ultra = list.find(d => d.kind === 'videoinput' && /ultra ?wide/i.test(d.label));
  if (!ultra) return toast('This browser doesn’t offer the 0.5× camera.');
  startCamera(ultra.deviceId);
};

/* ---------- Drawing: the recording leaves out the overlay ---------- */
function resize() {
  if (state !== 'idle') return;
  const s = Math.min(devicePixelRatio || 1, 2);
  stage.width = Math.round(innerWidth * s / 2) * 2;
  stage.height = Math.round(innerHeight * s / 2) * 2;
  clean.width = stage.width;
  clean.height = stage.height;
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
  cleanCtx.drawImage(stage, 0, 0); // copy before the overlay is drawn
  if (img) {
    const fit = Math.min(W / img.width, H / img.height) * 0.85;
    ctx.save();
    ctx.translate(W / 2 + view.x, H / 2 + view.y);
    ctx.rotate(view.rot);
    ctx.scale(fit * view.scale, fit * view.scale);
    ctx.globalAlpha = $('opacity').value / 100;
    ctx.drawImage(img, -img.width / 2, -img.height / 2);
    ctx.restore();
  }
  $('timer').textContent = clock();
  requestAnimationFrame(draw);
}

/* ---------- Image import ---------- */
$('pick').onclick = () => $('file').click();
$('file').onchange = e => {
  const file = e.target.files[0];
  if (!file) return;
  const url = URL.createObjectURL(file), pic = new Image();
  pic.onload = () => { img = pic; resetView(); URL.revokeObjectURL(url); };
  pic.onerror = () => toast('That image could not be opened. Use PNG or JPG.');
  pic.src = url;
  e.target.value = '';
};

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
  if (locked || !img) return;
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
  if (state === 'recording') clean.toBlob(b => b && frames.push(b), 'image/jpeg', 0.7);
}
function setState(next) {
  state = next;
  $('rec').textContent = { idle: 'Record', recording: 'Pause', paused: 'Resume', saving: 'Working…' }[next];
  $('rec').disabled = next === 'saving';
  $('stop').disabled = next === 'idle' || next === 'saving';
  $('mode').disabled = next !== 'idle';
  $('timer').classList.toggle('live', next === 'recording');
}
function pause() {
  elapsed += Date.now() - since;
  recorder?.pause();
  setState('paused');
}
$('mode').onclick = () => {
  timelapse = !timelapse;
  $('mode').textContent = timelapse ? 'Timelapse' : 'Normal';
  $('mode').classList.toggle('on', timelapse);
};
$('rec').onclick = () => {
  if (state === 'recording') return pause();
  if (state === 'paused') { recorder?.resume(); since = Date.now(); return setState('recording'); }
  if (!window.MediaRecorder || !stage.captureStream) return toast('Recording is not supported in this browser.');
  elapsed = 0; since = Date.now(); frames = []; recorder = null;
  setState('recording');
  if (timelapse) { grabFrame(); grabber = setInterval(grabFrame, 1000); }
  else { recorder = makeRecorder(clean); recorder.start(1000); }
};
$('stop').onclick = async () => {
  if (state === 'recording') elapsed += Date.now() - since;
  setState('saving');
  clearInterval(grabber);
  try {
    if (recorder) { recorder.stop(); videoFile = await recorder.done; }
    else videoFile = await buildTimelapse();
    $('save').hidden = false;
  } catch (e) { toast('Could not make the video: ' + e.message); }
  setState('idle');
  resize();
};
async function buildTimelapse() {
  if (!frames.length) throw new Error('no frames captured');
  toast('Building timelapse. Keep TraceX open.');
  const out = document.createElement('canvas'), o = out.getContext('2d');
  out.width = stage.width; out.height = stage.height;
  const rec = makeRecorder(out);
  for (let i = 0; i < frames.length; i++) {
    const bmp = await createImageBitmap(frames[i]);
    o.drawImage(bmp, 0, 0, out.width, out.height);
    if (i === 0) rec.start();
    await new Promise(r => setTimeout(r, 33));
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
  if (confirm('Close this video? Unsaved videos are lost.')) { $('save').hidden = true; videoFile = null; }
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
draw();
