// dsp.js — pemrosesan sinyal napas (murni, tanpa DOM, bisa diuji di Node)
export const FS = 10;          // laju sampel seragam setelah resampling (Hz)
export const BAND = [0.1, 0.7]; // pita napas (Hz) = 6–42 napas/menit

// ---------- Lucas-Kanade 1 dimensi (vertikal) pada satu ROI ----------
// Asumsi brightness constancy: It = -Iy * d  =>  d = -Σ(Iy*It) / Σ(Iy²)
// d > 0 berarti isi ROI bergeser ke BAWAH (koordinat gambar).
export function lk1d(prev, cur, w, h) {
  let num = 0, den = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const iy = ((cur[i + w] + prev[i + w]) - (cur[i - w] + prev[i - w])) * 0.25;
      const it = cur[i] - prev[i];
      num += iy * it;
      den += iy * iy;
    }
  }
  if (den < 1e-6 * w * h) return { dy: 0, ok: false };
  return { dy: -num / den, ok: true };
}

// ---------- utilitas dasar ----------
const mean = a => a.reduce((s, v) => s + v, 0) / a.length;
const std = a => { const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length); };
const median = a => { const b = Array.from(a).sort((p, q) => p - q); return b[b.length >> 1]; };

// Resampling linear ke grid waktu seragam (stempel waktu asli tidak seragam)
export function resample(ts, vs, fs, t0, t1) {
  const n = Math.floor((t1 - t0) * fs) + 1;
  const out = new Float32Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const t = t0 + i / fs;
    while (j < ts.length - 2 && ts[j + 1] < t) j++;
    const a = ts[j], b = ts[j + 1];
    const w = b > a ? Math.min(1, Math.max(0, (t - a) / (b - a))) : 0;
    out[i] = vs[j] * (1 - w) + vs[j + 1] * w;
  }
  return out;
}

// Buang lonjakan: selisih antar-sampel yang jauh melebihi normal dipotong
// (gerak badan mendadak = loncatan, bukan napas)
export function despike(x, k = 6) {
  const d = new Float32Array(x.length - 1);
  for (let i = 1; i < x.length; i++) d[i - 1] = x[i] - x[i - 1];
  const thr = k * (median(d.map(Math.abs)) + 1e-9);
  const out = new Float32Array(x.length);
  out[0] = x[0];
  for (let i = 1; i < x.length; i++) out[i] = out[i - 1] + Math.max(-thr, Math.min(thr, d[i - 1]));
  return out;
}

export function linearDetrend(x) {
  const n = x.length; let sx = 0, sy = 0, sxy = 0, sxx = 0;
  for (let i = 0; i < n; i++) { sx += i; sy += x[i]; sxy += i * x[i]; sxx += i * i; }
  const b = (n * sxy - sx * sy) / (n * sxx - sx * sx), a = (sy - b * sx) / n;
  return x.map((v, i) => v - (a + b * i));
}

export function movingAverage(x, w) {
  const n = x.length, out = new Float32Array(n), h = w >> 1;
  for (let i = 0; i < n; i++) {
    let s = 0, c = 0;
    for (let k = Math.max(0, i - h); k <= Math.min(n - 1, i + h); k++) { s += x[k]; c++; }
    out[i] = s / c;
  }
  return out;
}

// ---------- filter Butterworth orde-2 (biquad RBJ) + filtfilt (fase nol) ----------
function biquad(type, f0, fs) {
  const w0 = 2 * Math.PI * f0 / fs, c = Math.cos(w0), al = Math.sin(w0) / (2 * Math.SQRT1_2);
  let b0, b1, b2;
  if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = (1 - c) / 2; }
  else { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = (1 + c) / 2; }
  const a0 = 1 + al;
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: -2 * c / a0, a2: (1 - al) / a0 };
}
function runBiquad(x, q) {
  const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = q.b0 * x[i] + q.b1 * x1 + q.b2 * x2 - q.a1 * y1 - q.a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
export function bandpass(x, fs, lo = BAND[0], hi = BAND[1]) {
  const sos = [biquad('hp', lo, fs), biquad('lp', hi, fs)];
  const n = x.length, pad = Math.min(n - 2, Math.round(3 * fs));
  const ext = new Float32Array(n + 2 * pad);          // perluasan refleksi ganjil (kurangi efek tepi)
  for (let i = 0; i < pad; i++) {
    ext[i] = 2 * x[0] - x[pad - i];
    ext[n + pad + i] = 2 * x[n - 1] - x[n - 2 - i];
  }
  ext.set(x, pad);
  const pass = s => sos.reduce((a, q) => runBiquad(a, q), s);
  let y = pass(ext); y.reverse(); y = pass(y); y.reverse();
  return y.slice(pad, pad + n);
}

// ---------- estimasi laju ----------
// DFT langsung pada grid frekuensi halus (jendela Hann), hanya di pita napas
export function spectrum(x, fs, fLo = BAND[0], fHi = BAND[1], df = 0.005) {
  const n = x.length, freqs = [], power = [];
  const win = Float32Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)));
  for (let f = fLo; f <= fHi + 1e-9; f += df) {
    let re = 0, im = 0;
    for (let i = 0; i < n; i++) {
      const a = 2 * Math.PI * f * i / fs, v = x[i] * win[i];
      re += v * Math.cos(a); im -= v * Math.sin(a);
    }
    freqs.push(f); power.push(re * re + im * im);
  }
  return { freqs, power };
}
export function fftRate(x, fs) {
  const { freqs, power } = spectrum(x, fs);
  let k = 0; for (let i = 1; i < power.length; i++) if (power[i] > power[k]) k = i;
  const total = power.reduce((s, v) => s + v, 0) || 1;
  let near = 0; for (let i = 0; i < power.length; i++) if (Math.abs(freqs[i] - freqs[k]) <= 0.06) near += power[i];
  return { bpm: freqs[k] * 60, conf: near / total, freqs, power };
}

// Hitung puncak: maksimum lokal, jarak minimal 1,5 s, tinggi > 0,3·std
export function peakRate(x, fs) {
  const s = std(x), minD = Math.round(1.5 * fs), cand = [];
  for (let i = 1; i < x.length - 1; i++) if (x[i] > x[i - 1] && x[i] >= x[i + 1] && x[i] > 0.3 * s) cand.push(i);
  const peaks = [];
  for (const i of cand) {
    const last = peaks[peaks.length - 1];
    if (last === undefined || i - last >= minD) peaks.push(i);
    else if (x[i] > x[last]) peaks[peaks.length - 1] = i;
  }
  if (peaks.length < 3) return { bpm: null, peaks };
  return { bpm: 60 * (peaks.length - 1) / ((peaks[peaks.length - 1] - peaks[0]) / fs), peaks };
}

// ---------- pipeline lengkap ----------
// stage 0 = mentah (hanya buang rata-rata)
// stage 1 = + despike, detrend linear, haluskan 0,5 s
// stage 2 = + band-pass 0,1–0,7 Hz (fase nol)
export function runPipeline(ts, vs, { stage = 2, win = 30, minSec = 12, fs = FS } = {}) {
  if (ts.length < 10) return null;
  const tEnd = ts[ts.length - 1], tStart = Math.max(ts[0], tEnd - win);
  if (tEnd - tStart < minSec) return { waiting: true, have: tEnd - tStart, need: minSec };
  // ambil sampel di jendela (+1 sampel sebelum jendela agar interpolasi tepi valid)
  let i0 = 0; while (i0 < ts.length - 2 && ts[i0 + 1] < tStart) i0++;
  const T = ts.slice(i0), V = vs.slice(i0);
  let x = resample(T, V, fs, tStart, tEnd);
  const raw = x.map(v => v - mean(x));
  if (stage >= 1) { x = despike(x); x = linearDetrend(x); x = movingAverage(x, 5); }
  else x = raw;
  if (stage >= 2) x = bandpass(x, fs);
  const f = fftRate(x, fs), p = peakRate(x, fs);
  return { waiting: false, fs, tStart, tEnd, raw, sig: x, bpmFFT: f.bpm, conf: f.conf,
           freqs: f.freqs, power: f.power, bpmPeaks: p.bpm, peaks: p.peaks };
}
