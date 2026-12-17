/* TELLS AI layer: runs on the owner's own OpenRouter key, kept only in this browser.
   Every answer is cached on this device, so reopening a result costs nothing.
   A monthly cap stops new requests once the month's spend reaches it. */
(function () {
  const API = 'https://openrouter.ai/api/v1';
  const LS = {
    get(k, d) { try { const v = localStorage.getItem('tl.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('tl.' + k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del(k) { try { localStorage.removeItem('tl.' + k); } catch (e) {} }
  };

  const DEFAULTS = {
    model: 'google/gemini-3.8-flash',
    cap: 2
  };
  /* The model has to hear audio and see pictures: Gemini Flash does both cheaply. */
  const PREFER_MAIN = [/gemini-3\.8-flash$/, /gemini-3\.\d-flash$/, /gemini-.*flash$/, /gemini-.*pro$/, /gpt-.*audio/];

  function settings() {
    return {
      key: LS.get('key', ''),
      model: LS.get('model', DEFAULTS.model),
      cap: Number(LS.get('cap', DEFAULTS.cap)) || DEFAULTS.cap
    };
  }
  function save(s) {
    if ('key' in s) LS.set('key', (s.key || '').trim());
    if ('model' in s) LS.set('model', s.model);
    if ('cap' in s) LS.set('cap', Math.max(0.25, Number(s.cap) || DEFAULTS.cap));
  }

  const month = () => new Date().toISOString().slice(0, 7);
  function spend() {
    const s = LS.get('spend', null);
    return s && s.month === month() ? s : { month: month(), usd: 0, calls: 0 };
  }
  function addSpend(usd) {
    const s = spend();
    s.usd = Math.round((s.usd + (Number(usd) || 0)) * 1e6) / 1e6;
    s.calls += 1;
    LS.set('spend', s);
    document.dispatchEvent(new CustomEvent('tl:spend', { detail: s }));
  }

  /* ---- model list (public, no key needed) ---- */
  let modelsP = null;
  function models() {
    if (!modelsP) {
      modelsP = fetch(API + '/models').then(r => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).then(j => (j.data || []).filter(m => {
        const a = m.architecture || {};
        const ins = a.input_modalities || [];
        const outs = a.output_modalities || ['text'];
        return ins.includes('image') && ins.includes('audio') && outs.includes('text');
      }).map(m => ({
        id: m.id,
        name: m.name || m.id,
        inM: Number((m.pricing || {}).prompt || 0) * 1e6,
        outM: Number((m.pricing || {}).completion || 0) * 1e6,
        ctx: m.context_length || 0
      })).filter(m => m.inM >= 0 && m.outM >= 0).sort((a, b) => a.name.localeCompare(b.name))).catch(e => { modelsP = null; throw e; });
    }
    return modelsP;
  }
  function pick(list, prefs, fallback) {
    if (list.some(m => m.id === fallback)) return fallback;
    for (const re of prefs) {
      const hit = list.filter(m => re.test(m.id)).sort((a, b) => b.id.localeCompare(a.id))[0];
      if (hit) return hit.id;
    }
    return list[0] ? list[0].id : fallback;
  }
  /* If a saved model id has gone away, quietly swap in the nearest current one. */
  async function settleModels() {
    const list = await models();
    const s = settings();
    const m = pick(list, PREFER_MAIN, s.model);
    if (m !== s.model) LS.set('model', m);
    return { list, model: m };
  }

  /* ---- cache ---- */
  async function hash(str) {
    if (window.crypto && crypto.subtle) {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
      return Array.from(new Uint8Array(buf)).slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join('');
    }
    let h = 0; for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
    return 'h' + (h >>> 0).toString(16) + str.length;
  }
  function cacheGet(k) {
    const c = LS.get('cache', {});
    return c[k] ? c[k].v : null;
  }
  function cachePut(k, v) {
    const c = LS.get('cache', {});
    c[k] = { t: Date.now(), v };
    let keys = Object.keys(c);
    if (keys.length > 80) keys.sort((a, b) => c[a].t - c[b].t).slice(0, keys.length - 80).forEach(x => delete c[x]);
    while (!LS.set('cache', c)) {
      keys = Object.keys(c).sort((a, b) => c[a].t - c[b].t);
      if (keys.length <= 1) break;
      delete c[keys[0]];
    }
  }
  function cacheCount() { return Object.keys(LS.get('cache', {})).length; }
  function cacheClear() { LS.del('cache'); }

  /* ---- JSON out of a model answer ---- */
  function parseJSON(text) {
    if (!text) return null;
    let t = String(text).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    const a = t.indexOf('{'), b = t.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    t = t.slice(a, b + 1);
    try { return JSON.parse(t); } catch (e) {}
    try { return JSON.parse(t.replace(/,\s*([}\]])/g, '$1')); } catch (e) { return null; }
  }

  class AIError extends Error {
    constructor(code, msg, raw) { super(msg); this.code = code; this.raw = raw; }
  }

  /* opts: {kind, system, text, images:[dataURL], audio:[{data:b64, format:'wav'}], parts:[content parts in order], model, maxTokens, signal} */
  async function ask(opts) {
    const s = settings();
    if (!s.key) throw new AIError('no_key', 'Add your OpenRouter key in Settings to use this.');
    const model = opts.model || s.model;
    const imgs = opts.images || [];
    const auds = (opts.audio || []).map(a => a.data);
    const ck = await hash([model, opts.kind, opts.system, opts.text, ...imgs, ...auds, JSON.stringify(opts.parts || [])].join('\u0001'));
    const hit = cacheGet(ck);
    if (hit && !opts.fresh) return Object.assign({}, hit, { cached: true });

    const sp = spend();
    if (sp.usd >= s.cap) throw new AIError('cap', `This month's AI spend ($${sp.usd.toFixed(2)}) has reached your $${s.cap.toFixed(2)} cap. Raise the cap in Settings to keep going.`);

    const content = opts.parts ? opts.parts.slice() : [{ type: 'text', text: opts.text }];
    imgs.forEach(u => content.push({ type: 'image_url', image_url: { url: u } }));
    (opts.audio || []).forEach(a => content.push({ type: 'input_audio', input_audio: { data: a.data, format: a.format || 'wav' } }));
    const body = {
      model,
      messages: [{ role: 'system', content: opts.system }, { role: 'user', content }],
      temperature: 0.2,
      max_tokens: opts.maxTokens || 3000,
      usage: { include: true }
    };

    let r;
    try {
      r = await fetch(API + '/chat/completions', {
        method: 'POST',
        signal: opts.signal,
        headers: {
          'Authorization': 'Bearer ' + s.key,
          'Content-Type': 'application/json',
          'HTTP-Referer': location.origin + location.pathname,
          'X-Title': 'TELLS'
        },
        body: JSON.stringify(body)
      });
    } catch (e) {
      if (e && e.name === 'AbortError') throw new AIError('aborted', 'Stopped.');
      throw new AIError('network', 'Could not reach OpenRouter. Check your connection and that the key in Settings is right.');
    }
    let j = null, raw = '';
    try { raw = await r.text(); j = JSON.parse(raw); } catch (e) { j = null; }
    if (!r.ok || !j || j.error) {
      const m = j && j.error ? (j.error.message || '') : '';
      if (r.status === 401) throw new AIError('auth', 'OpenRouter did not accept the key. Paste it again in Settings.', raw);
      if (r.status === 402) throw new AIError('credits', 'Your OpenRouter account is out of credits. Add credits on openrouter.ai, then try again.', raw);
      if (r.status === 429) throw new AIError('rate', 'Too many requests right now. Wait a minute and try again.', raw);
      if (r.status === 404 || /model/i.test(m)) throw new AIError('model', 'That model is not available. Pick another one in Settings.', raw);
      if (r.status === 413) throw new AIError('big', 'That clip is too big to send. Try a shorter one.', raw);
      throw new AIError('http', 'OpenRouter returned an error' + (m ? ': ' + m : '') + '.', raw);
    }
    const ch = (j.choices || [])[0] || {};
    const msg = ch.message || {};
    const text = typeof msg.content === 'string' ? msg.content : Array.isArray(msg.content) ? msg.content.map(p => p.text || '').join('') : '';
    const cost = j.usage && j.usage.cost != null ? Number(j.usage.cost) : null;
    addSpend(cost || 0);
    const data = parseJSON(text);
    if (!data) throw new AIError('garbled', 'The answer came back cut short or garbled. Try again.', text);
    const out = { data, model, cost, at: Date.now() };
    cachePut(ck, out);
    return out;
  }

  window.TellsAI = { ask, settings, save, spend, models, settleModels, cacheCount, cacheClear, AIError, DEFAULTS, LS };
})();
