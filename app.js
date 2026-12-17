/* TELLS: the lie-guessing party game. UI and game flow. */
import * as E from './engine.js';

const AI = window.TellsAI;
const LS = AI.LS;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]));
const view = $('#view');
const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
const fmtT = t => { t = Math.max(0, t || 0); const m = Math.floor(t / 60), s = Math.floor(t % 60); return m + ':' + String(s).padStart(2, '0'); };
const r1 = v => Math.round(v * 10) / 10;
const uid = () => Math.random().toString(36).slice(2, 9);

const ICON = {
  arrow: '<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>',
  cam: '<svg viewBox="0 0 24 24"><rect x="3" y="6" width="13" height="12" rx="3"/><path d="m16 10 5-3v10l-5-3"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M12 16V4M7 9l5-5 5 5M4 20h16"/></svg>',
  play: '<svg viewBox="0 0 24 24"><path d="M7 5v14l12-7z"/></svg>',
  back: '<svg viewBox="0 0 24 24"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>',
  film: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 5v14M17 5v14M3 9h4M3 15h4M17 9h4M17 15h4"/></svg>'
};

/* ---------- saved data ---------- */
const store = {
  players: () => LS.get('players', []),
  setPlayers: p => LS.set('players', p),
  rounds: () => LS.get('rounds', []),
  setRounds: r => LS.set('rounds', r),
  captions: () => LS.get('captions', !isMobile),
  setCaptions: v => LS.set('captions', !!v)
};
function addPlayer(name) {
  name = (name || '').trim().slice(0, 24);
  if (!name) return;
  const p = store.players();
  if (!p.some(x => x.toLowerCase() === name.toLowerCase())) { p.push(name); store.setPlayers(p); }
}

/* ---------- prompts ---------- */
const PROMPTS = {
  tol: [
    'Tell us about the worst job you have ever had.', 'What is the most trouble you got into as a kid?', 'Describe the weirdest thing you have ever eaten.',
    'Tell us about a time you met someone famous.', 'What did you do last weekend, start to finish?', 'Describe your most embarrassing moment at work.',
    'Tell us about a time you got completely lost.', 'What is the strangest gift you have ever been given?', 'Tell us about a close call you had on the road.',
    'Describe the last time you got into an argument with a stranger.', 'Tell us about a time you broke something and nobody found out.',
    'What is the best thing you ever found on the ground?', 'Tell us about your first car.', 'Describe a time you got caught doing something you should not have.',
    'Tell us about the scariest night of your life.', 'What is the wildest thing that happened at a party you went to?'
  ],
  tt: [
    'Three things you did as a kid.', 'Three places you have been.', 'Three foods you have eaten.', 'Three injuries you have had.',
    'Three jobs or side hustles you have had.', 'Three things in your room right now.', 'Three famous people you have seen in person.',
    'Three things you can do that most people cannot.', 'Three things that happened to you this year.', 'Three animals you have owned or looked after.'
  ],
  base: [
    'Say your name, what you ate today, and what the weather is like right now.', 'Describe the room you are in right now.',
    'Tell us what you did this morning, step by step.', 'What did you have for dinner last night, and who made it?'
  ]
};
const pickFrom = (arr, not) => { const a = arr.filter(x => x !== not); return a[Math.floor(Math.random() * a.length)]; };

/* ---------- round state (in memory only; videos never get saved) ---------- */
let R = null;
function newRound(keep) {
  R = {
    id: uid(), mode: keep ? keep.mode : 'tol', player: keep ? keep.player : '', step: 0,
    prompt: '', basePrompt: pickFrom(PROMPTS.base), warmup: keep ? keep.warmup : true,
    base: null, clips: [], jurors: keep ? keep.jurors.map(j => ({ name: j.name, guess: null })) : [],
    result: null, truth: null, saved: false, sel: 0, tab: 'tells'
  };
  R.prompt = pickFrom(R.mode === 'tt' ? PROMPTS.tt : PROMPTS.tol);
}
const clipCount = () => R.mode === 'tt' ? 3 : 1;

/* ---------- router ---------- */
const VIEWS = { home: vHome, round: vRound, lips: vLips, board: vBoard, how: vHow, settings: vSettings };
let leaving = null;
function route() {
  const k = (location.hash || '#home').slice(1).split('?')[0];
  const fn = VIEWS[k] || vHome;
  if (leaving) { try { leaving(); } catch (e) {} leaving = null; }
  view.onclick = null;
  $$('[data-tab]').forEach(a => a.classList.toggle('on', a.dataset.tab === k || (k === 'round' && a.dataset.tab === 'home')));
  view.innerHTML = '';
  fn();
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);
function go(h) { if (location.hash === h) route(); else location.hash = h; }

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove('on'), 2600);
}
function spendPill() {
  const s = AI.settings(), sp = AI.spend();
  const pill = $('#spendPill');
  pill.classList.toggle('show', !!s.key);
  pill.classList.toggle('over', sp.usd >= s.cap);
  $('#spendText').textContent = '$' + sp.usd.toFixed(2);
}
document.addEventListener('tl:spend', spendPill);

/* ---------- little modal ---------- */
function ask(html, yes = 'Yes', no = 'Cancel') {
  return new Promise(res => {
    const m = document.createElement('div');
    m.style.cssText = 'position:fixed;inset:0;z-index:90;background:rgba(0,0,0,.6);display:grid;place-items:center;padding:20px';
    m.innerHTML = `<div class="card fade" style="max-width:420px;width:100%"><div style="font-size:16px">${html}</div><div class="sp"></div>
      <div class="row" style="justify-content:flex-end"><button class="btn ghost sm" data-a="0">${esc(no)}</button><button class="btn primary sm" data-a="1">${esc(yes)}</button></div></div>`;
    document.body.appendChild(m);
    m.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b || e.target === m) { m.remove(); res(!!(b && b.dataset.a === '1')); } });
  });
}

/* ---------- getting clips ---------- */
function pickFile() {
  return new Promise(res => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = 'video/*';
    i.onchange = () => res(i.files && i.files[0] ? i.files[0] : null);
    i.click();
  });
}
async function uploadClip() {
  const ok = await ask('<b>Is everyone in this clip playing the game and okay with it?</b><p class="small">TELLS is for you and friends who agreed to play, not for clips of strangers.</p>', 'Yes, pick a video');
  if (!ok) return null;
  const f = await pickFile();
  if (!f) return null;
  if (f.size > 200 * 1024 * 1024) { toast('That file is over 200 MB. Try a shorter clip.'); return null; }
  return { blob: f, captions: '', source: 'upload', name: f.name };
}

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
function mimeFor() {
  const c = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4;codecs=avc1,mp4a', 'video/mp4'];
  if (!window.MediaRecorder) return null;
  for (const m of c) { try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (e) {} }
  return '';
}

/* Full-screen recorder. Resolves with {blob, captions} or null. */
function recordClip(o) {
  return new Promise(async resolve => {
    const el = document.createElement('div');
    el.className = 'rec';
    el.innerHTML = `
      <video playsinline muted autoplay class="mirror"></video>
      <div class="oval"></div>
      <div class="head"><div class="q"><small>${esc(o.kicker || 'Answer this')}</small>${esc(o.prompt || '')}</div><button class="x" aria-label="Close">×</button></div>
      <div class="foot2">
        <div class="cap"></div>
        <div class="timer">0:00 / ${fmtT(o.max || 45)}</div>
        <button class="shutter" aria-label="Start recording"><i></i></button>
        <div class="rowb" hidden><button class="btn ghost" data-a="retake">Retake</button><button class="btn primary" data-a="use">Use this clip</button></div>
      </div>`;
    document.body.appendChild(el);
    document.body.style.overflow = 'hidden';
    const vid = $('video', el), shutter = $('.shutter', el), timer = $('.timer', el), cap = $('.cap', el), oval = $('.oval', el), rowb = $('.rowb', el);
    let stream = null, rec = null, chunks = [], t0 = 0, tick = null, recog = null, caps = [], interim = '', state = 'idle', blob = null, countTimer = null;
    const max = o.max || 45;
    const close = (val) => {
      clearInterval(tick); clearTimeout(countTimer);
      try { recog && recog.abort(); } catch (e) {}
      if (rec && rec.state !== 'inactive') { try { rec.stop(); } catch (e) {} }
      if (stream) stream.getTracks().forEach(t => t.stop());
      if (vid.src && vid.src.startsWith('blob:') && !val) URL.revokeObjectURL(vid.src);
      document.body.style.overflow = '';
      el.remove();
      resolve(val);
    };
    $('.x', el).onclick = () => close(null);
    const mime = mimeFor();
    if (mime === null || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      cap.innerHTML = 'This browser cannot record video here. Use <b>Upload</b> with a clip from your camera app.';
      shutter.disabled = true; shutter.style.opacity = .3; return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 720 } },
        audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true }
      });
    } catch (e) {
      cap.innerHTML = 'The camera or microphone is blocked. Allow both for this site in your browser settings, or use <b>Upload</b>.';
      shutter.disabled = true; shutter.style.opacity = .3; return;
    }
    vid.srcObject = stream;
    try { await vid.play(); } catch (e) {}
    cap.textContent = 'Fit your face in the oval, then tap the red button.';

    const startCaptions = () => {
      if (!SR || !store.captions()) return;
      try {
        recog = new SR();
        recog.continuous = true; recog.interimResults = true; recog.lang = navigator.language || 'en-US';
        recog.onresult = ev => {
          interim = '';
          for (let i = ev.resultIndex; i < ev.results.length; i++) {
            const r = ev.results[i];
            if (r.isFinal) caps.push({ t: (performance.now() - t0) / 1000, text: r[0].transcript.trim() });
            else interim += r[0].transcript;
          }
          cap.textContent = (caps.slice(-1)[0] ? caps.slice(-1)[0].text + ' ' : '') + interim;
        };
        recog.onend = () => { if (state === 'live') { try { recog.start(); } catch (e) {} } };
        recog.onerror = () => {};
        recog.start();
      } catch (e) { recog = null; }
    };

    const start = () => {
      chunks = []; caps = []; interim = '';
      try { rec = mime ? new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1500000 }) : new MediaRecorder(stream); }
      catch (e) { rec = new MediaRecorder(stream); }
      rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
      rec.onstop = () => {
        blob = new Blob(chunks, { type: (rec.mimeType || mime || 'video/webm').split(';')[0] });
        try { recog && recog.stop(); } catch (e) {}
        review();
      };
      rec.start(250);
      t0 = performance.now(); state = 'live';
      shutter.classList.add('live'); oval.classList.add('live'); timer.classList.add('live');
      shutter.setAttribute('aria-label', 'Stop recording');
      cap.textContent = SR && store.captions() ? '' : 'Recording. Tap the square to stop.';
      startCaptions();
      tick = setInterval(() => {
        const s = (performance.now() - t0) / 1000;
        timer.textContent = fmtT(s) + ' / ' + fmtT(max);
        if (s >= max) stop();
      }, 200);
    };
    const stop = () => {
      if (state !== 'live') return;
      state = 'stopping'; clearInterval(tick);
      try { rec.stop(); } catch (e) {}
    };
    const review = () => {
      state = 'review';
      stream.getTracks().forEach(t => t.stop());
      vid.srcObject = null; vid.classList.remove('mirror');
      vid.src = URL.createObjectURL(blob); vid.muted = false; vid.controls = true; vid.loop = false;
      vid.play().catch(() => {});
      oval.style.display = 'none'; shutter.hidden = true; rowb.hidden = false; timer.classList.remove('live');
      const secs = (performance.now() - t0) / 1000;
      timer.textContent = fmtT(secs) + ' recorded';
      cap.textContent = secs < 3 ? 'That was very short. A few sentences reads much better.' : '';
    };
    shutter.onclick = () => {
      if (state === 'idle') {
        state = 'count';
        const c = document.createElement('div'); c.className = 'count'; el.appendChild(c);
        let n = 3; c.textContent = n;
        const step = () => { n--; if (n > 0) { c.textContent = n; countTimer = setTimeout(step, 800); } else { c.remove(); start(); } };
        countTimer = setTimeout(step, 800);
      } else if (state === 'live') stop();
    };
    rowb.onclick = e => {
      const a = e.target.closest('[data-a]'); if (!a) return;
      if (a.dataset.a === 'use') {
        const text = caps.map(c => c.text).join(' ');
        const out = { blob, captions: text, capTimes: caps, source: 'record' };
        vid.pause(); URL.revokeObjectURL(vid.src); vid.removeAttribute('src');
        close(out);
      } else {
        // retake: restart the camera
        vid.pause(); URL.revokeObjectURL(vid.src); vid.removeAttribute('src'); vid.controls = false; vid.classList.add('mirror'); vid.muted = true;
        rowb.hidden = true; shutter.hidden = false; shutter.classList.remove('live'); oval.style.display = ''; oval.classList.remove('live');
        state = 'idle'; timer.textContent = '0:00 / ' + fmtT(max);
        navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 720 } }, audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } })
          .then(s => { stream = s; vid.srcObject = s; vid.play().catch(() => {}); cap.textContent = 'Ready when you are.'; })
          .catch(() => { cap.textContent = 'The camera stopped. Close and try again.'; });
      }
    };
  });
}

/* Makes the thumbnail and checks the clip opens. */
async function primeClip(c) {
  try {
    const p = await E.prepVideo(c.blob);
    c.dur = p.duration;
    c.thumb = await E.still(p, Math.min(0.8, (p.duration || 1) / 2));
    E.release(p);
    return true;
  } catch (e) { toast(e.message || 'That video would not open.'); return false; }
}

/* ======================= HOME ======================= */
function machineRecord() {
  const rs = store.rounds().filter(r => r.truth != null);
  const right = rs.filter(r => r.machineRight).length;
  return { n: rs.length, right };
}
function vHome() {
  const rec = machineRecord();
  view.innerHTML = `
  <section class="hero fade">
    <div class="kicker">A party game for liars and the people who love them</div>
    <h1 class="display">Who's <em>lying?</em></h1>
    <p class="lede">Tell a story on camera. The machine reads your blinks, eye darts, voice pitch, pauses and word choice, swings the needle, and makes its call. Then you reveal the truth and see who got fooled.</p>
    <div class="strip paper"><span class="lbl">Live trace · demo</span><canvas id="heroStrip"></canvas></div>
  </section>
  ${R && R.clips.length && !R.saved ? `<div class="note fade" style="margin-bottom:14px">A round with ${esc(R.player || 'someone')} is still open. <a href="#round" class="link">Go back to it</a></div>` : ''}
  <div class="modes fade">
    <a class="mode" href="#round" data-mode="tol">
      <span class="n">MODE 01</span>
      <h3>Truth <em>or</em> Lie</h3>
      <p>One story. True or made up, only you know. The machine and your friends each make a call.</p>
      <span class="go">Play ${ICON.arrow}</span>
      <svg class="art" viewBox="0 0 160 120" fill="none" stroke="#ff4b2b" stroke-width="2.4" stroke-linecap="round"><path d="M10 90a70 70 0 0 1 140 0" opacity=".35"/><path d="M80 90 122 52"/><circle cx="80" cy="90" r="6" fill="#ff4b2b"/></svg>
    </a>
    <div class="stack">
      <a class="mode b" href="#round" data-mode="tt" style="min-height:150px">
        <span class="n">MODE 02</span>
        <h3>Two Truths <em>&amp;</em> a Lie</h3>
        <p>Three short clips. The machine compares you against yourself and picks the lie.</p>
        <span class="go">Play ${ICON.arrow}</span>
      </a>
      <a class="mode c" href="#lips" style="min-height:150px">
        <span class="n">EXTRA</span>
        <h3>Lip <em>Reader</em></h3>
        <p>Turn the sound off and let the AI guess what was said from mouth shapes alone.</p>
        <span class="go">Open ${ICON.arrow}</span>
      </a>
    </div>
  </div>
  <div class="sp2"></div>
  <div class="card flat fade">
    <div class="record">
      <div><div class="big">${rec.n ? rec.right + '<span style="color:var(--dim)">/' + rec.n + '</span>' : '0'}</div><div class="kicker">Machine's record</div></div>
      <div class="vs">${rec.n ? Math.round(rec.right / rec.n * 100) + '% right · a coin flip gets about 50%' : 'No rounds yet. Play one and keep score.'}</div>
      <a href="#board" class="btn sm ghost" style="margin-left:auto">Scores</a>
    </div>
  </div>
  <p class="small" style="text-align:center;margin-top:18px">Want to see a verdict first? <button class="link" id="demoBtn">Open a demo round</button></p>`;
  $$('.mode[data-mode]').forEach(a => a.addEventListener('click', () => {
    const m = a.dataset.mode;
    if (!R || R.saved || !R.clips.length || R.mode !== m) { newRound(R && R.saved ? R : null); R.mode = m; R.prompt = pickFrom(m === 'tt' ? PROMPTS.tt : PROMPTS.tol); R.step = 0; }
  }));
  $('#demoBtn').onclick = demoRound;
  heroStrip($('#heroStrip'));
}

function heroStrip(cv) {
  if (!cv) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const g = cv.getContext('2d');
  let raf, t = 0, spike = 0;
  const pts = { a: [], b: [] };
  const size = () => { cv.width = cv.clientWidth * dpr; cv.height = cv.clientHeight * dpr; };
  size();
  const loop = () => {
    t += 1;
    if (Math.random() < 0.012) spike = 1;
    spike *= 0.94;
    const W = cv.width, H = cv.height;
    const a = H * 0.42 + Math.sin(t / 9) * H * 0.06 + Math.sin(t / 3.1) * H * 0.03 + (Math.random() - 0.5) * H * 0.04 - spike * H * 0.28 * Math.sin(t / 1.3);
    const b = H * 0.74 + Math.sin(t / 14) * H * 0.04 + (Math.random() - 0.5) * H * 0.03;
    pts.a.push(a); pts.b.push(b);
    const maxN = Math.ceil(W / (2 * dpr));
    if (pts.a.length > maxN) { pts.a.shift(); pts.b.shift(); }
    g.clearRect(0, 0, W, H);
    const draw = (arr, col, lw) => {
      g.beginPath(); arr.forEach((y, i) => { const x = i * 2 * dpr; i ? g.lineTo(x, y) : g.moveTo(x, y); });
      g.strokeStyle = col; g.lineWidth = lw * dpr; g.lineJoin = 'round'; g.stroke();
    };
    draw(pts.b, 'rgba(42,36,29,.75)', 1.3);
    draw(pts.a, '#e0391b', 1.8);
    const x = (pts.a.length - 1) * 2 * dpr;
    g.fillStyle = '#e0391b'; g.beginPath(); g.arc(x, pts.a[pts.a.length - 1], 3.2 * dpr, 0, 7); g.fill();
    raf = requestAnimationFrame(loop);
  };
  loop();
  window.addEventListener('resize', size);
  leaving = () => { cancelAnimationFrame(raf); window.removeEventListener('resize', size); };
}

/* ======================= ROUND ======================= */
function vRound() {
  if (leaving) { try { leaving(); } catch (e) {} leaving = null; }
  if (!R) newRound();
  const total = 5;
  const bar = `<div class="steps">${Array.from({ length: total }, (_, i) => `<i class="${i < R.step ? 'done' : i === R.step ? 'on' : ''}"></i>`).join('')}</div>`;
  view.innerHTML = bar + '<div id="stepBody" class="fade"></div>';
  [stepSetup, stepClips, stepJury, stepAnalyze, stepVerdict][R.step]($('#stepBody'));
}
function setStep(n) { R.step = n; vRound(); }
function dock(html) {
  let d = $('#dock');
  if (!d) { d = document.createElement('div'); d.id = 'dock'; d.className = 'dock'; document.body.appendChild(d); }
  d.innerHTML = html;
  const prev = leaving;
  leaving = () => { prev && prev(); d.remove(); };
  return d;
}

function stepSetup(b) {
  const players = store.players();
  b.innerHTML = `
    <div class="kicker">Step 1 of 5</div>
    <h2 class="h2">Who's in the <em>hot seat?</em></h2>
    <div class="sp"></div>
    <div class="seg" id="modeSeg"><button data-m="tol" class="${R.mode === 'tol' ? 'on' : ''}">Truth or Lie</button><button data-m="tt" class="${R.mode === 'tt' ? 'on' : ''}">Two Truths &amp; a Lie</button></div>
    <div class="sp"></div>
    <div class="row" id="pChips">${players.map(p => `<button class="chip ${p === R.player ? 'on' : ''}" data-p="${esc(p)}">${esc(p)}</button>`).join('')}</div>
    <div class="field"><label for="pNew">${players.length ? 'Or someone new' : 'Their name'}</label>
      <div class="row" style="flex-wrap:nowrap"><input class="input" id="pNew" placeholder="Name" maxlength="24" autocomplete="off"><button class="btn sm" id="pAdd">Add</button></div></div>
    <div class="sp"></div>
    <div class="prompt"><div class="kicker">${R.mode === 'tt' ? 'Your three statements are about' : 'Your story'}</div><q id="pq">${esc(R.prompt)}</q>
      <p style="margin:6px 0 0;font-size:14px">${R.mode === 'tt' ? 'Make two true and one a lie. Keep the order secret.' : 'Decide now, in secret: tell the truth or make it up.'}</p>
      <button class="shuffle" id="shuf">Shuffle</button></div>
    <div class="sp2"></div>
    <label class="check"><input type="checkbox" id="warm" ${R.warmup ? 'checked' : ''}><span><b>Start with a warm-up clip</b> (recommended)<br><span class="small">10 seconds of something true and boring. It gives the machine your normal blink rate, voice and pace to compare against.</span></span></label>
  `;
  $('#modeSeg').onclick = e => { const m = e.target.closest('[data-m]'); if (!m) return; R.mode = m.dataset.m; R.prompt = pickFrom(R.mode === 'tt' ? PROMPTS.tt : PROMPTS.tol); R.clips = []; vRound(); };
  $('#pChips').onclick = e => { const c = e.target.closest('[data-p]'); if (!c) return; R.player = c.dataset.p; vRound(); };
  const add = () => { const v = $('#pNew').value.trim(); if (!v) return; addPlayer(v); R.player = v; vRound(); };
  $('#pAdd').onclick = add;
  $('#pNew').onkeydown = e => { if (e.key === 'Enter') add(); };
  $('#shuf').onclick = () => { R.prompt = pickFrom(R.mode === 'tt' ? PROMPTS.tt : PROMPTS.tol, R.prompt); $('#pq').textContent = R.prompt; };
  $('#warm').onchange = e => { R.warmup = e.target.checked; };
  dock(`<button class="btn primary big" id="next" ${R.player ? '' : 'disabled'}>Next: record ${ICON.arrow}</button>`);
  $('#next').onclick = () => setStep(1);
}

function clipSlots() {
  const s = [];
  if (R.warmup) s.push({ key: 'base', label: 'Warm-up', prompt: R.basePrompt, kicker: 'Warm-up · answer truthfully', max: 15, hint: 'True and boring. About 10 seconds.' });
  const n = clipCount();
  for (let i = 0; i < n; i++) s.push({
    key: 'c' + i, label: R.mode === 'tt' ? 'Statement ' + (i + 1) : 'The story',
    prompt: R.mode === 'tt' ? `Statement ${i + 1} of 3. ${R.prompt}` : R.prompt,
    kicker: R.mode === 'tt' ? 'One sentence or two' : 'Truth or lie, your call', max: R.mode === 'tt' ? 20 : 45,
    hint: R.mode === 'tt' ? 'One statement, a sentence or two.' : 'Tell it like you mean it. 20 to 45 seconds is best.'
  });
  return s;
}
const slotGet = k => k === 'base' ? R.base : R.clips[+k.slice(1)];
const slotSet = (k, v) => { if (k === 'base') R.base = v; else R.clips[+k.slice(1)] = v; };

function stepClips(b) {
  const slots = clipSlots();
  b.innerHTML = `
    <div class="kicker">Step 2 of 5 · ${esc(R.player)}</div>
    <h2 class="h2">Roll <em>camera.</em></h2>
    <p class="small">Face the camera in good light, phone at eye level. Record here, or upload a clip you already shot.</p>
    <div class="sp"></div>
    <div class="stack">${slots.map(s => {
      const c = slotGet(s.key);
      return `<div class="clipcard ${c ? 'has' : ''}" data-k="${s.key}">
        <div class="thumb" style="${c && c.thumb ? `background-image:url(${c.thumb})` : ''}">${c && c.thumb ? '' : ICON.film}</div>
        <div class="meta"><b>${esc(s.label)}</b><span class="small">${c ? (c.dur ? fmtT(c.dur) + ' · ' : '') + (c.source === 'upload' ? 'uploaded' : 'recorded') + (c.captions ? ' · captions on' : '') : esc(s.hint)}</span>
          <div class="acts" style="margin-top:8px"><button class="btn sm ${c ? 'ghost' : 'light'}" data-a="rec">${ICON.cam}${c ? 'Redo' : 'Record'}</button><button class="btn sm ghost" data-a="up">${ICON.up}Upload</button></div></div>
      </div>`;
    }).join('')}</div>
    <div class="sp"></div>
    <p class="small">Clips stay on this device. ${AI.settings().key ? 'When you analyze, the sound goes to your AI model for the transcript and word tells.' : 'Add an OpenRouter key in Settings to get transcripts, word tells and the detective.'}</p>`;
  b.onclick = async e => {
    const a = e.target.closest('[data-a]'); if (!a) return;
    const k = a.closest('[data-k]').dataset.k;
    const s = slots.find(x => x.key === k);
    let c = null;
    if (a.dataset.a === 'rec') c = await recordClip({ prompt: s.prompt, kicker: s.kicker, max: s.max });
    else c = await uploadClip();
    if (!c) return;
    if (!(await primeClip(c))) return;
    slotSet(k, c);
    R.result = null; R.truth = null; R.saved = false;
    vRound();
  };
  const ready = R.clips.filter(Boolean).length === clipCount();
  dock(`<button class="btn ghost big" id="back" style="flex:0 0 auto">${ICON.back}</button><button class="btn primary big" id="next" ${ready ? '' : 'disabled'}>Next: the jury ${ICON.arrow}</button>`);
  $('#back').onclick = () => setStep(0);
  $('#next').onclick = () => setStep(2);
}

function stepJury(b) {
  if (!R.jurors.length) R.jurors = store.players().filter(p => p !== R.player).slice(0, 6).map(n => ({ name: n, guess: null }));
  const opts = R.mode === 'tt' ? [['1', '#1'], ['2', '#2'], ['3', '#3']] : [['truth', 'Truth'], ['lie', 'Lie']];
  b.innerHTML = `
    <div class="kicker">Step 3 of 5 · optional</div>
    <h2 class="h2">The jury <em>votes first.</em></h2>
    <p class="small">${R.mode === 'tt' ? 'Which statement is the lie?' : 'Was ' + esc(R.player) + ' lying?'} Everyone votes before the machine speaks. Skip this if you're playing solo.</p>
    <div class="card flat" id="jur">${R.jurors.map((j, i) => `<div class="jrow"><span class="nm">${esc(j.name)}</span>
      <div class="seg">${opts.map(([v, l]) => `<button data-i="${i}" data-g="${v}" class="${j.guess === v ? 'on' : ''}">${l}</button>`).join('')}</div>
      <button class="link" data-del="${i}" aria-label="Remove ${esc(j.name)}" style="color:var(--dim);text-decoration:none">×</button></div>`).join('') || '<p class="small" style="margin:0">No jurors yet.</p>'}</div>
    <div class="field"><label for="jNew">Add a juror</label><div class="row" style="flex-wrap:nowrap"><input class="input" id="jNew" placeholder="Name" maxlength="24" autocomplete="off"><button class="btn sm" id="jAdd">Add</button></div></div>`;
  $('#jur').onclick = e => {
    const g = e.target.closest('[data-g]');
    if (g) { R.jurors[+g.dataset.i].guess = g.dataset.g; vRound(); return; }
    const d = e.target.closest('[data-del]');
    if (d) { R.jurors.splice(+d.dataset.del, 1); vRound(); }
  };
  const add = () => { const v = $('#jNew').value.trim(); if (!v || v === R.player) return; addPlayer(v); if (!R.jurors.some(j => j.name === v)) R.jurors.push({ name: v, guess: null }); vRound(); setTimeout(() => $('#jNew') && $('#jNew').focus(), 0); };
  $('#jAdd').onclick = add;
  $('#jNew').onkeydown = e => { if (e.key === 'Enter') add(); };
  dock(`<button class="btn ghost big" id="back" style="flex:0 0 auto">${ICON.back}</button><button class="btn primary big" id="next">Run the machine ${ICON.arrow}</button>`);
  $('#back').onclick = () => setStep(1);
  $('#next').onclick = () => { R.result = null; setStep(3); };
}

/* ---------- analysis ---------- */
let abortCtl = null;
function stepAnalyze(b) {
  if (R.result) { setStep(4); return; }
  b.innerHTML = `
    <div class="kicker">Step 4 of 5</div>
    <h2 class="h2">Reading the <em>tells…</em></h2>
    <div class="sp"></div>
    <div class="scan"><canvas id="scanCv" width="640" height="480"></canvas><div class="bar"></div><div class="tag" id="scanTag">LOADING FACE MODEL</div></div>
    <ul class="tasks" id="tasks"></ul>`;
  const slots = clipSlots();
  const hasKey = !!AI.settings().key;
  const tasks = [
    ...slots.map(s => ({ k: s.key + 'f', t: s.label + ': face' })),
    ...slots.map(s => ({ k: s.key + 'v', t: s.label + ': voice' })),
    { k: 'ai', t: hasKey ? 'Transcript, word tells and the detective' : 'Transcript and detective (needs an AI key)' },
    { k: 'score', t: 'Swinging the needle' }
  ];
  $('#tasks').innerHTML = tasks.map(t => `<li data-k="${t.k}">${esc(t.t)}<em></em></li>`).join('');
  const mark = (k, cls, note) => { const li = $(`#tasks [data-k="${k}"]`); if (li) { li.className = cls; if (note != null) li.querySelector('em').textContent = note; } };
  dock(`<button class="btn ghost big" id="stop">Stop</button>`);
  abortCtl = new AbortController();
  $('#stop').onclick = () => { abortCtl.abort(); };
  const prev = leaving;
  leaving = () => { prev && prev(); abortCtl && abortCtl.abort(); };
  runAnalysis(slots, mark, abortCtl.signal).then(res => {
    if (!res) return;
    R.result = res; R.sel = res.pick; R.tab = 'tells';
    if (location.hash === '#round') setStep(4);
  }).catch(e => {
    if (e && e.name === 'AbortError') { if (location.hash === '#round') setStep(2); return; }
    console.error(e);
    b.insertAdjacentHTML('beforeend', `<div class="sp"></div><div class="err">${esc(e.message || 'Something went wrong while reading the clip.')}<br><button class="link" id="retry">Try again</button></div>`);
    $('#retry').onclick = () => vRound();
  });
}

const FACE_DOTS = [33, 133, 159, 145, 362, 263, 386, 374, 468, 473, 61, 291, 0, 17, 13, 14, 78, 308, 1, 4, 10, 152, 234, 454, 105, 334, 70, 300, 172, 397, 58, 288];
function drawScan(cv, info, label) {
  const g = cv.getContext('2d'), v = info.v;
  const W = cv.width, H = cv.height;
  const vw = v.videoWidth || 4, vh = v.videoHeight || 3;
  const s = Math.max(W / vw, H / vh), dw = vw * s, dh = vh * s, ox = (W - dw) / 2, oy = (H - dh) / 2;
  try { g.drawImage(v, ox, oy, dw, dh); } catch (e) {}
  g.fillStyle = 'rgba(14,13,12,.25)'; g.fillRect(0, 0, W, H);
  if (info.pts) {
    g.fillStyle = '#ffb13b';
    FACE_DOTS.forEach(i => { const p = info.pts[i]; if (!p) return; g.beginPath(); g.arc(ox + p.x * dw, oy + p.y * dh, 2.4, 0, 7); g.fill(); });
    g.strokeStyle = 'rgba(255,75,43,.8)'; g.lineWidth = 1.5;
    const lip = [61, 40, 37, 0, 267, 270, 291, 321, 314, 17, 84, 91, 61];
    g.beginPath(); lip.forEach((i, k) => { const p = info.pts[i]; const x = ox + p.x * dw, y = oy + p.y * dh; k ? g.lineTo(x, y) : g.moveTo(x, y); }); g.stroke();
    if (info.f) {
      g.font = '600 13px JetBrains Mono, monospace'; g.fillStyle = '#fff';
      g.fillText('BLINK ' + Math.round(info.f.blink * 100) + '   GAZE ' + r1(info.f.gx) + ',' + r1(info.f.gy) + '   PRESS ' + Math.round(info.f.press * 100), 14, 24);
    }
  }
  const tag = $('#scanTag'); if (tag) tag.textContent = label + ' · ' + fmtT(info.t) + ' / ' + fmtT(info.dur);
}

async function runAnalysis(slots, mark, signal) {
  const cv = $('#scanCv');
  const out = {};
  for (const s of slots) {
    const c = slotGet(s.key);
    mark(s.key + 'f', 'run');
    const prep = await E.prepVideo(c.blob);
    let faceRaw = null;
    try {
      faceRaw = await E.analyzeFace(prep, { signal, onFrame: info => cv && drawScan(cv, info, s.label.toUpperCase()) });
    } catch (e) {
      if (e && e.name === 'AbortError') { E.release(prep); throw e; }
      console.warn('face', e);
      mark(s.key + 'f', 'skip', 'face model did not load');
    }
    const face = faceRaw ? E.faceFeatures(faceRaw) : null;
    if (faceRaw) mark(s.key + 'f', face && face.ok ? 'ok' : 'skip', face && face.ok ? Math.round(face.found / face.total * 100) + '% of frames had a face' : 'no clear face found');
    E.release(prep);
    mark(s.key + 'v', 'run');
    const aud = await E.decodeAudio(c.blob);
    const voice = aud ? E.analyzeVoice(aud) : null;
    mark(s.key + 'v', voice && voice.loud ? 'ok' : 'skip', voice ? (voice.loud ? r1(voice.speakSec) + ' s of talking' : 'too quiet to read') : 'no sound track');
    out[s.key] = { label: s.label, dur: faceRaw ? faceRaw.dur : (voice ? voice.dur : c.dur), faceRaw, face, aud, voice, captions: c.captions || '', capTimes: c.capTimes || [], thumb: c.thumb };
    if (signal.aborted) throw new DOMException('stopped', 'AbortError');
  }
  // AI pass
  let ai = null, aiErr = null;
  const keys = slots.map(s => s.key);
  if (AI.settings().key && keys.some(k => out[k].aud)) {
    mark('ai', 'run');
    try { ai = await askRound(slots, out, signal); mark('ai', 'ok', ai.cost ? '$' + ai.cost.toFixed(3) : (ai.cached ? 'saved copy' : '')); }
    catch (e) { if (e && e.name === 'AbortError') throw e; aiErr = e.message || String(e); mark('ai', 'skip', 'did not work'); }
  } else mark('ai', 'skip', AI.settings().key ? 'no sound' : 'no key');
  mark('score', 'run');
  // transcripts and words
  keys.forEach((k, i) => {
    const a = ai && ai.data && Array.isArray(ai.data.clips) ? ai.data.clips[i] : null;
    const o = out[k];
    o.transcript = (a && a.transcript) || o.captions || '';
    o.tSource = a && a.transcript ? 'ai' : o.captions ? 'captions' : '';
    o.sentences = a && Array.isArray(a.sentences) ? a.sentences : [];
    o.aiScore = a && a.verbal_score != null ? Number(a.verbal_score) : null;
    o.aiTells = a && Array.isArray(a.verbal_tells) ? a.verbal_tells.slice(0, 6) : [];
    o.words = E.wordFeatures(o.transcript);
  });
  const stmts = keys.filter(k => k !== 'base');
  const baseF = out.base ? { face: out.base.face, voice: out.base.voice, words: out.base.words } : null;
  stmts.forEach(k => {
    const o = out[k];
    let base = baseF;
    if (R.mode === 'tt') {
      const others = stmts.filter(x => x !== k).map(x => out[x]);
      base = mergeBase(baseF, avgFeatures(others));
    }
    o.score = E.scoreClip({ face: o.face, voice: o.voice, words: o.words, aiScore: o.aiScore }, base);
    o.heat = E.heat(o, o.dur || 1);
  });
  const sus = stmts.map(k => out[k].score.suspicion);
  let pick = 0;
  sus.forEach((v, i) => { if (v > sus[pick]) pick = i; });
  await new Promise(r => setTimeout(r, 350));
  mark('score', 'ok');
  return {
    keys: stmts, clips: stmts.map(k => out[k]), base: out.base || null, pick,
    machineGuess: R.mode === 'tt' ? String(pick + 1) : (sus[0] >= 50 ? 'lie' : 'truth'),
    ai: ai ? ai.data : null, aiModel: ai ? ai.model : '', aiErr,
    blobs: stmts.map(k => slotGet(k).blob)
  };
}
function avgFeatures(list) {
  const m = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
  const fs = list.map(o => o.face).filter(f => f && f.ok);
  const vs = list.map(o => o.voice).filter(v => v && v.loud);
  const ws = list.map(o => o.words).filter(w => w && !w.short);
  return {
    face: fs.length ? { ok: true, blinkRate: m(fs.map(f => f.blinkRate)), gazeRate: m(fs.map(f => f.gazeRate)), contact: m(fs.map(f => f.contact)), headMotion: m(fs.map(f => f.headMotion)), pressShare: m(fs.map(f => f.pressShare)), microRate: m(fs.map(f => f.microRate)) } : null,
    voice: vs.length ? { loud: true, dur: 60, pauses: new Array(Math.round(m(vs.map(v => v.pauses.length / Math.max(v.dur / 60, 0.1))))), latency: m(vs.map(v => v.latency || 0)), pitchHz: m(vs.map(v => v.pitchHz)), sylRate: m(vs.map(v => v.sylRate)), wobble: m(vs.map(v => v.wobble)) } : null,
    words: ws.length ? { short: false, n: m(ws.map(w => w.n)), hedges: m(ws.map(w => w.hedges)), sincere: m(ws.map(w => w.sincere)), selfShare: m(ws.map(w => w.selfShare)), details: m(ws.map(w => w.details)) } : null
  };
}
function mergeBase(a, b) {
  if (!a) return b;
  return { face: b.face || a.face, voice: b.voice || a.voice, words: b.words || a.words };
}

const ROUND_SYS = `You are the host of TELLS, a party game where friends record themselves telling stories that are either true or made up, and everyone guesses who is lying. You are playful, sharp and a bit dramatic, like a TV detective. This is entertainment: nobody can reliably detect lies from audio or video, and you never claim certainty.

You get one audio clip per section, in order, each preceded by its label, plus signals the app measured from the video (blink rate, eye movement, pauses, pitch). A "Warm-up" clip, if present, is the player telling something true and boring; use it as their normal.

Do this:
1. Transcribe every clip word for word, keeping fillers like um and uh. If a clip has no speech, say so in its transcript as "(no speech)". Give rough start times in seconds for each sentence.
2. For each clip that is not the warm-up, note verbal tells: hedging, distancing (few "I" words), honesty claims ("trust me"), oddly vague or oddly over-rehearsed detail, story order that is too neat, contradictions, implausible bits. Quote the exact words.
3. verbal_score: 0 to 100, how lie-ish the words and delivery sound to you, for the game. Use the full range.
4. detective: 2 to 4 sentences, a fun in-character read on the main clip (or which statement is the lie). Tease the behaviour, never the person's looks, body, accent, race, gender or anything personal. Hedge like a showman ("my gut says…"), not like a lab report.
5. followups: 2 short questions the group should ask next to trip the story up (ask for an unexpected detail, the story backwards, what someone else there would say).
6. For "Two Truths & a Lie" rounds, pick the statement number you think is the lie and say why in one sentence. Otherwise pick is null.

Return only JSON:
{"clips":[{"label":"","transcript":"","sentences":[{"t":0,"text":""}],"verbal_score":0,"verbal_tells":[{"tell":"","quote":"","why":""}]}],"detective":"","followups":["",""],"pick":null,"pick_reason":""}
The clips array must have one entry per clip, in the same order, warm-up included.`;

async function askRound(slots, out, signal) {
  const parts = [{ type: 'text', text: `Round type: ${R.mode === 'tt' ? 'Two Truths & a Lie (three statements, one is a lie)' : 'Truth or Lie (one story)'}.\nTopic: ${R.prompt}\nClips in this message: ${slots.map(s => s.label).join(', ')}.` }];
  for (const s of slots) {
    const o = out[s.key];
    const sig = {
      seconds: r1(o.dur || 0),
      face: o.face && o.face.ok ? { blinks_per_min: r1(o.face.blinkRate), eye_darts_per_min: r1(o.face.gazeRate), eye_contact_pct: Math.round(o.face.contact * 100), lip_press_pct: Math.round(o.face.pressShare * 100), flash_smiles: o.face.microSmiles.length } : 'no clear face',
      voice: o.voice && o.voice.loud ? { first_word_s: r1(o.voice.latency || 0), pauses: o.voice.pauses.length, pitch_hz: Math.round(o.voice.pitchHz), pitch_jumps: o.voice.spikes.length, syllables_per_s: r1(o.voice.sylRate) } : 'quiet'
    };
    parts.push({ type: 'text', text: `\n--- ${s.label} ---\nMeasured: ${JSON.stringify(sig)}` + (o.captions ? `\nLive captions (may be wrong): ${o.captions}` : '') });
    if (o.aud) parts.push({ type: 'input_audio', input_audio: { data: E.b64(E.toWav(o.aud, s.key === 'base' ? 20 : 50)), format: 'wav' } });
    else parts.push({ type: 'text', text: '(This clip has no sound track.)' });
  }
  return AI.ask({ kind: 'round', system: ROUND_SYS, parts, maxTokens: 3500, signal });
}

/* ---------- verdict ---------- */
function gaugeSVG(v) {
  const ang = -90 + v * 1.8;
  const arc = (a0, a1, col) => {
    const p = a => [200 + 170 * Math.cos((a - 180) * Math.PI / 180), 200 + 170 * Math.sin((a - 180) * Math.PI / 180)];
    const [x0, y0] = p(a0), [x1, y1] = p(a1);
    return `<path d="M${x0} ${y0} A170 170 0 0 1 ${x1} ${y1}" stroke="${col}" stroke-width="22" fill="none"/>`;
  };
  let ticks = '';
  for (let i = 0; i <= 50; i++) {
    const a = (i * 3.6 - 180) * Math.PI / 180, L = i % 5 ? 8 : 16;
    ticks += `<line x1="${200 + 146 * Math.cos(a)}" y1="${200 + 146 * Math.sin(a)}" x2="${200 + (146 - L) * Math.cos(a)}" y2="${200 + (146 - L) * Math.sin(a)}" stroke="#6f675d" stroke-width="${i % 5 ? 1 : 2}"/>`;
  }
  return `<svg class="gauge" viewBox="0 0 400 220" role="img" aria-label="Suspicion ${v} out of 100">
    ${arc(0, 36, '#2f7d5a')}${arc(36, 72, '#5c8a3a')}${arc(72, 108, '#b88a24')}${arc(108, 144, '#c8562a')}${arc(144, 180, '#e0391b')}
    ${ticks}
    <text x="24" y="218">TRUTH</text><text x="338" y="218">LIE</text>
    <g class="needle" style="transform:rotate(-90deg)" data-to="${ang}"><path d="M200 200 L197 70 L200 52 L203 70 Z" fill="#f3ede4"/></g>
    <circle cx="200" cy="200" r="13" fill="#f3ede4"/><circle cx="200" cy="200" r="5" fill="#ff4b2b"/>
  </svg>`;
}

function stepVerdict(b) {
  const res = R.result;
  if (!res) { setStep(3); return; }
  const tt = R.mode === 'tt';
  const top = tt ? res.clips[res.pick].score.suspicion : res.clips[0].score.suspicion;
  const vl = E.verdictLabel(top);
  b.innerHTML = `
    <div class="kicker">Step 5 of 5 · ${esc(R.player)}</div>
    <div class="verdict card">
      <div class="kicker">The machine says</div>
      <div class="stamp" id="stamp">FOR FUN</div>
      ${gaugeSVG(top)}
      <div class="score"><span id="num">0</span><small>/100</small></div>
      <div class="vlabel ${vl.k}">${tt ? 'Statement ' + (res.pick + 1) + ' is the lie' : esc(vl.t)}</div>
      <p class="small">${tt ? 'It moved the needle most: ' + esc(vl.t.toLowerCase()) + '.' : esc(vl.d)}</p>
      ${tt ? `<div class="triple">${res.clips.map((c, i) => `<button class="t ${i === res.pick ? 'pick' : ''}" data-sel="${i}" style="color:inherit;font:inherit;cursor:pointer"><div class="k">STATEMENT ${i + 1}</div><div class="n">${c.score.suspicion}</div><div class="p">${i === res.pick ? 'THE LIE?' : ''}</div></button>`).join('')}</div>` : ''}
      ${res.aiErr ? `<div class="sp"></div><div class="err" style="text-align:left">The AI part did not work: ${esc(res.aiErr)} The face and voice reads still count.</div>` : ''}
    </div>
    <div class="sp"></div>
    <div id="reveal"></div>
    <div class="sp"></div>
    ${tt ? `<div class="seg" id="selSeg">${res.clips.map((c, i) => `<button data-sel="${i}" class="${i === R.sel ? 'on' : ''}">Statement ${i + 1}</button>`).join('')}</div>` : ''}
    <div class="vtabs" id="vtabs">${[['tells', 'Tells'], ['poly', 'Polygraph'], ['words', 'Words'], ['det', 'Detective'], ['next', 'Ask next']].map(([k, l]) => `<button data-t="${k}" class="${R.tab === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div id="tabBody"></div>`;
  // animate
  requestAnimationFrame(() => setTimeout(() => {
    const n = $('.needle'); if (n) n.style.transform = `rotate(${n.dataset.to}deg)`;
    const st = $('#stamp'); st && st.classList.add('on');
    const num = $('#num'); const t0 = performance.now();
    const tick = () => { const p = Math.min(1, (performance.now() - t0) / 1600); num.textContent = Math.round(top * (1 - Math.pow(1 - p, 3))); if (p < 1) requestAnimationFrame(tick); };
    tick();
  }, 120));
  b.onclick = e => {
    const s = e.target.closest('[data-sel]');
    if (s) { R.sel = +s.dataset.sel; $$('#selSeg button').forEach(x => x.classList.toggle('on', +x.dataset.sel === R.sel)); renderTab(); return; }
    const t = e.target.closest('[data-t]');
    if (t) { R.tab = t.dataset.t; $$('#vtabs button').forEach(x => x.classList.toggle('on', x.dataset.t === R.tab)); renderTab(); }
  };
  renderReveal();
  renderTab();
  dock(`<button class="btn ghost big" id="again">New round</button><a class="btn light big" href="#board">Scores</a>`);
  $('#again').onclick = async () => {
    if (!R.saved && !(await ask('Start over without saving this round to the scores?', 'Start over', 'Keep it'))) return;
    const keep = R; newRound(keep); R.player = ''; vRound();
  };
}

function renderReveal() {
  const el = $('#reveal'); if (!el) return;
  const tt = R.mode === 'tt';
  if (R.truth == null) {
    el.innerHTML = `<div class="reveal fade"><div class="kicker">${esc(R.player)}, it's time</div><h3 class="h2" style="margin:6px 0 12px">Reveal the <em>truth.</em></h3>
      <div class="row">${tt ? [1, 2, 3].map(i => `<button class="btn" data-truth="${i}">The lie was #${i}</button>`).join('') : `<button class="btn" data-truth="truth">It was true</button><button class="btn primary" data-truth="lie">It was a lie</button>`}</div></div>`;
    el.onclick = e => { const t = e.target.closest('[data-truth]'); if (!t) return; R.truth = t.dataset.truth; saveRound(); renderReveal(); };
    return;
  }
  const right = R.result.machineGuess === R.truth;
  const truthTxt = tt ? 'The lie was statement ' + R.truth : (R.truth === 'lie' ? 'It was a lie' : 'It was true');
  el.innerHTML = `<div class="reveal fade">
    <div class="kicker">${esc(truthTxt)}</div>
    <div class="outcome ${right ? 'win' : 'lose'}">${right ? 'The machine got it.' : esc(R.player) + ' fooled the machine.'}</div>
    ${R.jurors.some(j => j.guess) ? `<div class="sp"></div>${R.jurors.filter(j => j.guess).map(j => `<div class="jrow"><span class="nm">${esc(j.name)}</span><span class="small">${tt ? '#' + esc(j.guess) : esc(j.guess)}</span><span class="badge ${j.guess === R.truth ? 'ok' : 'no'}">${j.guess === R.truth ? 'RIGHT' : 'FOOLED'}</span></div>`).join('')}` : ''}
    <p class="small" style="margin-top:12px">${R.result.demo ? 'This was a demo, so it is not saved to Scores.' : 'Saved to Scores.'} ${right ? 'Lucky, or good? Over many rounds it should hover near a coin flip.' : 'Remember, a coin flip would get about half of these.'}</p>
    <button class="link" id="undo">Change the answer</button>
  </div>`;
  $('#undo').onclick = () => { R.truth = null; unsaveRound(); renderReveal(); };
}
function saveRound() {
  const res = R.result;
  if (res.demo) { R.saved = true; return; }
  const rs = store.rounds().filter(r => r.id !== R.id);
  const sus = res.clips.map(c => c.score.suspicion);
  rs.unshift({
    id: R.id, at: Date.now(), mode: R.mode, player: R.player, prompt: R.prompt,
    sus, machineGuess: res.machineGuess, truth: R.truth, machineRight: res.machineGuess === R.truth,
    jury: R.jurors.filter(j => j.guess).map(j => ({ name: j.name, guess: j.guess, right: j.guess === R.truth })),
    thumb: res.clips[0].thumb || '', top: res.clips[R.mode === 'tt' ? res.pick : 0].score.tells.slice(0, 2).map(t => t.name)
  });
  store.setRounds(rs.slice(0, 300));
  R.saved = true;
}
function unsaveRound() { store.setRounds(store.rounds().filter(r => r.id !== R.id)); R.saved = false; }

let polyCleanup = null;
function renderTab() {
  const body = $('#tabBody'); if (!body) return;
  if (polyCleanup) { polyCleanup(); polyCleanup = null; }
  const c = R.result.clips[R.mode === 'tt' ? R.sel : 0];
  const sc = c.score;
  const tab = R.tab;
  if (tab === 'tells') {
    if (!sc.tells.length) { body.innerHTML = `<div class="empty">No tells could be read. Check that the face is visible and the sound is on.</div>`; return; }
    const by = g => sc.tells.filter(t => t.group === g);
    const names = { face: 'Face', voice: 'Voice', words: 'Words' };
    body.innerHTML = `<div class="card flat fade">${R.result.base ? '<p class="small" style="margin-top:0">Compared with the warm-up clip.</p>' : R.mode === 'tt' ? '<p class="small" style="margin-top:0">Compared with the other two statements.</p>' : '<p class="small" style="margin-top:0">No warm-up, so these compare with typical numbers. A warm-up clip makes this fairer.</p>'}
      ${['face', 'voice', 'words'].filter(g => by(g).length).map(g => `<div class="grp">${names[g]}</div>` + by(g).map(t => `
        <div class="tell"><span class="nm">${esc(t.name)}</span><span class="val">${esc(t.value)}${t.unit ? ' <small>' + esc(t.unit) + '</small>' : ''}${t.base !== '' && t.base != null ? ' <small>vs ' + esc(t.base) + '</small>' : ''}</span>
        <div class="meter"><i style="width:${Math.round(t.score * 100)}%"></i></div>
        <span class="say">${esc(t.say)}</span>
        ${t.moments && t.moments.length ? `<div class="at">${t.moments.slice(0, 8).map(m => `<button data-seek="${m}">${fmtT(m)}</button>`).join('')}</div>` : ''}</div>`).join('')).join('')}
      ${!sc.groups.includes('words') ? `<div class="grp">Words</div><p class="small">${AI.settings().key ? 'No transcript came back for this clip.' : 'Add an OpenRouter key in Settings for transcripts and word tells. Recording in Chrome on a computer also gives free live captions.'}</p>` : ''}
    </div>
    <div class="sp"></div>
    <div class="player"><video id="pv" controls playsinline></video></div>`;
    mountPlayer();
    body.onclick = e => { const s = e.target.closest('[data-seek]'); if (s) seekPlayer(+s.dataset.seek); };
  } else if (tab === 'poly') {
    body.innerHTML = `<div class="player fade"><video id="pv" controls playsinline></video></div><div class="sp"></div>
      <div class="poly paper"><canvas id="polyCv"></canvas></div>
      <div class="legend"><span><i style="background:#e0391b"></i>Voice pitch</span><span><i style="background:#2a241d"></i>Loudness</span><span><i style="background:#2f6fd6"></i>Face activity</span><span><i style="background:#c98a12"></i>Hot spots</span></div>
      <p class="small">Tap the trace to jump the video there. Marks along the bottom show blinks, eye darts, pitch jumps, pauses and flash smiles.</p>`;
    mountPlayer();
    polyCleanup = drawPoly($('#polyCv'), c);
  } else if (tab === 'words') {
    if (!c.transcript) { body.innerHTML = `<div class="empty fade">No transcript for this clip.<br><span class="small">${AI.settings().key ? 'The AI did not return one.' : 'Add an OpenRouter key in Settings, or record in Chrome on a computer for free live captions.'}</span></div>`; return; }
    let html = esc(c.transcript);
    const W = c.words || {};
    (W.sincereList || []).forEach(w => { html = html.replace(new RegExp('\\b(' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, '(?:\'|&#39;|’)') + ')\\b', 'gi'), '<mark class="s">$1</mark>'); });
    (W.hedgeList || []).forEach(w => { html = html.replace(new RegExp('\\b(' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, '(?:\'|&#39;|’)') + ')\\b', 'gi'), '<mark>$1</mark>'); });
    body.innerHTML = `<div class="card flat fade"><div class="kicker">${c.tSource === 'ai' ? 'Heard by the AI' : 'Live captions'}</div><p class="transcript">${html}</p>
      <div class="legend"><span><i style="background:var(--amber)"></i>Hedging</span><span><i style="background:var(--red)"></i>Honesty claims</span></div></div>
      ${c.aiTells && c.aiTells.length ? `<div class="sp"></div><div class="card flat"><div class="kicker">What the detective noticed</div>${c.aiTells.map(t => `<div class="tell"><span class="nm">${esc(t.tell)}</span><span></span><span class="say">${t.quote ? '“' + esc(t.quote) + '” · ' : ''}${esc(t.why)}</span></div>`).join('')}</div>` : ''}`;
  } else if (tab === 'det') {
    const ai = R.result.ai;
    const local = localDetective(c, R.mode === 'tt' ? R.sel : 0);
    body.innerHTML = `<div class="detective fade"><div class="kicker">${ai ? 'The detective · ' + esc(R.result.aiModel) : 'The detective · built-in'}</div>
      <p>${esc(ai && ai.detective ? ai.detective : local)}</p>
      ${ai && R.mode === 'tt' && ai.pick ? `<p style="font-size:17px;margin-top:12px"><b>Detective's pick: #${esc(ai.pick)}.</b> ${esc(ai.pick_reason || '')}</p>` : ''}</div>
      ${!ai ? `<p class="small">Add an OpenRouter key in Settings and the AI detective listens to the story itself.</p>` : ''}`;
  } else if (tab === 'next') {
    const ai = R.result.ai;
    const qs = ai && Array.isArray(ai.followups) && ai.followups.length ? ai.followups : [];
    body.innerHTML = `<div class="fade"><p class="small" style="margin-top:0">Want a better shot than the needle? Ask these out loud. Research on interviewing finds that unexpected questions and telling it backwards are harder for someone who made the story up.</p>
      <ol class="qlist">${qs.map(q => `<li>${esc(q)}</li>`).join('')}
      <li>Tell the whole thing again, backwards, starting from the end.</li>
      <li>What's one thing you could hear or smell right then that you haven't mentioned?</li>
      <li>Who else was there, and what would they say happened?</li></ol></div>`;
  }
}

function localDetective(c, idx) {
  const top = c.score.tells.filter(t => t.score >= 0.35).slice(0, 3);
  const s = c.score.suspicion;
  const who = R.player || 'Our suspect';
  if (!top.length) return `${who} sat in the hot seat like it was a lawn chair. Steady eyes, steady voice, nothing jumped. Either that was the truth, or we're dealing with a professional.`;
  const bits = top.map(t => t.name.toLowerCase());
  const list = bits.length > 1 ? bits.slice(0, -1).join(', ') + ' and ' + bits.slice(-1) : bits[0];
  const open = s >= 60 ? 'Well, well.' : s >= 40 ? 'Interesting.' : 'Mostly calm, but not spotless.';
  const close = s >= 60 ? 'My gut says this story has a few rooms that were never built.' : s >= 40 ? 'Could be nerves. Could be invention. I want to hear it backwards.' : 'If that was a lie, it was a good one.';
  return `${open} ${R.mode === 'tt' ? 'Statement ' + (idx + 1) + ' is where' : 'This is where'} the needle moved: ${list}. ${top[0].say} ${close}`;
}

let pvUrl = null;
function mountPlayer() {
  const v = $('#pv'); if (!v) return;
  const blob = R.result.blobs[R.mode === 'tt' ? R.sel : 0];
  if (!blob) { v.closest('.player').style.display = 'none'; return; }
  if (pvUrl) URL.revokeObjectURL(pvUrl);
  pvUrl = URL.createObjectURL(blob);
  v.src = pvUrl;
}
function seekPlayer(t) {
  const v = $('#pv'); if (!v) return;
  v.currentTime = Math.max(0, t - 0.5);
  v.play().catch(() => {});
  v.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function drawPoly(cv, c) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const dur = c.dur || (c.voice ? c.voice.dur : 1) || 1;
  const v = $('#pv');
  let raf = 0;
  // face activity per frame
  const fa = [];
  if (c.faceRaw) {
    const fr = c.faceRaw.frames;
    for (let i = 1; i < fr.length; i++) {
      const a = fr[i], b = fr[i - 1];
      if (!a.face || !b.face) { fa.push({ t: a.t, y: null }); continue; }
      fa.push({ t: a.t, y: Math.min(1, Math.abs(a.gx - b.gx) * 2 + Math.abs(a.gy - b.gy) * 2 + a.blink * 0.5 + Math.abs(a.yaw - b.yaw) * 6 + a.press * 0.3) });
    }
  }
  const draw = () => {
    const W = cv.clientWidth * dpr, H = cv.clientHeight * dpr;
    if (cv.width !== W) { cv.width = W; cv.height = H; }
    const g = cv.getContext('2d');
    g.clearRect(0, 0, W, H);
    const X = t => 10 * dpr + (W - 20 * dpr) * Math.min(1, Math.max(0, t / dur));
    const band = (y0, y1) => ({ y0: y0 * H, y1: y1 * H });
    const pitchB = band(0.06, 0.40), loudB = band(0.44, 0.62), faceB = band(0.64, 0.84);
    // heat
    if (c.heat) {
      const bins = c.heat; let mx = 0; bins.forEach(x => mx = Math.max(mx, x));
      bins.forEach((x, i) => { if (!x) return; g.fillStyle = `rgba(201,138,18,${Math.min(0.32, x / (mx || 1) * 0.32)})`; g.fillRect(X(i / 4), 0, Math.max(2, X((i + 1) / 4) - X(i / 4)), H * 0.86); });
    }
    g.lineJoin = 'round';
    const line = (pts, B, col, lw, lo, hi) => {
      g.beginPath(); let on = false;
      pts.forEach(p => {
        if (p.y == null) { on = false; return; }
        const y = B.y1 - (B.y1 - B.y0) * Math.min(1, Math.max(0, (p.y - lo) / (hi - lo)));
        if (!on) { g.moveTo(X(p.t), y); on = true; } else g.lineTo(X(p.t), y);
      });
      g.strokeStyle = col; g.lineWidth = lw * dpr; g.stroke();
    };
    if (c.voice) {
      line(c.voice.trace.map(p => ({ t: p.t, y: p.p })), pitchB, '#e0391b', 1.8, -8, 8);
      line(c.voice.trace.map(p => ({ t: p.t, y: p.e })), loudB, 'rgba(42,36,29,.8)', 1.1, 0, 1);
    }
    if (fa.length) line(fa, faceB, '#2f6fd6', 1.3, 0, 1);
    // event marks
    const mk = (t, col, h, w = 1.6) => { g.strokeStyle = col; g.lineWidth = w * dpr; g.beginPath(); g.moveTo(X(t), H - 4 * dpr); g.lineTo(X(t), H - (4 + h) * dpr); g.stroke(); };
    if (c.face && c.face.ok) { c.face.blinks.forEach(t => mk(t, '#2f6fd6', 8)); c.face.shifts.forEach(t => mk(t, '#7aa6e8', 12)); c.face.microSmiles.forEach(t => mk(t, '#c98a12', 18, 2.4)); }
    if (c.voice) {
      c.voice.spikes.forEach(s => mk(s.t, '#e0391b', 22, 2.4));
      c.voice.pauses.forEach(p => { g.fillStyle = 'rgba(42,36,29,.25)'; g.fillRect(X(p.t), H - 30 * dpr, X(p.t + p.d) - X(p.t), 4 * dpr); });
    }
    g.fillStyle = '#7b6a52'; g.font = `600 ${10 * dpr}px JetBrains Mono, monospace`;
    g.fillText('PITCH', 12 * dpr, pitchB.y0 + 10 * dpr); g.fillText('LOUD', 12 * dpr, loudB.y0 + 10 * dpr); g.fillText('FACE', 12 * dpr, faceB.y0 + 10 * dpr);
    for (let s = 0; s <= dur; s += dur > 30 ? 10 : 5) g.fillText(fmtT(s), X(s) + 2 * dpr, H - 34 * dpr);
    if (v && !isNaN(v.currentTime)) {
      g.strokeStyle = '#0e0d0c'; g.lineWidth = 1.5 * dpr; g.beginPath(); g.moveTo(X(v.currentTime), 0); g.lineTo(X(v.currentTime), H); g.stroke();
    }
  };
  const loop = () => { draw(); raf = requestAnimationFrame(loop); };
  loop();
  const onTap = e => {
    const r = cv.getBoundingClientRect();
    const t = (e.clientX - r.left - 10) / (r.width - 20) * dur;
    if (v) { v.currentTime = Math.max(0, Math.min(dur, t)); }
  };
  cv.addEventListener('pointerdown', onTap);
  return () => { cancelAnimationFrame(raf); cv.removeEventListener('pointerdown', onTap); };
}

/* ======================= LIP READER ======================= */
let L = null;
const LIP_SYS = `You are an expert lip reader. You get contact sheets of consecutive video frames cropped to one person's mouth, taken at a fixed frame rate. Frames are numbered in yellow, and run left to right, top to bottom, across sheets in order. There is no audio.

Read the words from mouth shapes alone. Be honest about what lip reading can do: many sounds look alike (p/b/m, f/v, t/d/n/s/z, k/g, ch/j/sh), so use the context hint and common sense to choose likely words. Where you cannot read a stretch, write [...] instead of inventing. If the mouth barely moves, say the person is probably not talking.

Return only JSON:
{"text":"best full reading","segments":[{"start":0,"end":0,"text":"","confidence":0.0,"alternatives":[""]}],"confidence":"low|medium|high","notes":"one sentence on what made it hard or easy"}
start and end are seconds from the start of the clip. confidence per segment is 0 to 1.`;
const HEARD_SYS = `Transcribe this audio word for word. Return only JSON: {"text":""}. If there is no speech, return {"text":""}.`;

function vLips() {
  if (!L) L = { clip: null, step: 'pick', hint: '', compare: true };
  const hasKey = !!AI.settings().key;
  view.innerHTML = `
  <div class="fade">
    <div class="kicker">Extra · read my lips</div>
    <h2 class="h2">Lip <em>Reader</em></h2>
    <p class="lede">Record or upload a short clip of someone talking, sound on or off. TELLS crops the mouth frame by frame and the AI reads what was said from mouth shapes alone.</p>
    <p class="small">Honest note: even expert human lip readers catch maybe a third to half of the words, because lots of sounds look the same on the lips. A topic hint helps a lot. ${hasKey ? '' : '<b>This part needs your OpenRouter key in Settings.</b> Without it you still get the mouth cam.'}</p>
    <div class="sp"></div>
    <div id="lipBody"></div>
  </div>`;
  renderLips();
}
function renderLips() {
  const b = $('#lipBody'); if (!b) return;
  if (!L.clip) {
    b.innerHTML = `<div class="grid2">
      <button class="card" data-a="rec" style="text-align:left"><div class="h3">${ICON.cam.replace('<svg', '<svg style="width:22px;height:22px;fill:none;stroke:var(--red);stroke-width:2;vertical-align:-5px;margin-right:6px"')}Record a clip</div><p class="small">Up to 30 seconds. Say something, or just mouth it silently.</p></button>
      <button class="card" data-a="up" style="text-align:left"><div class="h3">${ICON.up.replace('<svg', '<svg style="width:22px;height:22px;fill:none;stroke:var(--red);stroke-width:2;vertical-align:-5px;margin-right:6px"')}Upload a clip</div><p class="small">A face-on video of you or a friend who's playing. First 30 seconds get read.</p></button></div>`;
    b.onclick = async e => {
      const a = e.target.closest('[data-a]'); if (!a) return;
      const c = a.dataset.a === 'rec' ? await recordClip({ prompt: 'Say anything. Or mouth it with no sound and see if the machine can read it.', kicker: 'Lip reader', max: 30 }) : await uploadClip();
      if (!c) return;
      if (!(await primeClip(c))) return;
      L.clip = c; L.res = null; L.heard = null; L.sheets = null; L.crops = null;
      renderLips();
    };
    return;
  }
  const c = L.clip;
  b.innerHTML = `
    <div class="clipcard has"><div class="thumb" style="background-image:url(${c.thumb})"></div><div class="meta"><b>Your clip</b><span class="small">${fmtT(c.dur)}${c.dur > 30 ? ' · first 30 s get read' : ''}</span>
      <div class="acts" style="margin-top:8px"><button class="btn sm ghost" data-a="new">Use another clip</button></div></div></div>
    <div class="field"><label for="hint">Topic hint (optional, helps a lot)</label><input class="input" id="hint" placeholder="e.g. ordering pizza, a football game, a birthday" value="${esc(L.hint)}" maxlength="120"></div>
    <label class="check"><input type="checkbox" id="cmp" ${L.compare ? 'checked' : ''}><span>Also transcribe the sound separately, to see how close the lip reading got</span></label>
    <div class="sp"></div>
    <div id="lipRun"></div>`;
  $('#hint').oninput = e => { L.hint = e.target.value; };
  $('#cmp').onchange = e => { L.compare = e.target.checked; };
  b.onclick = e => { const a = e.target.closest('[data-a="new"]'); if (a) { L.clip = null; renderLips(); } };
  if (L.crops) showLipResult(); else {
    dock(`<button class="btn primary big" id="read">Read lips ${ICON.arrow}</button>`);
    $('#read').onclick = runLips;
  }
}

async function runLips() {
  const box = $('#lipRun');
  dock(`<button class="btn ghost big" id="stopL">Stop</button>`);
  const ctl = new AbortController();
  $('#stopL').onclick = () => ctl.abort();
  const prev = leaving; leaving = () => { prev && prev(); ctl.abort(); };
  box.innerHTML = `<div class="mouthcam"><canvas id="mc" width="384" height="256"></canvas><span class="tag" id="mcTag">LOADING</span></div><ul class="tasks" id="ltasks">
    <li data-k="f">Finding the mouth in every frame<em></em></li><li data-k="ai">${AI.settings().key ? 'Reading the lips' : 'Reading the lips (needs an AI key)'}<em></em></li>${L.compare ? '<li data-k="h">Transcribing the sound to compare<em></em></li>' : ''}</ul>`;
  const mark = (k, cls, note) => { const li = $(`#ltasks [data-k="${k}"]`); if (li) { li.className = cls; if (note != null) li.querySelector('em').textContent = note; } };
  try {
    mark('f', 'run');
    const prep = await E.prepVideo(L.clip.blob);
    const mc = $('#mc'), g = mc.getContext('2d');
    const fa = await E.analyzeFace(prep, {
      fps: 10, mouth: true, maxSeconds: 30, signal: ctl.signal,
      onFrame: info => {
        g.fillStyle = '#000'; g.fillRect(0, 0, mc.width, mc.height);
        if (info.crop && info.crop.canvas) g.drawImage(info.crop.canvas, 0, 0, mc.width, mc.height);
        const tg = $('#mcTag'); if (tg) tg.textContent = 'SCANNING · ' + fmtT(info.t) + ' / ' + fmtT(info.dur);
      }
    }).catch(e => { E.release(prep); throw e; });
    E.release(prep);
    L.crops = fa.crops; L.fps = fa.fps; L.dur = fa.dur; L.frames = fa.frames;
    const found = fa.crops.filter(x => x.canvas).length;
    mark('f', found ? 'ok' : 'skip', found + ' of ' + fa.crops.length + ' frames');
    if (!found) throw new Error('No face showed up clearly enough to find the mouth. Try a closer, face-on clip in good light.');
    playMouth(g);
    L.sheets = E.lipSheets(fa.crops, fa.fps);
    if (AI.settings().key) {
      mark('ai', 'run');
      const hint = (L.hint || '').trim();
      const parts = [{ type: 'text', text: `Frame rate: ${fa.fps} frames per second. ${L.sheets.length} sheet(s). ` + L.sheets.map((s, i) => `Sheet ${i + 1}: frames ${s.first} to ${s.first + s.frames - 1}, ${r1(s.start)} s to ${r1(s.end)} s.`).join(' ') + (hint ? `\nContext hint from the players: ${hint}` : '\nNo context hint.') }];
      L.sheets.forEach(s => parts.push({ type: 'image_url', image_url: { url: s.url } }));
      try { const r = await AI.ask({ kind: 'lips', system: LIP_SYS, parts, maxTokens: 2000, signal: ctl.signal }); L.res = r.data; L.model = r.model; mark('ai', 'ok', r.cost ? '$' + r.cost.toFixed(3) : ''); }
      catch (e) { if (e && e.name === 'AbortError') throw e; L.err = e.message; mark('ai', 'skip', 'did not work'); }
      if (L.compare) {
        mark('h', 'run');
        const aud = await E.decodeAudio(L.clip.blob);
        const v = aud ? E.analyzeVoice(aud) : null;
        if (!aud || !v || !v.loud) mark('h', 'skip', 'no clear sound');
        else {
          try { const r = await AI.ask({ kind: 'heard', system: HEARD_SYS, parts: [{ type: 'text', text: 'Transcribe.' }], audio: [{ data: E.b64(E.toWav(aud, 30)), format: 'wav' }], maxTokens: 800, signal: ctl.signal }); L.heard = r.data.text || ''; mark('h', 'ok'); }
          catch (e) { if (e && e.name === 'AbortError') throw e; mark('h', 'skip', 'did not work'); }
        }
      }
    } else { mark('ai', 'skip', 'no key'); if (L.compare) mark('h', 'skip', 'no key'); }
    leaving = prev;
    $('#dock') && $('#dock').remove();
    showLipResult();
  } catch (e) {
    $('#dock') && $('#dock').remove();
    if (e && e.name === 'AbortError') { L.crops = null; renderLips(); return; }
    box.insertAdjacentHTML('beforeend', `<div class="sp"></div><div class="err">${esc(e.message || 'Something went wrong.')}</div>`);
    L.crops = null;
    dock(`<button class="btn primary big" id="read">Try again</button>`); $('#read').onclick = runLips;
  }
}

let mouthRaf = 0;
function playMouth(g) {
  cancelAnimationFrame(mouthRaf);
  const crops = L.crops; if (!crops || !crops.length) return;
  const t0 = performance.now();
  const loop = () => {
    if (!g.canvas.isConnected) return;
    const t = ((performance.now() - t0) / 1000) % (L.dur || 1);
    const i = Math.min(crops.length - 1, Math.floor(t * L.fps));
    const cr = crops[i];
    g.fillStyle = '#000'; g.fillRect(0, 0, g.canvas.width, g.canvas.height);
    if (cr.canvas) g.drawImage(cr.canvas, 0, 0, g.canvas.width, g.canvas.height);
    const tag = $('#mcTag'); if (tag) tag.textContent = 'MOUTH CAM · ' + fmtT(t);
    mouthRaf = requestAnimationFrame(loop);
  };
  loop();
}

function overlap(a, b) {
  const W = s => (s || '').toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean);
  const x = W(a), y = W(b);
  if (!x.length || !y.length) return null;
  const dp = Array.from({ length: x.length + 1 }, () => new Array(y.length + 1).fill(0));
  for (let i = 1; i <= x.length; i++) for (let j = 1; j <= y.length; j++) dp[i][j] = x[i - 1] === y[j - 1] ? dp[i - 1][j - 1] + 1 : Math.max(dp[i - 1][j], dp[i][j - 1]);
  return dp[x.length][y.length] / y.length;
}

function showLipResult() {
  const box = $('#lipRun'); if (!box) return;
  const r = L.res;
  const segs = r && Array.isArray(r.segments) ? r.segments : [];
  const confMap = { low: 0.25, medium: 0.55, high: 0.85 };
  const ov = r && L.heard ? overlap(r.text, L.heard) : null;
  // mouth activity timeline
  const act = (L.frames || []).map(f => f.face ? Math.min(1, (f.open || 0) * 6) : 0);
  box.innerHTML = `
    <div class="mouthcam fade"><canvas id="mc" width="384" height="256"></canvas><span class="tag" id="mcTag">MOUTH CAM</span></div>
    <div class="film">${(L.sheets || []).map(s => `<img src="${s.url}" alt="Mouth frames ${s.first} to ${s.first + s.frames - 1}">`).join('')}</div>
    <div class="poly paper" style="height:54px"><canvas id="actCv" style="height:54px"></canvas></div>
    <p class="small">Mouth opening over time. Flat stretches mean no talking.</p>
    <div class="sp"></div>
    ${r ? `<div class="card fade"><div class="kicker">The lips said · ${esc(L.model)}</div>
        <div class="lipout">${esc(r.text || '[...]').replace(/\[\.\.\.\]/g, '<span class="q">[…]</span>')}</div>
        <div class="sp"></div>
        <div class="conf"><span class="small">Confidence</span><div class="m"><i style="width:${Math.round((confMap[r.confidence] || 0.25) * 100)}%"></i></div><span class="mono small">${esc(r.confidence || 'low')}</span></div>
        ${r.notes ? `<p class="small">${esc(r.notes)}</p>` : ''}</div>
      ${L.heard != null ? `<div class="sp"></div><div class="card flat fade"><div class="kicker">What the sound says</div><p class="quote">${esc(L.heard || '(no speech)')}</p>
        ${ov != null ? `<div class="conf"><span class="small">Lips matched</span><div class="m"><i style="width:${Math.round(ov * 100)}%;background:var(--mint)"></i></div><span class="mono small">${Math.round(ov * 100)}% of words</span></div>` : ''}</div>` : ''}
      ${segs.length ? `<div class="sp"></div><div class="seglist">${segs.map(s => `<div><span class="ts">${fmtT(s.start)}</span><span class="tx">${esc(s.text)}${s.alternatives && s.alternatives.filter(Boolean).length ? `<br><span class="small">or: ${s.alternatives.filter(Boolean).map(esc).join(' · ')}</span>` : ''}</span><span class="cf" style="color:${s.confidence >= 0.6 ? 'var(--mint)' : s.confidence >= 0.35 ? 'var(--amber)' : 'var(--red)'}">${Math.round((s.confidence || 0) * 100)}%</span></div>`).join('')}</div>` : ''}`
    : `<div class="note">${L.err ? 'The lip reading did not work: ' + esc(L.err) : 'Add your OpenRouter key in Settings and TELLS will read these mouth frames for you.'}</div>`}`;
  playMouth($('#mc').getContext('2d'));
  const ac = $('#actCv'), dpr = Math.min(2, devicePixelRatio || 1);
  ac.width = ac.clientWidth * dpr; ac.height = 54 * dpr;
  const g = ac.getContext('2d');
  g.beginPath();
  act.forEach((a, i) => { const x = i / Math.max(1, act.length - 1) * ac.width, y = ac.height - 6 * dpr - a * (ac.height - 12 * dpr); i ? g.lineTo(x, y) : g.moveTo(x, y); });
  g.strokeStyle = '#2f6fd6'; g.lineWidth = 1.6 * dpr; g.stroke();
  dock(`<button class="btn ghost big" id="again">New clip</button>${AI.settings().key ? '<button class="btn light big" id="reread">Read again</button>' : '<a class="btn light big" href="#settings">Add AI key</a>'}`);
  $('#again').onclick = () => { L.clip = null; L.crops = null; L.res = null; L.heard = null; renderLips(); };
  const rr = $('#reread'); if (rr) rr.onclick = () => { L.crops = null; L.res = null; L.heard = null; renderLips(); };
}


/* ======================= DEMO ======================= */
/* A made-up round so anyone can see what a verdict looks like before recording. */
function synthClip(nervous, dur) {
  let seed = nervous ? 7 : 3;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const sr = 16000, x = new Float32Array(sr * dur);
  let ph = 0;
  const gaps = nervous ? [[0, 2.2], [6.1, 7.9], [12.4, 13.3]] : [[0, 0.7], [8.2, 8.8]];
  const jumps = nervous ? [[4.0, 4.5], [10.2, 10.9], [15.0, 15.4]] : [];
  for (let i = 0; i < x.length; i++) {
    const t = i / sr;
    const talk = !gaps.some(([a, b]) => t >= a && t < b) && t < dur - 0.5;
    const f0 = (jumps.some(([a, b]) => t >= a && t < b) ? 165 : 118) + 6 * Math.sin(t * 2.7);
    ph += 2 * Math.PI * f0 / sr;
    let v = 0; for (let h = 1; h <= 6; h++) v += Math.sin(h * ph) / h;
    const env = talk ? Math.pow(0.55 + 0.45 * Math.sin(2 * Math.PI * (nervous ? 5.1 : 4) * t), 2) : 0;
    x[i] = 0.2 * v * env + (rnd() - 0.5) * 0.002;
  }
  const frames = [];
  let gx = 0, gy = 0, hx = 5, hy = 5;
  const blinkEvery = nervous ? 1.4 : 3.2;
  for (let t = 0; t < dur; t += 0.1) {
    if (rnd() < (nervous ? 0.12 : 0.04)) { gx = (rnd() - 0.5) * 0.9; gy = (rnd() - 0.5) * 0.6; } else { gx *= 0.8; gy *= 0.8; }
    hx += (rnd() - 0.5) * (nervous ? 0.004 : 0.02); hy += (rnd() - 0.5) * (nervous ? 0.004 : 0.02);
    const ph2 = (t % blinkEvery) / blinkEvery;
    const smile = nervous && [3.1, 9.4, 14.2].some(s => t >= s && t < s + 0.4) ? 0.6 : 0.1;
    frames.push({ t, face: true, blink: ph2 < 0.07 ? 0.9 : 0.05, gx, gy, yaw: gx * 0.1, pitch: 0, hx, hy, press: nervous && rnd() < 0.3 ? 0.5 : 0.1, smile, brow: 0.1, jaw: 0.2, open: 0.05 + rnd() * 0.08, mw: 0.4 });
  }
  const faceRaw = { fps: 10, dur, frames, crops: [], found: frames.length };
  const aud = { data: x, sr };
  return { faceRaw, face: E.faceFeatures(faceRaw), aud, voice: E.analyzeVoice(aud), dur };
}
function demoRound() {
  newRound();
  R.player = 'Demo Dan'; R.mode = 'tol'; R.prompt = 'Tell us about a time you met someone famous.'; R.warmup = true;
  R.jurors = [{ name: 'Ana', guess: 'lie' }, { name: 'Ben', guess: 'truth' }];
  const base = synthClip(false, 12), c = synthClip(true, 18);
  base.label = 'Warm-up'; c.label = 'The story';
  base.transcript = 'My name is Dan. I had eggs and toast this morning, and it is cold and grey outside right now.';
  c.transcript = 'So, honestly, um, I met Tom Hanks once. It was kind of at an airport, I think. He was, like, really nice, trust me. We basically talked for a while and then he left.';
  c.tSource = 'ai';
  [base, c].forEach(o => { o.words = E.wordFeatures(o.transcript); });
  c.aiScore = 72;
  c.aiTells = [{ tell: 'Honesty claim', quote: 'honestly… trust me', why: 'Two sales pitches for one short story.' }, { tell: 'Vague details', quote: 'kind of at an airport', why: 'Which airport? When? Real memories usually come with a place and a time.' }];
  c.score = E.scoreClip({ face: c.face, voice: c.voice, words: c.words, aiScore: c.aiScore }, { face: base.face, voice: base.voice, words: base.words });
  c.heat = E.heat(c, c.dur);
  c.thumb = '';
  R.clips = [{ blob: null, thumb: '', dur: c.dur, source: 'record' }];
  R.base = { blob: null, thumb: '', dur: base.dur, source: 'record' };
  R.result = {
    keys: ['c0'], clips: [c], base, pick: 0, machineGuess: c.score.suspicion >= 50 ? 'lie' : 'truth', demo: true,
    ai: { detective: 'Tom Hanks, at "kind of" an airport. Dan gave me two honesty pledges in four sentences and a voice that jumped every time the story got specific. My gut says this celebrity sighting happened on a screen, not in a terminal.', followups: ['Which airport, and where were you flying to?', 'What was Tom Hanks wearing?'] },
    aiModel: 'demo', blobs: [null]
  };
  R.sel = 0; R.tab = 'tells'; R.step = 4;
  go('#round');
}

/* ======================= SCORES ======================= */
function vBoard() {
  const rs = store.rounds();
  const done = rs.filter(r => r.truth != null);
  const mr = done.filter(r => r.machineRight).length;
  const coin = done.length ? Math.round(done.reduce((s, r) => s + (r.mode === 'tt' ? 1 / 3 : 0.5), 0) / done.length * 100) : 50;
  const jur = {};
  done.forEach(r => (r.jury || []).forEach(j => { const o = jur[j.name] || (jur[j.name] = { n: 0, right: 0 }); o.n++; if (j.right) o.right++; }));
  const ply = {};
  done.forEach(r => {
    const o = ply[r.player] || (ply[r.player] = { n: 0, lies: 0, fooled: 0, lieSus: [], truthSus: [], juryFooled: 0 });
    o.n++;
    const isLie = r.mode === 'tt' || r.truth === 'lie';
    if (isLie) o.lies++;
    if (!r.machineRight) o.fooled++;
    o.juryFooled += (r.jury || []).filter(j => !j.right).length;
    if (r.mode === 'tt') { r.sus.forEach((s, i) => (String(i + 1) === r.truth ? o.lieSus : o.truthSus).push(s)); }
    else (r.truth === 'lie' ? o.lieSus : o.truthSus).push(r.sus[0]);
  });
  const avg = a => a.length ? Math.round(a.reduce((s, x) => s + x, 0) / a.length) : null;
  const plist = Object.entries(ply).map(([n, o]) => ({ n, ...o, ls: avg(o.lieSus), ts: avg(o.truthSus) }));
  const poker = plist.filter(p => p.ls != null).sort((a, b) => a.ls - b.ls)[0];
  const sweaty = plist.filter(p => p.ts != null).sort((a, b) => b.ts - a.ts)[0];
  const sharp = Object.entries(jur).filter(([, o]) => o.n >= 2).sort((a, b) => b[1].right / b[1].n - a[1].right / a[1].n)[0];
  view.innerHTML = `<div class="fade">
    <div class="kicker">Scores</div><h2 class="h2">Who <em>fooled</em> whom</h2><div class="sp"></div>
    <div class="stats">
      <div class="stat"><div class="v">${done.length ? Math.round(mr / done.length * 100) + '%' : '—'}</div><div class="k">Machine right · ${mr}/${done.length}</div><div class="meterbar"><span style="width:${done.length ? mr / done.length * 100 : 0}%"></span></div><div class="small" style="margin-top:6px">Coin flip: ${coin}%</div></div>
      <div class="stat"><div class="v">${poker ? esc(poker.n) : '—'}</div><div class="k">Best poker face</div><div class="small" style="margin-top:6px">${poker ? 'Lowest needle while lying: ' + poker.ls : 'Needs a few lies first'}</div></div>
      <div class="stat"><div class="v">${sharp ? esc(sharp[0]) : '—'}</div><div class="k">Sharpest juror</div><div class="small" style="margin-top:6px">${sharp ? sharp[1].right + ' of ' + sharp[1].n + ' right' : 'Needs 2+ votes'}</div></div>
    </div>
    ${sweaty && sweaty.ts >= 50 ? `<div class="sp"></div><div class="note">Most nervous truth-teller: <b>${esc(sweaty.n)}</b>, needle at ${sweaty.ts} on average while telling the truth. Proof that nerves aren't lies.</div>` : ''}
    <div class="sp2"></div>
    <div class="grid2">
      <div class="card flat"><div class="kicker">In the hot seat</div>
        ${plist.length ? `<table class="table"><tr><th>Player</th><th class="n">Rounds</th><th class="n">Fooled machine</th><th class="n">Fooled jurors</th></tr>${plist.map(p => `<tr><td>${esc(p.n)}</td><td class="n">${p.n}</td><td class="n">${p.fooled}</td><td class="n">${p.juryFooled}</td></tr>`).join('')}</table>` : '<p class="small">No rounds with a reveal yet.</p>'}</div>
      <div class="card flat"><div class="kicker">The jury</div>
        ${Object.keys(jur).length ? `<table class="table"><tr><th>Juror</th><th class="n">Votes</th><th class="n">Right</th></tr>${Object.entries(jur).map(([n, o]) => `<tr><td>${esc(n)}</td><td class="n">${o.n}</td><td class="n">${Math.round(o.right / o.n * 100)}%</td></tr>`).join('')}<tr><td style="color:var(--muted)">The machine</td><td class="n">${done.length}</td><td class="n">${done.length ? Math.round(mr / done.length * 100) : 0}%</td></tr></table>` : '<p class="small">No jury votes yet.</p>'}</div>
    </div>
    <div class="sp2"></div>
    <div class="row"><div class="kicker">History</div>${rs.length ? '<button class="link" id="clearAll" style="margin-left:auto;color:var(--dim)">Clear all scores</button>' : ''}</div>
    <div class="sp"></div>
    <div class="hist">${rs.map(r => `<div class="h"><div class="sc" style="color:${r.machineRight ? 'var(--mint)' : 'var(--red)'}">${r.mode === 'tt' ? '#' + esc(r.machineGuess) : r.sus[0]}</div>
      <div class="tx"><b>${esc(r.player)} · ${r.mode === 'tt' ? 'Two Truths & a Lie' : 'Truth or Lie'}</b><span>${new Date(r.at).toLocaleDateString()} · ${r.truth == null ? 'not revealed' : (r.machineRight ? 'machine right' : 'machine fooled')} · ${esc(r.prompt)}</span></div>
      <button class="link" data-del="${r.id}" aria-label="Delete round" style="color:var(--dim);text-decoration:none;font-size:20px">×</button></div>`).join('') || '<div class="empty">Play a round and reveal the truth to start the scoreboard.</div>'}</div>
  </div>`;
  view.onclick = async e => {
    const d = e.target.closest('[data-del]');
    if (d) { store.setRounds(store.rounds().filter(r => r.id !== d.dataset.del)); vBoard(); return; }
    if (e.target.id === 'clearAll' && await ask('Delete every saved round? Players stay.', 'Delete all')) { store.setRounds([]); vBoard(); }
  };
}

/* ======================= HOW / SCIENCE ======================= */
function vHow() {
  view.onclick = null;
  view.innerHTML = `<div class="fade">
    <div class="kicker">Is it real?</div>
    <h2 class="h2">Short answer: <em>no.</em> That's what makes it a game.</h2>
    <p class="lede">TELLS measures real things in your video. What it can't do, and what nobody can do yet, is turn them into a reliable lie detector.</p>
    <div class="sp"></div>
    <div class="science">
      <div class="fact"><div class="big">54%</div><div><b>How often people spot lies.</b><br><span class="small">A review of 206 studies with about 24,000 judges found people sort lies from truths right about 54% of the time, barely better than a coin. (Bond & DePaulo, 2006)</span></div></div>
      <div class="fact"><div class="big">0</div><div><b>Pinocchio's nose.</b><br><span class="small">A review of 158 possible cues found no single sign that reliably gives liars away. Most cues were weak or did nothing. (DePaulo et al., 2003)</span></div></div>
      <div class="fact"><div class="big">μ</div><div><b>Micro-expressions don't help much.</b><br><span class="small">When researchers tested the best-known micro-expression training, people who took it did no better at catching lies than people who didn't. (Jordan et al., 2019)</span></div></div>
      <div class="fact"><div class="big">↺</div><div><b>What works a little better: hard questions.</b><br><span class="small">Asking someone to tell their story backwards, or for details they didn't plan, makes invented stories harder to keep up. (Vrij et al., 2008) That's why every verdict ends with questions to ask.</span></div></div>
    </div>
    <div class="sp2"></div>
    <div class="card flat"><div class="kicker">What the needle actually measures</div>
      <p><b>Face:</b> blink rate, eye darts, eye contact, head movement, pressed lips and quick flash smiles, read from 478 face points per frame by Google's MediaPipe face model, running on your device.</p>
      <p><b>Voice:</b> time to the first word, pauses, pitch and pitch jumps, talking speed and how shaky the voice is, worked out from the sound wave on your device.</p>
      <p><b>Words:</b> hedging, honesty claims like "trust me", how often they say "I", and how many concrete details they give. Needs a transcript.</p>
      <p>All of these go up with nerves, effort and excitement. A nervous truth-teller can max out the needle and a calm liar can sail through. Comparing against a warm-up clip makes it fairer, not accurate.</p></div>
    <div class="sp"></div>
    <div class="card flat"><div class="kicker">Privacy</div>
      <p>Your videos are read on this device and never uploaded by TELLS. Nothing is saved except names and scores. If you add an AI key, the clip's sound (and, in the lip reader, mouth pictures) goes to OpenRouter and the AI model you picked, to get transcripts and reads.</p>
      <p>Only play with people who are in on the game. TELLS is not for analyzing strangers, and its verdicts should never be used to accuse anyone of anything real.</p></div>
  </div>`;
}

/* ======================= SETTINGS ======================= */
function vSettings() {
  view.onclick = null;
  const s = AI.settings(), sp = AI.spend();
  const monthName = new Date().toLocaleString(undefined, { month: 'long' });
  view.innerHTML = `<div class="fade">
    <div class="kicker">Settings</div><h2 class="h2">Settings</h2><div class="sp"></div>
    <div class="card flat">
      <div class="kicker">AI (optional)</div>
      <p class="small">The face and voice reading is free and runs on your device. The AI adds transcripts, word tells, the detective and the lip reader. It runs on your own OpenRouter key, which stays in this browser.</p>
      <div class="field"><label for="sKey">OpenRouter key</label><div class="row" style="flex-wrap:nowrap"><input class="input" id="sKey" type="password" autocomplete="off" spellcheck="false" placeholder="sk-or-…" value="${esc(s.key)}"><button class="btn sm ghost" id="show">Show</button></div></div>
      <div class="field"><label for="sModel">Model (must hear audio and see pictures)</label><select class="input" id="sModel"><option>${esc(s.model)}</option></select><span class="small" id="sModelNote">Loading the model list…</span></div>
      <div class="field"><label for="sCap">Monthly spending cap, in dollars</label><input class="input" id="sCap" type="number" min="0.25" step="0.25" value="${s.cap}"></div>
      <div class="small"><b>$${sp.usd.toFixed(2)}</b> spent in ${monthName} of your $${s.cap.toFixed(2)} cap · ${sp.calls} call${sp.calls === 1 ? '' : 's'}. A round usually costs about a cent or two.</div>
      <div class="meterbar"><span style="width:${Math.min(100, sp.usd / s.cap * 100)}%;background:${sp.usd >= s.cap ? 'var(--red)' : 'var(--mint)'}"></span></div>
      <div class="sp"></div>
      <button class="btn primary" id="save">Save</button>
    </div>
    <div class="sp"></div>
    <div class="card flat">
      <div class="kicker">Recording</div>
      <label class="check"><input type="checkbox" id="sCaps" ${store.captions() ? 'checked' : ''} ${SR ? '' : 'disabled'}><span><b>Free live captions while recording</b><br><span class="small">${SR ? 'Uses the browser\'s own speech recognition (works best in Chrome on a computer). Gives word tells without an AI key. On some phones it can take over the microphone, so it starts off there.' : 'This browser has no built-in speech recognition.'}</span></span></label>
    </div>
    <div class="sp"></div>
    <div class="card flat">
      <div class="kicker">Data on this device</div>
      <p class="small">${store.players().length} player name${store.players().length === 1 ? '' : 's'}, ${store.rounds().length} saved round${store.rounds().length === 1 ? '' : 's'}, ${AI.cacheCount()} saved AI answer${AI.cacheCount() === 1 ? '' : 's'}.</p>
      <div class="row"><button class="btn sm ghost" id="clrP">Forget player names</button><button class="btn sm ghost" id="clrC">Clear saved AI answers</button></div>
    </div>
  </div>`;
  $('#show').onclick = () => { const k = $('#sKey'); k.type = k.type === 'password' ? 'text' : 'password'; $('#show').textContent = k.type === 'password' ? 'Show' : 'Hide'; };
  $('#save').onclick = () => { AI.save({ key: $('#sKey').value, model: $('#sModel').value, cap: $('#sCap').value }); spendPill(); toast('Saved'); };
  $('#sCaps').onchange = e => store.setCaptions(e.target.checked);
  $('#clrP').onclick = async () => { if (await ask('Forget all player names? Scores stay.', 'Forget')) { store.setPlayers([]); toast('Player names cleared'); vSettings(); } };
  $('#clrC').onclick = () => { AI.cacheClear(); toast('Saved AI answers cleared'); vSettings(); };
  AI.settleModels().then(({ list, model }) => {
    const sel = $('#sModel'); if (!sel) return;
    sel.innerHTML = list.map(m => `<option value="${esc(m.id)}" ${m.id === model ? 'selected' : ''}>${esc(m.name)}${m.inM ? ' · $' + r1(m.inM) + '/M in' : ''}</option>`).join('');
    $('#sModelNote').textContent = 'Only models that take both sound and pictures are listed. Gemini Flash is cheap and good at this.';
  }).catch(() => { const n = $('#sModelNote'); if (n) n.textContent = 'The model list did not load, so your saved choice stays.'; });
}

/* ---------- boot ---------- */
spendPill();
route();
// warm up the face model quietly once the page is idle
(window.requestIdleCallback || (f => setTimeout(f, 1500)))(() => { E.loadFace().catch(() => {}); });
