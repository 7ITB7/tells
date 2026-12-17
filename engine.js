/* TELLS engine: everything that measures a clip runs here, on this device.
   Face: MediaPipe Face Landmarker (bundled in /vendor, no CDN).
   Voice: Web Audio decode + hand-rolled pitch, pause and pace tracking.
   Words: simple counts over a transcript (from live captions or the AI).
   None of this detects lies. It measures nervous and thinking-hard signals,
   which is what the game scores, and says so on screen. */

const BASE = new URL('.', import.meta.url).href;
let facePromise = null;

/* ---------------- face model ---------------- */
export function loadFace() {
  if (!facePromise) {
    facePromise = (async () => {
      const mp = await import(BASE + 'vendor/vision_bundle.mjs');
      const files = await mp.FilesetResolver.forVisionTasks(BASE + 'vendor/wasm');
      const opts = d => ({
        baseOptions: { modelAssetPath: BASE + 'vendor/face_landmarker.task', delegate: d },
        runningMode: 'VIDEO', numFaces: 1,
        outputFaceBlendshapes: true, outputFacialTransformationMatrixes: false,
        minFaceDetectionConfidence: 0.4, minFacePresenceConfidence: 0.4, minTrackingConfidence: 0.4
      });
      try { return await mp.FaceLandmarker.createFromOptions(files, opts('GPU')); }
      catch (e) { return await mp.FaceLandmarker.createFromOptions(files, opts('CPU')); }
    })().catch(e => { facePromise = null; throw e; });
  }
  return facePromise;
}

/* ---------------- video helpers ---------------- */
const wait = (ms) => new Promise(r => setTimeout(r, ms));
function once(el, ev, ms) {
  return new Promise((res) => {
    let done = false;
    const f = () => { if (!done) { done = true; el.removeEventListener(ev, f); res(true); } };
    el.addEventListener(ev, f);
    if (ms) setTimeout(() => { if (!done) { done = true; el.removeEventListener(ev, f); res(false); } }, ms);
  });
}

/* Loads a blob into a hidden <video> and gets a real duration
   (MediaRecorder webm files report Infinity until you seek far ahead). */
export async function prepVideo(blob) {
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto';
  v.setAttribute('playsinline', ''); v.setAttribute('muted', '');
  v.crossOrigin = 'anonymous';
  const url = URL.createObjectURL(blob);
  v.src = url;
  const ok = await once(v, 'loadedmetadata', 15000);
  if (!ok) throw new Error('This video would not open here. Try recording in the app, or another file.');
  if (!isFinite(v.duration) || !v.duration) {
    v.currentTime = 1e7;
    await once(v, 'durationchange', 4000);
    await once(v, 'seeked', 2000);
    v.currentTime = 0;
    await once(v, 'seeked', 2000);
  }
  if (v.readyState < 2) await once(v, 'loadeddata', 8000);
  const duration = isFinite(v.duration) ? v.duration : 0;
  return { video: v, url, duration, w: v.videoWidth, h: v.videoHeight };
}

async function seek(v, t) {
  if (Math.abs(v.currentTime - t) < 0.001) return;
  v.currentTime = t;
  await once(v, 'seeked', 2500);
  // Some phones fire seeked before the frame is ready to draw.
  if (v.requestVideoFrameCallback) await Promise.race([new Promise(r => v.requestVideoFrameCallback(() => r())), wait(60)]);
}

const BS = ['eyeBlinkLeft', 'eyeBlinkRight', 'eyeLookInLeft', 'eyeLookOutLeft', 'eyeLookUpLeft', 'eyeLookDownLeft',
  'eyeLookInRight', 'eyeLookOutRight', 'eyeLookUpRight', 'eyeLookDownRight', 'mouthPressLeft', 'mouthPressRight',
  'mouthRollLower', 'mouthRollUpper', 'mouthSmileLeft', 'mouthSmileRight', 'jawOpen', 'browInnerUp', 'mouthShrugLower',
  'mouthStretchLeft', 'mouthStretchRight', 'noseSneerLeft', 'noseSneerRight', 'mouthFunnel', 'mouthPucker'];

/* Walks the clip and measures every sampled frame.
   Plays it through (requestVideoFrameCallback) where the browser can, else seeks frame by frame.
   opts: { fps, mouth:true to keep mouth crops, onFrame(info), signal, maxSeconds } */
let tsBase = 0;
export async function analyzeFace(prep, opts = {}) {
  const lm = await loadFace();
  const v = prep.video;
  if (!v.isConnected) {
    v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:.01;pointer-events:none;z-index:-1';
    document.body.appendChild(v);
  }
  const dur = Math.min(prep.duration || 0, opts.maxSeconds || 60);
  const fps = opts.fps || (dur <= 40 ? 10 : 6);
  const frames = [];
  const crops = [];
  const cw = opts.cropW || 192, ch = opts.cropH || 128;
  let lastTs = tsBase;
  const handle = (t) => {
    let ts = tsBase + Math.round(t * 1000) + 1;
    if (ts <= lastTs) ts = lastTs + 1;
    lastTs = ts;
    let r = null;
    try { r = lm.detectForVideo(v, ts); } catch (e) { r = null; }
    const pts = r && r.faceLandmarks && r.faceLandmarks[0];
    if (!pts) {
      frames.push({ t, face: false });
      if (opts.mouth) crops.push({ t, canvas: null });
      opts.onFrame && opts.onFrame({ t, dur, pts: null, v });
      return;
    }
    const b = {};
    const cats = (r.faceBlendshapes && r.faceBlendshapes[0] && r.faceBlendshapes[0].categories) || [];
    cats.forEach(c => { b[c.categoryName] = c.score; });
    BS.forEach(k => { if (b[k] == null) b[k] = 0; });
    const W = v.videoWidth || 1, H = v.videoHeight || 1;
    const P = i2 => ({ x: pts[i2].x * W, y: pts[i2].y * H });
    const L = P(234), R = P(454), top = P(10), chin = P(152), nose = P(1);
    const fw = Math.hypot(R.x - L.x, R.y - L.y) || 1;
    const fh = Math.hypot(chin.x - top.x, chin.y - top.y) || 1;
    const mid = { x: (L.x + R.x) / 2, y: (L.y + R.y) / 2 };
    const upLip = P(13), loLip = P(14), mL = P(61), mR = P(291);
    const f = {
      t, face: true,
      blink: (b.eyeBlinkLeft + b.eyeBlinkRight) / 2,
      gx: ((b.eyeLookOutLeft + b.eyeLookInRight) - (b.eyeLookInLeft + b.eyeLookOutRight)) / 2,
      gy: ((b.eyeLookUpLeft + b.eyeLookUpRight) - (b.eyeLookDownLeft + b.eyeLookDownRight)) / 2,
      yaw: (nose.x - mid.x) / fw,
      pitch: (nose.y - (top.y + chin.y) / 2) / fh,
      hx: nose.x / fw, hy: nose.y / fw,
      press: (b.mouthPressLeft + b.mouthPressRight) / 2 * 0.6 + (b.mouthRollLower + b.mouthRollUpper) / 2 * 0.4,
      smile: (b.mouthSmileLeft + b.mouthSmileRight) / 2,
      smileAsym: Math.abs(b.mouthSmileLeft - b.mouthSmileRight),
      brow: b.browInnerUp,
      jaw: b.jawOpen,
      open: Math.hypot(loLip.x - upLip.x, loLip.y - upLip.y) / fw,
      mw: Math.hypot(mR.x - mL.x, mR.y - mL.y) / fw
    };
    frames.push(f);
    if (opts.mouth) {
      const cx = (mL.x + mR.x) / 2, cy = (upLip.y + loLip.y) / 2;
      const bw = fw * 0.62, bh = bw * ch / cw;
      const c = document.createElement('canvas');
      c.width = cw; c.height = ch;
      const g = c.getContext('2d');
      try { g.drawImage(v, cx - bw / 2, cy - bh / 2, bw, bh, 0, 0, cw, ch); } catch (e) {}
      crops.push({ t, canvas: c });
    }
    opts.onFrame && opts.onFrame({ t, dur, pts, v, f, crop: opts.mouth ? crops[crops.length - 1] : null });
  };

  let played = false;
  if (v.requestVideoFrameCallback && opts.mode !== 'seek') {
    try { played = await playScan(v, dur, fps, handle, opts.signal); } catch (e) { if (e && e.name === 'AbortError') throw e; played = false; }
    // a stalled or very sparse pass falls back to seeking
    if (played && frames.length < dur * fps * 0.5) { played = false; frames.length = 0; crops.length = 0; }
  }
  if (!played) {
    for (let i = 0, t = 0; t < dur; i++, t = i / fps) {
      if (opts.signal && opts.signal.aborted) throw new DOMException('stopped', 'AbortError');
      await seek(v, Math.min(t, Math.max(0, dur - 0.02)));
      handle(t);
      if (i % 8 === 7) await wait(0);
    }
  }
  tsBase = lastTs + 1000;
  return { fps, dur, frames, crops, found: frames.filter(f => f.face).length };
}

function playScan(v, dur, fps, handle, signal) {
  return new Promise(async (resolve, reject) => {
    let done = false, next = 0, lastCb = performance.now();
    const finish = (ok) => { if (done) return; done = true; clearInterval(guard); try { v.pause(); } catch (e) {} resolve(ok); };
    const guard = setInterval(() => {
      if (signal && signal.aborted) { done = true; clearInterval(guard); try { v.pause(); } catch (e) {} reject(new DOMException('stopped', 'AbortError')); }
      else if (performance.now() - lastCb > 4000) finish(true);
    }, 300);
    try {
      v.muted = true; v.playbackRate = 1;
      if (v.currentTime > 0.01) { v.currentTime = 0; await once(v, 'seeked', 2500); }
    } catch (e) {}
    const step = (now, meta) => {
      if (done) return;
      lastCb = performance.now();
      const t = meta && meta.mediaTime != null ? meta.mediaTime : v.currentTime;
      if (t >= next - 0.004 && t < dur) {
        handle(t);
        next = (Math.floor(t * fps + 1e-6) + 1) / fps;
      }
      if (t >= dur - 0.03 || v.ended) { finish(true); return; }
      v.requestVideoFrameCallback(step);
    };
    v.addEventListener('ended', () => finish(true), { once: true });
    v.requestVideoFrameCallback(step);
    try { await v.play(); } catch (e) { done = true; clearInterval(guard); resolve(false); }
  });
}

/* ---------------- audio ---------------- */
export async function decodeAudio(blob) {
  const buf = await blob.arrayBuffer();
  const SR = 16000;
  let ab = null;
  try {
    const Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const oc = new Off(1, SR, SR);
    ab = await new Promise((res, rej) => {
      const p = oc.decodeAudioData(buf.slice(0), res, rej);
      if (p && p.then) p.then(res, rej);
    });
  } catch (e) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ac = new AC();
      ab = await new Promise((res, rej) => {
        const p = ac.decodeAudioData(buf.slice(0), res, rej);
        if (p && p.then) p.then(res, rej);
      });
      ac.close && ac.close();
    } catch (e2) { return null; }
  }
  if (!ab || !ab.length) return null;
  // mix to mono
  const n = ab.length, chs = ab.numberOfChannels;
  let mono = new Float32Array(n);
  for (let c = 0; c < chs; c++) { const d = ab.getChannelData(c); for (let i = 0; i < n; i++) mono[i] += d[i] / chs; }
  let sr = ab.sampleRate;
  if (sr !== SR) { mono = resample(mono, sr, SR); sr = SR; }
  return { data: mono, sr };
}

function resample(x, from, to) {
  const ratio = from / to, n = Math.floor(x.length / ratio), y = new Float32Array(n);
  // box-filter then pick: good enough for speech features
  const k = Math.max(1, Math.round(ratio));
  for (let i = 0; i < n; i++) {
    const s = Math.floor(i * ratio); let acc = 0, c = 0;
    for (let j = 0; j < k && s + j < x.length; j++) { acc += x[s + j]; c++; }
    y[i] = c ? acc / c : 0;
  }
  return y;
}

const pct = (arr, p) => {
  if (!arr.length) return 0;
  const a = Float64Array.from(arr).sort();
  const i = Math.min(a.length - 1, Math.max(0, (a.length - 1) * p));
  const lo = Math.floor(i), hi = Math.ceil(i);
  return a[lo] + (a[hi] - a[lo]) * (i - lo);
};
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
const std = a => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(mean(a.map(x => (x - m) ** 2))); };

/* Voice features from 16 kHz mono. Hop 20 ms. */
export function analyzeVoice(aud) {
  if (!aud || !aud.data || aud.data.length < aud.sr * 0.5) return null;
  const x = aud.data, sr = aud.sr, hop = Math.round(sr * 0.02), win = Math.round(sr * 0.04);
  const nF = Math.max(0, Math.floor((x.length - win) / hop));
  const db = new Float32Array(nF);
  for (let f = 0; f < nF; f++) {
    let s = 0; const o = f * hop;
    for (let i = 0; i < win; i++) { const v = x[o + i]; s += v * v; }
    db[f] = 10 * Math.log10(s / win + 1e-10);
  }
  const floor = pct(Array.from(db), 0.1), top = pct(Array.from(db), 0.95);
  const range = top - floor;
  const thr = floor + Math.max(6, range * 0.28);
  // speech mask with hangover
  const sp = new Uint8Array(nF);
  for (let f = 0; f < nF; f++) sp[f] = db[f] > thr ? 1 : 0;
  // close tiny gaps (< 120 ms) and drop tiny blips (< 60 ms)
  fillGaps(sp, 6, 1); fillGaps(sp, 3, 0);
  const speechFrames = sp.reduce((a, b) => a + b, 0);
  const loud = range > 12 && speechFrames > 10;

  let first = -1, last = -1;
  for (let f = 0; f < nF; f++) if (sp[f]) { if (first < 0) first = f; last = f; }
  const pauses = [];
  if (first >= 0) {
    let run = 0, start = 0;
    for (let f = first; f <= last; f++) {
      if (!sp[f]) { if (!run) start = f; run++; }
      else { if (run * 0.02 >= 0.5) pauses.push({ t: start * 0.02, d: run * 0.02 }); run = 0; }
    }
  }

  // pitch at 8 kHz, normalized autocorrelation
  const d8 = new Float32Array(Math.floor(x.length / 2));
  for (let i = 0; i < d8.length; i++) d8[i] = (x[2 * i] + x[2 * i + 1]) / 2;
  const sr8 = sr / 2, w8 = Math.round(sr8 * 0.04), h8 = hop / 2;
  const minL = Math.floor(sr8 / 400), maxL = Math.ceil(sr8 / 70);
  const f0 = new Float32Array(nF);
  for (let f = 0; f < nF; f++) {
    if (!sp[f]) continue;
    const o = f * h8;
    if (o + w8 + maxL >= d8.length) break;
    let e0 = 0; for (let i = 0; i < w8; i++) e0 += d8[o + i] * d8[o + i];
    if (e0 <= 1e-9) continue;
    let best = 0, bl = 0; const vals = new Float32Array(maxL + 2);
    for (let L = minL; L <= maxL + 1; L++) {
      let s = 0, e1 = 0;
      for (let i = 0; i < w8; i++) { const a = d8[o + i], b2 = d8[o + i + L]; s += a * b2; e1 += b2 * b2; }
      const r = s / Math.sqrt(e0 * e1 + 1e-12);
      vals[L] = r;
      if (L <= maxL && r > best) { best = r; bl = L; }
    }
    if (best > 0.5 && bl > minL) {
      const a = vals[bl - 1], b2 = vals[bl], c = vals[bl + 1];
      const den = a - 2 * b2 + c;
      const sh = den ? 0.5 * (a - c) / den : 0;
      f0[f] = sr8 / (bl + Math.max(-1, Math.min(1, sh)));
    }
  }
  // median filter pitch (kill octave jumps)
  const f0s = new Float32Array(nF);
  for (let f = 0; f < nF; f++) {
    if (!f0[f]) continue;
    const nb = []; for (let k = -2; k <= 2; k++) if (f0[f + k]) nb.push(f0[f + k]);
    f0s[f] = nb.length >= 2 ? pct(nb, 0.5) : 0;
  }
  const voiced = Array.from(f0s).filter(v => v > 0);
  const st = v => 12 * Math.log2(v / 100);
  const med = voiced.length ? pct(voiced, 0.5) : 0;
  const medSt = med ? st(med) : 0;
  // pitch spikes: >= 2.5 semitones above median for >= 140 ms
  const spikes = [];
  let run = 0, rs = 0;
  for (let f = 0; f < nF; f++) {
    if (f0s[f] && st(f0s[f]) - medSt >= 2.5) { if (!run) rs = f; run++; }
    else { if (run >= 7) spikes.push({ t: rs * 0.02, d: run * 0.02 }); run = 0; }
  }
  // wobble: frame-to-frame pitch change in semitones, voiced runs only
  const deltas = [];
  for (let f = 1; f < nF; f++) if (f0s[f] && f0s[f - 1]) { const dd = Math.abs(st(f0s[f]) - st(f0s[f - 1])); if (dd < 3) deltas.push(dd); }
  // syllables: peaks in smoothed loudness inside speech
  const sm = new Float32Array(nF);
  for (let f = 0; f < nF; f++) { let s = 0, c = 0; for (let k = -2; k <= 2; k++) if (db[f + k] != null && !isNaN(db[f + k])) { s += db[f + k]; c++; } sm[f] = s / c; }
  let syl = 0, lastPeak = -99;
  for (let f = 2; f < nF - 2; f++) {
    if (!sp[f]) continue;
    if (sm[f] > sm[f - 1] && sm[f] >= sm[f + 1]) {
      let lo = sm[f]; for (let k = 1; k <= 6 && f - k >= 0; k++) lo = Math.min(lo, sm[f - k]);
      if (sm[f] - lo >= 2 && f - lastPeak >= 5) { syl++; lastPeak = f; }
    }
  }
  const speakSec = speechFrames * 0.02;
  // trace for the polygraph: every 50 ms
  const trace = [];
  for (let f = 0; f < nF; f += 2.5) {
    const i = Math.floor(f);
    const p = f0s[i] || f0s[i + 1] || 0;
    trace.push({ t: i * 0.02, e: Math.max(0, Math.min(1, (db[i] - floor) / (range || 1))), p: p ? st(p) - medSt : null });
  }
  return {
    dur: x.length / sr, loud,
    latency: first >= 0 ? first * 0.02 : null,
    speakSec, pauses,
    pitchHz: med, pitchSpread: voiced.length ? pct(voiced.map(st), 0.9) - pct(voiced.map(st), 0.1) : 0,
    spikes, wobble: mean(deltas), voicedShare: speechFrames ? voiced.length / speechFrames : 0,
    sylRate: speakSec > 1 ? syl / speakSec : 0,
    trace
  };
}
function fillGaps(m, maxLen, val) {
  let run = 0, s = 0;
  for (let i = 0; i <= m.length; i++) {
    if (i < m.length && m[i] === val) { if (!run) s = i; run++; }
    else {
      if (run && run <= maxLen && s > 0 && i < m.length) for (let k = s; k < i; k++) m[k] = 1 - val;
      run = 0;
    }
  }
}

/* 16-bit PCM WAV, mono, for sending to the AI. */
export function toWav(aud, maxSec = 45) {
  const n = Math.min(aud.data.length, Math.round(aud.sr * maxSec));
  const buf = new ArrayBuffer(44 + n * 2), dv = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, aud.sr, true); dv.setUint32(28, aud.sr * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
  w(36, 'data'); dv.setUint32(40, n * 2, true);
  // gentle normalize so quiet phones still transcribe
  let peak = 0; for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(aud.data[i]));
  const g = peak > 0 && peak < 0.5 ? 0.5 / peak : 1;
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.max(-1, Math.min(1, aud.data[i] * g)) * 0x7fff, true);
  return buf;
}
export function b64(buf) {
  const u = new Uint8Array(buf); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}

/* ---------------- face features ---------------- */
export function faceFeatures(fa) {
  if (!fa) return null;
  const fr = fa.frames.filter(f => f.face);
  if (fr.length < Math.max(5, fa.frames.length * 0.25)) return { ok: false, found: fr.length, total: fa.frames.length };
  const span = fa.dur || (fa.frames.length / fa.fps);
  const minutes = Math.max(span / 60, 1 / 60);
  // blinks with hysteresis
  const blinks = []; let shut = false;
  fr.forEach(f => {
    if (!shut && f.blink > 0.5) { shut = true; blinks.push(f.t); }
    else if (shut && f.blink < 0.3) shut = false;
  });
  // blink bursts: 3+ blinks within 3 s
  let bursts = 0;
  for (let i = 2; i < blinks.length; i++) if (blinks[i] - blinks[i - 2] <= 3) { bursts++; i += 2; }
  // gaze shifts: direction changes past a threshold
  const shifts = []; let zone = 'c';
  fr.forEach(f => {
    const z = Math.hypot(f.gx, f.gy) < 0.22 ? 'c' : (Math.abs(f.gx) > Math.abs(f.gy) ? (f.gx > 0 ? 'l' : 'r') : (f.gy > 0 ? 'u' : 'd'));
    if (z !== zone) { if (z !== 'c') shifts.push(f.t); zone = z; }
  });
  const contact = fr.filter(f => Math.hypot(f.gx, f.gy) < 0.22 && Math.abs(f.yaw) < 0.12).length / fr.length;
  // head movement: frame-to-frame nose travel in face widths
  const moves = [];
  for (let i = 1; i < fr.length; i++) moves.push(Math.hypot(fr[i].hx - fr[i - 1].hx, fr[i].hy - fr[i - 1].hy) * fa.fps);
  const headMotion = pct(moves, 0.5);
  // lip press share
  const pressShare = fr.filter(f => f.press > 0.35).length / fr.length;
  // micro-smiles: smile above .45 lasting under .8 s
  const micro = []; let s0 = -1;
  fr.forEach((f, i) => {
    if (f.smile > 0.45) { if (s0 < 0) s0 = f.t; }
    else if (s0 >= 0) { const d = f.t - s0; if (d > 0.05 && d < 0.8) micro.push(s0); s0 = -1; }
  });
  const browShare = fr.filter(f => f.brow > 0.4).length / fr.length;
  return {
    ok: true, found: fr.length, total: fa.frames.length, minutes,
    blinkRate: blinks.length / minutes, blinks, bursts,
    gazeRate: shifts.length / minutes, shifts, contact,
    headMotion, pressShare, microSmiles: micro, microRate: micro.length / minutes, browShare
  };
}

/* ---------------- words ---------------- */
const HEDGE = ['i think', 'i guess', 'kind of', 'kinda', 'sort of', 'sorta', 'maybe', 'probably', 'basically', 'i believe', 'i mean', 'like i said', 'as far as i know', 'i suppose', 'pretty much', 'more or less', 'or something', 'i don\'t remember', 'i can\'t remember', 'not sure'];
const SINCERE = ['honestly', 'to be honest', 'to tell you the truth', 'believe me', 'trust me', 'i swear', 'swear to god', 'i promise', 'truthfully', 'frankly', 'i\'m not lying', 'no lie', 'for real', 'literally', 'swear'];
const FILLER = ['um', 'uh', 'erm', 'uhh', 'umm', 'hmm', 'ah', 'er'];
const NEG = ['no', 'not', 'never', 'nothing', 'nobody', 'didn\'t', 'wasn\'t', 'don\'t', 'can\'t', 'won\'t', 'couldn\'t', 'wouldn\'t', 'did not', 'was not', 'do not'];
const SELF = ['i', 'me', 'my', 'mine', 'myself', 'i\'m', 'i\'ve', 'i\'d', 'i\'ll'];
const SENSE = ['saw', 'heard', 'smelled', 'smell', 'tasted', 'felt', 'loud', 'cold', 'hot', 'red', 'blue', 'green', 'bright', 'dark', 'wet', 'smelled', 'sound', 'noise'];
const TIMEPLACE = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday', 'morning', 'night', 'afternoon', 'yesterday', 'o\'clock', 'pm', 'am', 'street', 'road', 'store', 'house', 'school', 'work', 'kitchen', 'car', 'park', 'beach'];

export function wordFeatures(text) {
  if (!text || !text.trim()) return null;
  const clean = ' ' + text.toLowerCase().replace(/[’']/g, '\'').replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ') + ' ';
  const words = clean.trim().split(' ').filter(Boolean);
  const n = words.length;
  if (n < 4) return { n, short: true };
  const count = list => list.reduce((s, p) => s + (clean.split(' ' + p + ' ').length - 1), 0);
  const found = list => list.filter(p => clean.includes(' ' + p + ' '));
  const nums = (text.match(/\b\d+[\d:.,]*\b/g) || []).length + count(['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'twenty', 'hundred']);
  return {
    n,
    hedges: count(HEDGE), hedgeList: found(HEDGE),
    sincere: count(SINCERE), sincereList: found(SINCERE),
    fillers: count(FILLER),
    negations: count(NEG),
    selfShare: count(SELF) / n,
    details: nums + count(SENSE) + count(TIMEPLACE),
    per100: k => k / n * 100
  };
}

/* ---------------- scoring ---------------- */
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const dev = (v, base, scale) => clamp(Math.abs(v - base) / scale);

/* Builds the list of tells for one clip. base = features of the warm-up clip, if any. */
export function scoreClip(c, base) {
  const F = c.face && c.face.ok ? c.face : null;
  const V = c.voice && c.voice.loud ? c.voice : null;
  const W = c.words && !c.words.short ? c.words : null;
  const bF = base && base.face && base.face.ok ? base.face : null;
  const bV = base && base.voice && base.voice.loud ? base.voice : null;
  const bW = base && base.words && !base.words.short ? base.words : null;
  const tells = [];
  const add = (o) => tells.push(Object.assign({ score: 0, moments: [] }, o));
  const r1 = v => Math.round(v * 10) / 10;

  if (F) {
    const b = bF ? bF.blinkRate : 20;
    add({ id: 'blink', group: 'face', name: 'Blink rate', value: r1(F.blinkRate), unit: '/min', base: bF ? r1(bF.blinkRate) : '15 to 25',
      score: clamp(dev(F.blinkRate, b, Math.max(b, 10) * 0.9) * 0.8 + clamp(F.bursts / 3) * 0.3),
      say: F.blinkRate < b * 0.6 ? 'Barely blinking. Lore says liars hold still, then blink in a rush after.' : F.blinkRate > b * 1.5 ? 'Blinking a lot. Nerves, dry eyes, or the brain working hard.' : 'Blinking about normal.',
      moments: F.blinks });
    const gb = bF ? bF.gazeRate : 22;
    add({ id: 'gaze', group: 'face', name: 'Eye darts', value: r1(F.gazeRate), unit: '/min', base: bF ? r1(bF.gazeRate) : 'about 20',
      score: clamp(dev(F.gazeRate, gb, Math.max(gb, 10))),
      say: F.gazeRate > gb * 1.5 ? 'Eyes wandering more than usual. Could be recalling, could be inventing.' : F.gazeRate < gb * 0.5 ? 'Eyes locked in place. Some people over-control their gaze when bluffing.' : 'Eye movement about normal.',
      moments: F.shifts });
    const cb = bF ? bF.contact : 0.55;
    add({ id: 'contact', group: 'face', name: 'Eye contact', value: Math.round(F.contact * 100), unit: '%', base: bF ? Math.round(bF.contact * 100) : 'about 55',
      score: clamp(dev(F.contact, cb, 0.35)),
      say: F.contact > cb + 0.2 ? 'Staring right down the lens. Over-the-top eye contact is a classic bluffer move.' : F.contact < cb - 0.2 ? 'Avoiding the camera. Shy, thinking, or hiding something.' : 'Normal amount of looking at the camera.' });
    const hb = bF ? bF.headMotion : 0.18;
    add({ id: 'head', group: 'face', name: 'Head movement', value: r1(F.headMotion * 100), unit: '', base: bF ? r1(bF.headMotion * 100) : 'about 18',
      score: clamp(dev(F.headMotion, hb, Math.max(hb, 0.08) * 1.2)),
      say: F.headMotion < hb * 0.5 ? 'Frozen like a statue. Stillness can mean the brain is busy.' : F.headMotion > hb * 1.8 ? 'Fidgety head. Restless energy.' : 'Head movement about normal.' });
    const pb = bF ? bF.pressShare : 0.08;
    add({ id: 'press', group: 'face', name: 'Lip press', value: Math.round(F.pressShare * 100), unit: '% of time', base: bF ? Math.round(bF.pressShare * 100) : 'under 10',
      score: clamp((F.pressShare - pb) / 0.3),
      say: F.pressShare > pb + 0.1 ? 'Lips pressed tight a lot. People do this when holding words back.' : 'Lips relaxed.' });
    const mb = bF ? bF.microRate : 1;
    add({ id: 'smile', group: 'face', name: 'Flash smiles', value: F.microSmiles.length, unit: F.microSmiles.length === 1 ? 'flash' : 'flashes', base: bF ? r1(bF.microRate) + '/min' : 'about 1/min',
      score: clamp((F.microRate - mb) / 4),
      say: F.microSmiles.length ? 'Quick smiles that came and went. Fans of the show call it duping delight.' : 'No sneaky little smiles.',
      moments: F.microSmiles });
  }
  if (V) {
    const lat = V.latency || 0, bl = bV ? (bV.latency || 0) : 0.8;
    add({ id: 'latency', group: 'voice', name: 'Time to first word', value: r1(lat), unit: 's', base: bV ? r1(bl) : 'under 1',
      score: clamp((lat - bl - 0.3) / 2.5),
      say: lat > bl + 1 ? 'A long wind-up before talking. Making it up takes a moment.' : 'Started talking right away.' });
    const pr = V.pauses.length / Math.max(V.dur / 60, 0.1), bp = bV ? bV.pauses.length / Math.max(bV.dur / 60, 0.1) : 6;
    const longest = V.pauses.reduce((m, p) => Math.max(m, p.d), 0);
    add({ id: 'pauses', group: 'voice', name: 'Pauses', value: V.pauses.length, unit: V.pauses.length === 1 ? 'pause' : 'pauses', base: bV ? r1(bp) + '/min' : 'about 6/min',
      score: clamp((pr - bp) / 12 + clamp((longest - 1.2) / 2) * 0.5),
      say: longest > 1.5 ? `Longest silence ${r1(longest)} s. The story had to be built on the fly, or remembered.` : 'Smooth delivery, few gaps.',
      moments: V.pauses.map(p => p.t) });
    const bh = bV ? bV.pitchHz : 0;
    const shiftSt = bh && V.pitchHz ? 12 * Math.log2(V.pitchHz / bh) : 0;
    const spikeRate = V.spikes.length / Math.max(V.dur / 60, 0.1);
    add({ id: 'pitch', group: 'voice', name: 'Voice pitch', value: Math.round(V.pitchHz), unit: 'Hz', base: bV ? Math.round(bh) + ' Hz' : 'your normal',
      score: clamp((bV ? Math.max(0, shiftSt) / 3 : 0) * 0.7 + clamp(spikeRate / 10) * 0.6),
      say: shiftSt > 1 ? `Voice up ${r1(shiftSt)} semitones from warm-up. Stress tightens the throat.` : V.spikes.length > 2 ? 'Voice jumped up in spots.' : 'Voice steady.',
      moments: V.spikes.map(s => s.t) });
    const sb = bV ? bV.sylRate : 4.2;
    if (V.sylRate) add({ id: 'pace', group: 'voice', name: 'Talking speed', value: r1(V.sylRate), unit: 'syll/s', base: bV ? r1(sb) : '3.5 to 5',
      score: clamp(dev(V.sylRate, sb, sb * 0.45)),
      say: V.sylRate > sb * 1.2 ? 'Rushing. Some people speed through the part they want over with.' : V.sylRate < sb * 0.8 ? 'Slowed right down. Careful words take time.' : 'Normal pace.' });
    const wb = bV ? bV.wobble : 0.45;
    add({ id: 'wobble', group: 'voice', name: 'Voice wobble', value: r1(V.wobble * 10), unit: '', base: bV ? r1(bV.wobble * 10) : 'about 4',
      score: clamp((V.wobble - wb) / 0.4),
      say: V.wobble > wb + 0.15 ? 'A shakier voice than usual.' : 'Voice not shaky.' });
  }
  if (W) {
    const p = k => k / W.n * 100;
    const bH = bW ? p.call(null, bW.hedges) : 1.5;
    add({ id: 'hedge', group: 'words', name: 'Hedging', value: W.hedges, unit: W.hedges === 1 ? 'hedge' : 'hedges', base: bW ? bW.hedges : '',
      score: clamp((p(W.hedges) - bH) / 5), say: W.hedges ? 'Soft words like ' + W.hedgeList.slice(0, 3).map(x => '"' + x + '"').join(', ') + '. Leaving room to back out.' : 'No hedging.' });
    add({ id: 'sincere', group: 'words', name: 'Honesty claims', value: W.sincere, unit: '', base: bW ? bW.sincere : '',
      score: clamp(W.sincere / 2), say: W.sincere ? 'Said ' + W.sincereList.slice(0, 3).map(x => '"' + x + '"').join(', ') + '. Truth rarely needs a sales pitch.' : 'No "trust me" lines.' });
    const bs = bW ? bW.selfShare : 0.06;
    add({ id: 'self', group: 'words', name: 'Saying "I"', value: Math.round(W.selfShare * 100), unit: '% of words', base: bW ? Math.round(bs * 100) : 'about 6',
      score: clamp((bs - W.selfShare) / 0.05), say: W.selfShare < bs * 0.6 ? 'Few "I" and "me" words. Liars often step out of their own story.' : 'Owns the story with "I" and "me".' });
    const dp = p(W.details);
    add({ id: 'detail', group: 'words', name: 'Concrete details', value: W.details, unit: '', base: bW ? bW.details : '',
      score: clamp((6 - dp) / 6), say: dp < 3 ? 'Thin on times, places, numbers and senses. Made-up stories tend to be vague.' : 'Plenty of times, places and numbers.' });
  }

  const groups = { face: [], voice: [], words: [] };
  tells.forEach(t => groups[t.group].push(t.score));
  const gw = { face: 0.4, voice: 0.35, words: 0.25 };
  let tot = 0, wsum = 0;
  Object.keys(groups).forEach(g => {
    if (!groups[g].length) return;
    // top tells count more: average of the sorted scores, weighted toward the high ones
    const s = groups[g].slice().sort((a, b) => b - a);
    let num = 0, den = 0; s.forEach((v, i) => { const w = 1 / (i + 1); num += v * w; den += w; });
    tot += gw[g] * num / den; wsum += gw[g];
  });
  let m = wsum ? tot / wsum : 0;
  if (c.aiScore != null && !isNaN(c.aiScore)) m = m * 0.75 + clamp(c.aiScore / 100) * 0.25;
  const suspicion = Math.round(100 / (1 + Math.exp(-7 * (m - 0.33))));
  return { tells: tells.sort((a, b) => b.score - a.score), suspicion, groups: Object.keys(groups).filter(g => groups[g].length), raw: m };
}

export function verdictLabel(s) {
  if (s < 20) return { k: 'ice', t: 'Ice cold', d: 'Truth, or a stone-cold professional.' };
  if (s < 40) return { k: 'clean', t: 'Probably clean', d: 'Nothing much moved the needle.' };
  if (s < 60) return { k: 'fence', t: 'On the fence', d: 'A few twitches. Could go either way.' };
  if (s < 80) return { k: 'sweat', t: 'Sweating bullets', d: 'The needle is jumping around.' };
  return { k: 'fire', t: 'Pants on fire', d: 'Every alarm in the room is going off.' };
}

/* Heat over time for the polygraph marks: 0.25 s bins. */
export function heat(c, dur) {
  const bins = new Float32Array(Math.max(1, Math.ceil(dur * 4)));
  const bump = (t, w) => { const i = Math.floor(t * 4); if (i >= 0 && i < bins.length) bins[i] += w; };
  if (c.face && c.face.ok) { c.face.blinks.forEach(t => bump(t, 0.3)); c.face.shifts.forEach(t => bump(t, 0.4)); c.face.microSmiles.forEach(t => bump(t, 1)); }
  if (c.voice) { c.voice.spikes.forEach(s => bump(s.t, 1)); c.voice.pauses.forEach(p => bump(p.t, 0.4 + Math.min(1, p.d / 2))); }
  return bins;
}

/* ---------------- lip sheets ---------------- */
/* Packs mouth crops into numbered contact sheets: cols x rows per sheet, left to right, top to bottom. */
export function lipSheets(crops, fps, opts = {}) {
  const cols = opts.cols || 5, rows = opts.rows || 4, per = cols * rows;
  const cw = 192, ch = 128, pad = 2;
  const sheets = [];
  for (let s = 0; s < crops.length; s += per) {
    const part = crops.slice(s, s + per);
    const c = document.createElement('canvas');
    c.width = cols * (cw + pad) + pad; c.height = rows * (ch + pad) + pad;
    const g = c.getContext('2d');
    g.fillStyle = '#111'; g.fillRect(0, 0, c.width, c.height);
    part.forEach((cr, i) => {
      const x = pad + (i % cols) * (cw + pad), y = pad + Math.floor(i / cols) * (ch + pad);
      if (cr.canvas) g.drawImage(cr.canvas, x, y, cw, ch);
      else { g.fillStyle = '#2a2a2a'; g.fillRect(x, y, cw, ch); }
      g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(x, y, 30, 16);
      g.fillStyle = '#ffd34d'; g.font = 'bold 12px monospace'; g.fillText(String(s + i + 1), x + 3, y + 12);
    });
    sheets.push({ url: c.toDataURL('image/jpeg', 0.82), start: part[0].t, end: part[part.length - 1].t + 1 / fps, frames: part.length, first: s + 1 });
  }
  return sheets;
}

export const util = { mean, std, pct, clamp };

export function release(prep) {
  if (!prep) return;
  try { prep.video.pause(); } catch (e) {}
  try { prep.video.remove(); } catch (e) {}
  try { URL.revokeObjectURL(prep.url); } catch (e) {}
}

/* Grabs one still for thumbnails. */
export async function still(prep, t = 0.6, w = 240) {
  const v = prep.video;
  try { await seek(v, Math.min(t, Math.max(0, (prep.duration || 1) - 0.1))); } catch (e) {}
  const c = document.createElement('canvas');
  const h = Math.round(w * (v.videoHeight || 3) / (v.videoWidth || 4));
  c.width = w; c.height = h;
  try { c.getContext('2d').drawImage(v, 0, 0, w, h); return c.toDataURL('image/jpeg', 0.7); } catch (e) { return ''; }
}
