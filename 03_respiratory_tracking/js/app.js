import { runPipeline, lk1d, FS } from './dsp.js';

const VISION = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const POSE_MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
const FACE_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';
const WORK_W = 320;        // lebar frame kerja untuk Metode A
const KEEP_SEC = 45;       // lama buffer sampel
const STAGE_NAMES = ['mentah', 'detrend + haluskan', 'band-pass 0,1–0,7 Hz'];

const $ = id => document.getElementById(id);
const video = $('cam'), ovl = $('ovl'), octx = ovl.getContext('2d');
const work = document.createElement('canvas'), wctx = work.getContext('2d', { willReadFrequently: true });

const S = {
  method: 'A', stage: 2, running: false, vw: 640, vh: 480, ww: WORK_W, wh: 240,
  buf: { A: { t: [], v: [] }, B: { t: [], v: [] } },
  pose: null, face: null, lastTs: 0, lastVT: -1,
  // metode A
  faceBox: null, faceTries: 0, rois: null, prev: [null, null], pos: 0, sep: 1,
  // estimasi
  lastPipe: 0, lastBpmUpdate: 0, bpmEma: null, bpmHist: [], pipe: null,
  test: null, results: [],
};

const setStatus = (m, cls = '') => { const e = $('status'); e.textContent = m; e.className = 'status ' + cls; };

// ---------------- UI ----------------
function setMethod(m) {
  S.method = m;
  $('mA').classList.toggle('on', m === 'A'); $('mB').classList.toggle('on', m === 'B');
  $('optA').style.display = $('roiCtl').style.display = m === 'A' ? '' : 'none';
  S.pipe = null; S.bpmEma = null; S.bpmHist = [];
  $('bpm').textContent = $('bpm2').textContent = $('conf').textContent = '--';
  if (m === 'A') { S.prev = [null, null]; }
}
function setStage(s) {
  S.stage = s; $('stageName').textContent = STAGE_NAMES[s];
  document.querySelectorAll('[data-stage]').forEach(b => b.classList.toggle('on', +b.dataset.stage === s));
  S.bpmEma = null; S.bpmHist = [];
}
function resetSignal() {
  S.buf[S.method] = { t: [], v: [] }; S.pos = 0; S.prev = [null, null]; S.pipe = null; S.bpmEma = null; S.bpmHist = [];
}
$('mA').onclick = () => setMethod('A'); $('mB').onclick = () => setMethod('B');
document.querySelectorAll('[data-stage]').forEach(b => b.onclick = () => setStage(+b.dataset.stage));
$('btnReset').onclick = resetSignal;
$('sSpread').oninput = $('sVert').oninput = () => { computeROIs(); resetSignal(); };
$('btnFace').onclick = () => { S.faceBox = null; S.faceTries = 0; S.rois = null; resetSignal(); };
setMethod('A'); setStage(2);

// ---------------- kamera & model ----------------
$('btnStart').onclick = async () => {
  $('btnStart').disabled = true;
  try {
    setStatus('Meminta izin kamera…');
    const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' }, audio: false });
    video.srcObject = stream; await video.play();
    S.vw = video.videoWidth; S.vh = video.videoHeight;
    ovl.width = S.vw; ovl.height = S.vh;
    S.ww = WORK_W; S.wh = Math.round(WORK_W * S.vh / S.vw); work.width = S.ww; work.height = S.wh;
    $('ph').style.display = 'none';
  } catch (e) {
    setStatus('Kamera tidak bisa dibuka: ' + e.message + ' (pastikan HTTPS & izin kamera diberikan)', 'bad');
    $('btnStart').disabled = false; return;
  }
  try {
    setStatus('Memuat model MediaPipe (sekali saja)…');
    const mp = await import(VISION + '/vision_bundle.mjs');
    const fileset = await mp.FilesetResolver.forVisionTasks(VISION + '/wasm');
    try {
      S.pose = await mp.PoseLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetPath: POSE_MODEL, delegate: 'GPU' }, runningMode: 'VIDEO', numPoses: 1 });
    } catch {
      S.pose = await mp.PoseLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetPath: POSE_MODEL, delegate: 'CPU' }, runningMode: 'VIDEO', numPoses: 1 });
    }
    S.face = await mp.FaceDetector.createFromOptions(fileset, { baseOptions: { modelAssetPath: FACE_MODEL, delegate: 'CPU' }, runningMode: 'VIDEO' });
  } catch (e) {
    setStatus('Model gagal dimuat (' + e.message + '). Metode A tetap jalan dengan ROI manual; Metode B tidak tersedia.', 'bad');
  }
  S.running = true; $('btnReset').disabled = false; $('btnTest').disabled = false; $('btnCsv').disabled = false; $('btnPng').disabled = false;
  setStatus('Berjalan.', 'ok');
  requestAnimationFrame(loop);
};

// ---------------- loop utama ----------------
function loop() {
  if (!S.running) return;
  if (video.readyState >= 2 && video.currentTime !== S.lastVT) {
    S.lastVT = video.currentTime;
    try { processFrame(performance.now() / 1000); } catch (e) { console.error(e); }
  }
  requestAnimationFrame(loop);
}

function pushSample(t, v) {
  const b = S.buf[S.method]; b.t.push(t); b.v.push(v);
  while (b.t.length && t - b.t[0] > KEEP_SEC) { b.t.shift(); b.v.shift(); }
}

function processFrame(t) {
  octx.clearRect(0, 0, S.vw, S.vh);
  const tms = Math.max(S.lastTs + 1, Math.round(t * 1000)); S.lastTs = tms;
  let msg = null;

  if (S.method === 'A') msg = stepClassic(t, tms);
  else msg = stepPose(t, tms);

  // estimasi tiap 200 ms
  if (t - S.lastPipe > 0.2) { S.lastPipe = t; estimate(t, msg); }
  drawPlots();
}

// ---------------- Metode A: Lucas-Kanade 1D pada dua ROI bahu ----------------
function computeROIs() {
  if (!S.faceBox) return;
  const f = S.faceBox, spread = +$('sSpread').value, vOff = +$('sVert').value;
  const rw = Math.max(16, Math.round(0.8 * f.w)), rh = rw;
  const cx = f.x + f.w / 2, cy = f.y + f.h + vOff * f.w;
  const mk = x => ({ x: Math.round(Math.min(S.ww - rw, Math.max(0, x - rw / 2))), y: Math.round(Math.min(S.wh - rh, Math.max(0, cy - rh / 2))), w: rw, h: rh });
  S.rois = [mk(cx - spread * f.w), mk(cx + spread * f.w)];
  S.sep = Math.max(1, S.rois[1].x - S.rois[0].x);
  S.prev = [null, null];
}

function roiGray(img, r, blur, eq) {
  const { w, h } = r, g = new Float32Array(w * h), d = img.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = ((r.y + y) * img.width + (r.x + x)) * 4;
    g[y * w + x] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  }
  let out = g;
  if (eq) {                                   // ekualisasi histogram
    const hist = new Float32Array(256); g.forEach(v => hist[v | 0]++);
    for (let i = 1; i < 256; i++) hist[i] += hist[i - 1];
    const n = g.length; out = g.map(v => 255 * hist[v | 0] / n);
  }
  if (blur) {                                 // blur kotak 3x3
    const b = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, c = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < h && xx >= 0 && xx < w) { s += out[yy * w + xx]; c++; }
      }
      b[y * w + x] = s / c;
    }
    out = b;
  }
  // normalisasi cahaya: rata-rata 0, simpangan baku 1 (tahan auto-exposure)
  let m = 0; out.forEach(v => m += v); m /= out.length;
  let s = 0; out.forEach(v => s += (v - m) ** 2); s = Math.sqrt(s / out.length) || 1;
  return out.map(v => (v - m) / s);
}

function stepClassic(t, tms) {
  wctx.drawImage(video, 0, 0, S.ww, S.wh);
  // cari wajah untuk menentukan ROI otomatis
  if (!S.faceBox) {
    if (S.face && S.faceTries < 45) {
      S.faceTries++;
      const det = S.face.detectForVideo(video, tms).detections?.[0];
      if (det) {
        const b = det.boundingBox, k = S.ww / S.vw;
        S.faceBox = { x: b.originX * k, y: b.originY * k, w: b.width * k, h: b.height * k };
        computeROIs();
      }
    } else {                                   // cadangan: ROI standar
      S.faceBox = { x: S.ww * 0.39, y: S.wh * 0.18, w: S.ww * 0.22, h: S.ww * 0.26 };
      computeROIs();
      return 'Wajah tidak terdeteksi: memakai ROI standar, geser slider bila perlu.';
    }
    return 'Mencari wajah untuk menempatkan ROI bahu…';
  }
  const img = wctx.getImageData(0, 0, S.ww, S.wh);
  const blur = $('optBlur').checked, eq = $('optEq').checked;
  const k = S.vw / S.ww; let sum = 0, n = 0;
  S.rois.forEach((r, i) => {
    const cur = roiGray(img, r, blur, eq);
    if (S.prev[i]) {
      const { dy, ok } = lk1d(S.prev[i], cur, r.w, r.h);
      if (ok && Math.abs(dy) < 3) { sum += dy; n++; }   // gerak > 3 px/frame dianggap bukan napas
    }
    S.prev[i] = cur;
    octx.strokeStyle = '#3ddc97'; octx.lineWidth = 3; octx.strokeRect(r.x * k, r.y * k, r.w * k, r.h * k);
  });
  if (n === 0) return S.buf.A.t.length ? null : 'Mengumpulkan data…';
  S.pos += sum / n;                          // integrasi pergeseran per-frame → posisi (piksel, +bawah)
  pushSample(t, -S.pos / S.sep);             // naik = positif, dinormalisasi lebar antar-ROI
  return null;
}

// ---------------- Metode B: MediaPipe Pose, titik 11 & 12 ----------------
function stepPose(t, tms) {
  if (!S.pose) return 'Model pose belum termuat.';
  const res = S.pose.detectForVideo(video, tms);
  const lm = res.landmarks?.[0];
  if (!lm) return 'Tubuh tidak terdeteksi — mundur sedikit, pastikan bahu terlihat.';
  const L = lm[11], R = lm[12];
  const k = Math.min(L.visibility ?? 1, R.visibility ?? 1);
  octx.strokeStyle = '#5aa9ff'; octx.fillStyle = '#5aa9ff'; octx.lineWidth = 3;
  octx.beginPath(); octx.moveTo(L.x * S.vw, L.y * S.vh); octx.lineTo(R.x * S.vw, R.y * S.vh); octx.stroke();
  [L, R].forEach(p => { octx.beginPath(); octx.arc(p.x * S.vw, p.y * S.vh, 7, 0, 7); octx.fill(); });
  if (k < 0.5) return 'Bahu kurang terlihat (visibility rendah).';
  const widthPx = Math.hypot((L.x - R.x) * S.vw, (L.y - R.y) * S.vh) || 1;
  const yPx = (L.y + R.y) / 2 * S.vh;
  pushSample(t, -yPx / widthPx);             // naik = positif, dinormalisasi lebar bahu
  return null;
}

// ---------------- estimasi laju napas ----------------
function estimate(t, msg) {
  const b = S.buf[S.method];
  const p = runPipeline(b.t, b.v, { stage: S.stage });
  S.pipe = p;
  if (!p) { setStatus(msg || 'Mengumpulkan data…'); return; }
  if (p.waiting) { setStatus((msg ? msg + ' ' : '') + `Mengumpulkan data… ${p.have.toFixed(0)}/${p.need} detik`); return; }
  if (t - S.lastBpmUpdate >= 1) {              // angka diperbarui tiap 1 detik
    S.lastBpmUpdate = t;
    S.bpmEma = S.bpmEma == null ? p.bpmFFT : 0.6 * S.bpmEma + 0.4 * p.bpmFFT;
    S.bpmHist.push(p.bpmFFT); if (S.bpmHist.length > 30) S.bpmHist.shift();
    $('bpm').textContent = S.bpmEma.toFixed(1);
    $('bpm2').textContent = p.bpmPeaks ? p.bpmPeaks.toFixed(1) : '--';
    $('conf').textContent = (p.conf * 100).toFixed(0) + '%';
  }
  if (msg) setStatus(msg, 'bad');
  else if (p.conf < 0.3) setStatus('Sinyal lemah/terganggu gerakan — diam sejenak, angka mungkin kurang akurat.');
  else setStatus('Sinyal baik.', 'ok');
  if (S.test) tickTest(t);
}

// ---------------- gambar grafik ----------------
function drawSignal(ctx, x0, y0, w, h, p, { color = '#3ddc97', ghost = null, title = '' } = {}) {
  ctx.fillStyle = '#0b0f14'; ctx.fillRect(x0, y0, w, h);
  ctx.strokeStyle = '#26303b'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x0, y0 + h / 2); ctx.lineTo(x0 + w, y0 + h / 2); ctx.stroke();
  if (title) { ctx.fillStyle = '#8b98a5'; ctx.font = '13px system-ui'; ctx.fillText(title, x0 + 8, y0 + 16); }
  if (!p || p.waiting) { ctx.fillStyle = '#8b98a5'; ctx.font = '14px system-ui'; ctx.fillText('mengumpulkan data…', x0 + w / 2 - 70, y0 + h / 2 - 8); return; }
  const line = (arr, col, lw) => {
    let mx = 1e-9; arr.forEach(v => mx = Math.max(mx, Math.abs(v)));
    ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath();
    arr.forEach((v, i) => { const X = x0 + i / (arr.length - 1) * w, Y = y0 + h / 2 - (v / mx) * (h / 2 - 12); i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); });
    ctx.stroke();
  };
  if (ghost) line(ghost, '#3a4552', 1);
  line(p.sig, color, 2);
  ctx.fillStyle = '#ffb454';
  p.peaks.forEach(i => { const X = x0 + i / (p.sig.length - 1) * w; ctx.beginPath(); ctx.arc(X, y0 + 8 + 14, 3.5, 0, 7); ctx.fill(); });
}
function drawPlots() {
  const c = $('plot'), ctx = c.getContext('2d');
  const p = S.pipe;
  drawSignal(ctx, 0, 0, c.width, c.height, p, { ghost: S.stage > 0 && p && !p.waiting ? p.raw : null });
  // spektrum
  const sc = $('spec'), sx = sc.getContext('2d'); sx.fillStyle = '#0b0f14'; sx.fillRect(0, 0, sc.width, sc.height);
  if (p && !p.waiting) {
    const mx = Math.max(...p.power) || 1; sx.strokeStyle = '#5aa9ff'; sx.lineWidth = 2; sx.beginPath();
    p.power.forEach((v, i) => { const X = i / (p.power.length - 1) * sc.width, Y = sc.height - 6 - v / mx * (sc.height - 14); i ? sx.lineTo(X, Y) : sx.moveTo(X, Y); });
    sx.stroke();
    const X = (p.bpmFFT / 60 - 0.1) / 0.6 * sc.width; sx.strokeStyle = '#3ddc97'; sx.beginPath(); sx.moveTo(X, 0); sx.lineTo(X, sc.height); sx.stroke();
  }
}

// ---------------- uji mandiri 60 detik ----------------
$('btnTest').onclick = () => {
  if (S.test) return;
  S.test = { start: performance.now() / 1000, method: S.method, stage: S.stage };
  S.bpmHist = []; $('btnTest').disabled = true; $('testForm').style.display = 'none';
};
function tickTest(t) {
  const left = 60 - (t - S.test.start);
  if (left > 0) { $('testMsg').textContent = `Uji berjalan: hitung napasmu… sisa ${left.toFixed(0)} detik`; return; }
  const p = S.pipe, hist = S.bpmHist.slice(-10);
  S.test.fft = hist.length ? hist.reduce((a, b) => a + b, 0) / hist.length : NaN;
  S.test.peaks = p?.bpmPeaks ?? NaN;
  S.test.done = true; const done = S.test; S.pendingTest = done; S.test = null;
  $('testMsg').textContent = `Selesai. App (FFT) = ${done.fft.toFixed(1)} napas/menit. Masukkan hitungan manualmu.`;
  $('testForm').style.display = ''; $('btnTest').disabled = false;
}
$('btnAdd').onclick = () => {
  const d = S.pendingTest, man = +$('manual').value; if (!d || !man) return;
  const err = d.fft - man;
  S.results.push({ m: d.method === 'A' ? 'A klasik' : 'B pose', pre: d.stage, spd: $('speed').value, man, fft: d.fft, pk: d.peaks, err });
  $('tbody').innerHTML = S.results.map(r => `<tr><td>${r.m}</td><td>${r.pre}</td><td>${r.spd}</td><td>${r.man}</td><td>${r.fft.toFixed(1)}</td><td>${isNaN(r.pk) ? '-' : r.pk.toFixed(1)}</td><td>${r.err >= 0 ? '+' : ''}${r.err.toFixed(1)} (${(100 * Math.abs(r.err) / r.man).toFixed(0)}%)</td></tr>`).join('');
  $('tbl').style.display = ''; $('testForm').style.display = 'none'; S.pendingTest = null;
};
$('btnMd').onclick = () => {
  const rows = S.results.map(r => `| ${r.m} | ${r.pre} | ${r.spd} | ${r.man} | ${r.fft.toFixed(1)} | ${isNaN(r.pk) ? '-' : r.pk.toFixed(1)} | ${r.err >= 0 ? '+' : ''}${r.err.toFixed(1)} |`);
  const md = '| Metode | Preproc | Kecepatan | Manual | App FFT | App puncak | Galat |\n|---|---|---|---|---|---|---|\n' + rows.join('\n');
  navigator.clipboard?.writeText(md); $('btnMd').textContent = 'Tersalin ✓'; setTimeout(() => $('btnMd').textContent = 'Salin tabel (Markdown)', 1500);
};

// ---------------- ekspor ----------------
function download(name, blob) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); }
$('btnCsv').onclick = () => {
  const b = S.buf[S.method]; if (!b.t.length) return;
  download(`sinyal_metode${S.method}.csv`, new Blob(['t_detik,posisi_vertikal\n' + b.t.map((t, i) => `${(t - b.t[0]).toFixed(4)},${b.v[i].toFixed(6)}`).join('\n')], { type: 'text/csv' }));
};
$('btnPng').onclick = () => {
  const b = S.buf[S.method], ps = [0, 1, 2].map(s => runPipeline(b.t, b.v, { stage: s }));
  if (!ps[0] || ps[0].waiting) { alert('Data belum cukup (butuh ≥12 detik).'); return; }
  const c = document.createElement('canvas'); c.width = 1000; c.height = 3 * 180 + 30; const x = c.getContext('2d');
  x.fillStyle = '#0f1419'; x.fillRect(0, 0, c.width, c.height);
  ps.forEach((p, i) => drawSignal(x, 0, 30 + i * 180, 1000, 170, p, {
    title: `Metode ${S.method} · ${STAGE_NAMES[i]} → FFT ${p.bpmFFT.toFixed(1)} · puncak ${p.bpmPeaks ? p.bpmPeaks.toFixed(1) : '-'} napas/menit`,
  }));
  c.toBlob(bl => download(`sebelum_sesudah_metode${S.method}.png`, bl));
};
