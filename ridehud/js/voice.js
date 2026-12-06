// Voiceover: short recorded takes ("clips") placed on the clip timeline.
// A clip plays part of its buffer: [offset, offset + dur) at clip time [start, start + dur).
import { audio, audioStarted } from './audio.js';

const DUCK = 0.25; // video sound level while you're talking, when ducking is on

export function createVoice({ lane, getDur, getT, seek, onChange }) {
  let clips = [], sel = -1, live = [], nextId = 1;
  const mix = { voice: 1, orig: 1, duck: true };
  const pct = (t) => (getDur() ? (t / getDur()) * 100 : 0);
  let ph = null, recEl = null;

  const api = {
    clips: () => clips,
    mix,
    count: () => clips.length,
    total: () => clips.reduce((a, c) => a + c.dur, 0),
    selected: () => (sel >= 0 ? clips[sel] : null),
    select(i) { sel = i; render(); onChange(); },

    // start playing every clip from clip time t
    play(t) {
      api.stop();
      if (!clips.length) return;
      const a = audio(), now = a.ac.currentTime + 0.02;
      for (const c of clips) {
        const end = c.start + c.dur;
        if (end <= t) continue;
        const into = Math.max(0, t - c.start);
        const src = a.ac.createBufferSource();
        src.buffer = c.buffer;
        src.connect(a.voice);
        src.start(now + Math.max(0, c.start - t), c.offset + into, c.dur - into);
        live.push(src);
      }
    },
    stop() {
      for (const s of live) { try { s.stop(); } catch { /* already stopped */ } }
      live = [];
    },
    activeAt: (t) => clips.some((c) => t >= c.start && t < c.start + c.dur),
    // set levels for clip time t (call every frame)
    levels(t) {
      if (!audioStarted()) return;
      const a = audio(), now = a.ac.currentTime;
      a.voice.gain.setTargetAtTime(mix.voice, now, 0.03);
      const o = mix.orig * (mix.duck && api.activeAt(t) ? DUCK : 1);
      a.orig.gain.setTargetAtTime(o, now, 0.08);
    },

    // add a take at clip time `start`; it replaces whatever it overlaps
    add(buffer, start) {
      const dur = Math.min(buffer.duration, Math.max(0, getDur() - start));
      if (dur < 0.15) return;
      const s = start, e = start + dur;
      const out = [];
      for (const c of clips) {
        const cs = c.start, ce = c.start + c.dur;
        if (ce <= s || cs >= e) { out.push(c); continue; }
        if (cs < s) out.push({ ...c, id: nextId++, dur: s - cs });
        if (ce > e) out.push({ ...c, id: nextId++, start: e, offset: c.offset + (e - cs), dur: ce - e });
      }
      const clip = { id: nextId++, buffer, start: s, offset: 0, dur, peaks: peaks(buffer) };
      out.push(clip);
      clips = out.filter((c) => c.dur > 0.05).sort((a, b) => a.start - b.start);
      sel = clips.indexOf(clip);
      render(); onChange();
    },
    removeSelected() {
      if (sel < 0) return;
      clips.splice(sel, 1); sel = -1;
      render(); onChange();
    },
    clear() { clips = []; sel = -1; render(); onChange(); },

    // live "recording" block while a take is being recorded
    showRecording(from, to) {
      if (from == null) { recEl?.remove(); recEl = null; return; }
      if (!recEl) { recEl = document.createElement('div'); recEl.className = 'vrec'; recEl.textContent = 'Recording'; lane.append(recEl); }
      recEl.style.left = pct(from) + '%';
      recEl.style.width = Math.max(0.3, pct(Math.max(0, to - from))) + '%';
    },
    playhead(t) { if (ph) ph.style.left = pct(t) + '%'; },
    render: () => render(),
  };

  function render() {
    lane.replaceChildren();
    recEl = null;
    if (!clips.length) {
      const e = document.createElement('div');
      e.className = 'vempty';
      e.textContent = 'No voice clips yet. Move the playhead to where you want to talk, then press Record.';
      lane.append(e);
    }
    clips.forEach((c, i) => {
      const el = document.createElement('div');
      el.className = 'vclip' + (i === sel ? ' sel' : '');
      el.style.left = pct(c.start) + '%';
      el.style.width = pct(c.dur) + '%';
      el.dataset.i = i;
      el.title = `Voice clip, ${c.dur.toFixed(1)} s. Drag to move.`;
      const cv = document.createElement('canvas');
      el.append(cv);
      lane.append(el);
      requestAnimationFrame(() => drawWave(cv, c));
    });
    ph = document.createElement('div'); ph.className = 'tph'; lane.append(ph);
    api.playhead(getT());
  }

  function drawWave(cv, c) {
    const W = cv.clientWidth, H = cv.clientHeight, dpr = window.devicePixelRatio || 1;
    if (!W || !H) return;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = 'rgba(255,255,255,0.9)';
    const p = c.peaks, total = c.buffer.duration;
    for (let x = 0; x < W; x += 2) {
      const t = c.offset + (x / W) * c.dur;
      const v = p[Math.min(p.length - 1, Math.floor((t / total) * p.length))] || 0;
      const h = Math.max(1, v * (H - 6));
      g.fillRect(x, (H - h) / 2, 1.5, h);
    }
  }

  // dragging clips, clicking to select or seek
  let drag = null;
  const tAt = (x) => {
    const r = lane.getBoundingClientRect();
    return ((x - r.left) / r.width) * getDur();
  };
  lane.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.vclip');
    if (el) {
      const i = +el.dataset.i;
      sel = i;
      drag = { i, x0: tAt(e.clientX), s0: clips[i].start, moved: false };
      lane.setPointerCapture(e.pointerId);
      render(); onChange();
    } else {
      sel = -1; render(); onChange();
      seek(Math.max(0, Math.min(getDur(), tAt(e.clientX))));
    }
    e.preventDefault();
  });
  lane.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const c = clips[drag.i];
    c.start = Math.max(0, Math.min(getDur() - c.dur, drag.s0 + tAt(e.clientX) - drag.x0));
    drag.moved = true;
    const el = lane.querySelector(`.vclip[data-i="${drag.i}"]`);
    if (el) el.style.left = pct(c.start) + '%';
  });
  const end = () => {
    if (drag?.moved) { const moved = clips[drag.i]; clips.sort((a, b) => a.start - b.start); sel = clips.indexOf(moved); render(); onChange(); }
    drag = null;
  };
  lane.addEventListener('pointerup', end); lane.addEventListener('pointercancel', end);
  new ResizeObserver(() => render()).observe(lane);

  return api;
}

function peaks(buffer, n = 400) {
  const d = buffer.getChannelData(0), step = Math.max(1, Math.floor(d.length / n));
  const out = new Float32Array(n);
  let max = 0;
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (let k = i * step, end = Math.min(d.length, k + step); k < end; k += 4) m = Math.max(m, Math.abs(d[k]));
    out[i] = m; max = Math.max(max, m);
  }
  if (max > 0) for (let i = 0; i < n; i++) out[i] /= max;
  return out;
}
