import { runPipeline, lk1d } from './dsp.js';

// 1) Uji pipeline: napas sintetis + drift + loncatan + noise, FPS tidak seragam
function synth(bpm, dur = 40, drift = true) {
  const ts = [], vs = []; let t = 0;
  while (t < dur) {
    t += 1 / 15 + (Math.random() - 0.5) * 0.03;
    let v = Math.sin(2 * Math.PI * bpm / 60 * t) + (Math.random() - 0.5) * 0.6;
    if (drift) v += 0.08 * t + (t > 20 ? 3 : 0); // drift + loncatan badan
    ts.push(t); vs.push(v);
  }
  return { ts, vs };
}
for (const bpm of [8, 12, 15, 20, 30]) {
  const { ts, vs } = synth(bpm);
  const r = [0, 1, 2].map(s => runPipeline(ts, vs, { stage: s }));
  console.log(`true ${bpm} | raw ${r[0].bpmFFT.toFixed(1)}/${r[0].bpmPeaks?.toFixed(1)}  `
    + `detrend ${r[1].bpmFFT.toFixed(1)}/${r[1].bpmPeaks?.toFixed(1)}  `
    + `bandpass ${r[2].bpmFFT.toFixed(1)}/${r[2].bpmPeaks?.toFixed(1)} conf ${r[2].conf.toFixed(2)}`);
}
console.log('belum cukup data:', runPipeline([0,1,2,3,4,5,6,7,8,9,10],[0,1,0,1,0,1,0,1,0,1,0]).waiting);

// 2) Uji LK 1D: pola dengan gradien vertikal digeser 0.4 px ke bawah
const W = 40, H = 40, f = (y, x) => Math.sin(0.35 * y) + 0.5 * Math.sin(0.2 * x + 0.1 * y);
for (const d of [0.2, 0.4, -0.3]) {
  const a = new Float32Array(W * H), b = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { a[y * W + x] = f(y, x); b[y * W + x] = f(y - d, x); }
  console.log('geser', d, '→ LK', lk1d(a, b, W, H).dy.toFixed(3));
}
