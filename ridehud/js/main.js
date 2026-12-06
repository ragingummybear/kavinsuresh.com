import { parseRideFile, videoCreationTime } from './parse.js';
import { buildRide } from './ride.js';
import { drawOverlay, drawDemoScene, DEFAULTS, fmt } from './overlay.js';
import { recordClip, saveBlob, pickFormat } from './export.js';
import { createTrim } from './trim.js';
import { audio, attachVideo } from './audio.js';
import { createVoice } from './voice.js';

// Set this to your repository URL to show a "View source" link in the header.
const REPO_URL = 'https://github.com/ragingummybear/ridehud';
// Set this to a donation page (Buy Me a Coffee, Ko-fi, GitHub Sponsors...) to show "Support RideHUD".
const DONATE_URL = 'https://buymeacoffee.com/kavinsuresh';
const DEMO_CLIP = 75; // seconds of stand-in footage when no video is loaded

const $ = (id) => document.getElementById(id);
const els = {
  out: $('out'), video: $('video'), play: $('play'), playIcon: $('playIcon'), scrub: $('scrub'), tc: $('tc'),
  tl: $('timeline'), syncText: $('syncText'), autoSync: $('autoSync'), badge: $('demoBadge'),
  rideName: $('rideName'), rideMeta: $('rideMeta'), rideChips: $('rideChips'), videoName: $('videoName'), videoMeta: $('videoMeta'),
  err: $('err'), toggles: $('toggles'), ftp: $('ftp'), scale: $('scale'), res: $('res'), range: $('range'),
  exportBtn: $('exportBtn'), pngBtn: $('pngBtn'), progress: $('progress'), bar: $('bar'), progText: $('progText'), cancel: $('cancel'),
};
const ctx = els.out.getContext('2d');
let voice = null; // voiceover clips, created below
const rec = { active: false, counting: false, cancel: null, mr: null, stream: null, start: 0, chunks: [] };

const state = {
  ride: null, userRide: false, rideBase: 'ride',
  video: null, videoUrl: null, created: null,
  offset: 0, demoT: 0, playing: false, lastTick: 0,
  exporting: null, dirty: true,
  opts: loadOpts(),
};

function loadOpts() {
  try {
    const s = JSON.parse(localStorage.getItem('ridehud.opts') || '{}');
    return { ...DEFAULTS, ...s, widgets: { ...DEFAULTS.widgets, ...(s.widgets || {}) } };
  } catch { return structuredClone(DEFAULTS); }
}
function saveOpts() {
  try { localStorage.setItem('ridehud.opts', JSON.stringify(state.opts)); } catch { /* storage unavailable */ }
  state.dirty = true;
}

const clipDur = () => (state.video ? els.video.duration || 0 : DEMO_CLIP);
const clipT = () => (state.video ? els.video.currentTime : state.demoT);

function showErr(msg) { els.err.textContent = msg || ''; els.err.hidden = !msg; }

// ---------- loading files ----------
async function setRide(file, isUser = true) {
  showErr('');
  try {
    const ride = buildRide(await parseRideFile(file), file.name);
    state.ride = ride; state.userRide = isUser;
    state.rideBase = file.name.replace(/\.[^.]+$/, '');
    els.rideName.textContent = isUser ? file.name : 'sample-ride.gpx';
    rideMeta();
    const names = [['power', 'Power'], ['hr', 'Heart rate'], ['cad', 'Cadence'], ['map', 'GPS'], ['ele', 'Elevation']];
    els.rideChips.replaceChildren(...names.map(([k, n]) => {
      const c = document.createElement('span');
      c.className = 'chip' + (ride.has[k] ? '' : ' off');
      c.textContent = n;
      return c;
    }));
    if (state.video) applyTimestampSync(false);
    else state.offset = hardestMinute(ride);
    buildToggles();
    updateBadge(); updateSyncText(); drawTimeline(); trim.redrawBg();
    state.dirty = true;
  } catch (e) {
    showErr(`Couldn't read ${file.name}: ${e.message}`);
  }
}

function rideMeta() {
  if (!state.ride) return;
  const s = state.ride.summary, u = state.opts.units;
  const bits = [fmt.time(s.duration)];
  if (Number.isFinite(s.distance)) bits.push(fmt.dist(s.distance, u).toFixed(1) + (u === 'metric' ? ' km' : ' mi'));
  if (Number.isFinite(s.avgPower)) bits.push(Math.round(s.avgPower) + ' W avg');
  if (Number.isFinite(s.np)) bits.push(Math.round(s.np) + ' W NP');
  els.rideMeta.textContent = bits.join(' · ') + (state.userRide ? '' : ' · synthetic sample');
}

// start of the hardest 60 s (or fastest, without power), with a little lead-in
function hardestMinute(ride) {
  const a = ride.s.power || ride.s.speed;
  if (!a) return 0;
  let best = -1, bi = 0, sum = 0;
  for (let i = 0; i < ride.n; i++) {
    sum += Number.isFinite(a[i]) ? a[i] : 0;
    if (i >= 60) sum -= Number.isFinite(a[i - 60]) ? a[i - 60] : 0;
    if (i >= 59 && sum > best) { best = sum; bi = i - 59; }
  }
  return Math.max(0, Math.min(ride.n - DEMO_CLIP, bi - 10));
}

async function setVideo(file) {
  showErr('');
  if (!els.video.canPlayType(file.type || 'video/mp4') && !/\.(mp4|mov|m4v|webm)$/i.test(file.name)) {
    showErr(`${file.name} doesn't look like a video this browser can play.`);
    return;
  }
  if (state.videoUrl) URL.revokeObjectURL(state.videoUrl);
  state.videoUrl = URL.createObjectURL(file);
  els.video.src = state.videoUrl;
  els.video.muted = false;
  try {
    await new Promise((res, rej) => {
      els.video.onloadeddata = res;
      els.video.onerror = () => rej(new Error('This browser could not decode the video. If it is HEVC/H.265, try Safari or Chrome on a Mac, or convert it to H.264.'));
    });
  } catch (e) { showErr(e.message); return; }
  state.video = file;
  state.playing = false;
  els.videoName.textContent = file.name;
  const v = els.video;
  state.created = await videoCreationTime(file).catch(() => null);
  const when = state.created ? new Date(state.created).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'no timestamp found';
  els.videoMeta.textContent = `${v.videoWidth}×${v.videoHeight} · ${fmt.time(v.duration)} · ${when}`;
  els.autoSync.disabled = !(state.created || file.lastModified);
  trim.reset();
  voice?.clear();
  applyTimestampSync(true);
  sizeCanvas(); updateBadge(); drawTimeline();
  state.dirty = true;
}

// Line the video up using its recorded creation time (or file date as a fallback).
function applyTimestampSync(report) {
  if (!state.ride || !state.video) return;
  const start = state.created || (state.video.lastModified ? state.video.lastModified - clipDur() * 1000 : null);
  if (!start) return;
  const off = (start - state.ride.t0) / 1000;
  if (off > -clipDur() && off < state.ride.n) {
    state.offset = off;
    if (report) showErr('');
  } else if (report) {
    showErr("The video's timestamp falls outside this ride, so sync it by dragging the window on the timeline.");
  }
  updateSyncText(); drawTimeline(); state.dirty = true;
}

// ---------- canvas / rendering ----------
function sizeCanvas() {
  const v = els.video;
  let w = state.video ? v.videoWidth : 1920, h = state.video ? v.videoHeight : 1080;
  const target = els.res.value === 'source' ? Infinity : +els.res.value;
  const k = Math.min(1, target / Math.min(w, h));
  w = Math.round((w * k) / 2) * 2; h = Math.round((h * k) / 2) * 2;
  if (els.out.width !== w || els.out.height !== h) { els.out.width = w; els.out.height = h; }
  state.dirty = true;
}

function render(t) {
  const W = els.out.width, H = els.out.height;
  if (state.video && els.video.readyState >= 2) ctx.drawImage(els.video, 0, 0, W, H);
  else { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); if (!state.video) drawDemoScene(ctx, W, H, state.ride, state.offset + t); }
  drawOverlay(ctx, W, H, state.ride, state.offset + t, state.opts);
  voice?.levels(t);
}

function loop(now) {
  if (!state.exporting) {
    if (!state.video && state.playing) {
      state.demoT += (now - state.lastTick) / 1000;
      state.dirty = true;
    }
    if (rec.active) {
      const t = clipT();
      $('recTime').textContent = 'REC ' + fmt.time(t - rec.start);
      voice.showRecording(rec.start, t);
      if (!state.video && t >= DEMO_CLIP) stopRecording();
    } else if (state.playing && trim) {
      const t = clipT(), p = trim.playable(t);
      if (p === null) { setPlaying(false); seek(trim.first()); }
      else if (p > t + 0.01) seek(p);
    }
    state.lastTick = now;
    if (state.video && !els.video.paused) state.dirty = true;
    if (state.dirty) {
      state.dirty = false;
      render(clipT());
      const d = clipDur() || 1;
      if (document.activeElement !== els.scrub) els.scrub.value = Math.round((clipT() / d) * 1000);
      els.tc.textContent = `${fmt.time(clipT())} / ${fmt.time(d)}`;
      drawTimeline();
      trim?.playhead(clipT());
      voice?.playhead(clipT());
    }
  }
  requestAnimationFrame(loop);
}

function setPlaying(p) {
  if (p && !rec.active && trim && trim.playable(clipT()) === null) seek(trim.first());
  state.playing = p;
  if (p && (state.video || voice?.count())) {
    // route sound through the shared graph (needs a click to start audio)
    const a = state.video ? attachVideo(els.video) : audio();
    a.ac.resume();
  }
  if (state.video) p ? els.video.play() : els.video.pause();
  if (p && !rec.active) voice?.play(clipT()); else voice?.stop();
  els.playIcon.setAttribute('d', p ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M7 4l13 8-13 8z');
  els.play.setAttribute('aria-label', p ? 'Pause' : 'Play');
}

function seek(t) {
  t = Math.max(0, Math.min(clipDur(), t));
  if (state.video) els.video.currentTime = t; else state.demoT = t;
  if (state.playing && !rec.active) voice?.play(t);
  state.dirty = true;
}

// ---------- timeline / sync ----------
function drawTimeline() {
  const c = els.tl, ride = state.ride;
  const dpr = window.devicePixelRatio || 1;
  const W = c.clientWidth, H = c.clientHeight;
  if (!W || !H) return;
  if (c.width !== Math.round(W * dpr)) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
  const g = c.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  if (!ride) return;
  const css = getComputedStyle(document.body);
  const ink = css.color, muted = getComputedStyle(els.syncText).color, accent = state.opts.accent;
  const span = Math.max(ride.n, state.offset + clipDur()) - Math.min(0, state.offset);
  const t0 = Math.min(0, state.offset);
  const X = (t) => ((t - t0) / span) * W;
  const top = 8, bot = H - 22, ph = bot - top;

  // power (or speed) as an area, elevation as a line
  const series = ride.s.power10 || ride.s.speed;
  let max = 1;
  for (let i = 0; i < series.length; i += 5) if (series[i] > max) max = series[i];
  g.beginPath(); g.moveTo(X(0), bot);
  const step = Math.max(1, Math.floor(ride.n / W));
  for (let i = 0; i < ride.n; i += step) g.lineTo(X(i), bot - (Number.isFinite(series[i]) ? series[i] / max : 0) * ph * 0.95);
  g.lineTo(X(ride.n - 1), bot); g.closePath();
  g.fillStyle = muted; g.globalAlpha = 0.35; g.fill(); g.globalAlpha = 1;
  if (ride.s.eleSmooth) {
    const { eleMin: lo, eleMax: hi } = ride.summary;
    g.beginPath();
    for (let i = 0; i < ride.n; i += step) g.lineTo(X(i), bot - ((ride.s.eleSmooth[i] - lo) / (hi - lo || 1)) * ph * 0.9);
    g.strokeStyle = ink; g.globalAlpha = 0.55; g.lineWidth = 1.5; g.stroke(); g.globalAlpha = 1;
  }
  // minute ticks
  g.fillStyle = muted; g.font = '12px Inter, sans-serif';
  const every = [60, 300, 600, 900, 1800, 3600].find((s) => (s / span) * W > 70) || 7200;
  for (let s = 0; s < ride.n; s += every) {
    g.fillRect(X(s), bot, 1, 4);
    if (X(s) < W - 30) g.fillText(fmt.time(s), X(s) + 3, H - 6);
  }
  // video window, export range and playhead
  const a = X(state.offset), b = X(state.offset + clipDur());
  g.fillStyle = accent; g.globalAlpha = 0.16; g.fillRect(a, top - 6, b - a, ph + 6);
  g.globalAlpha = 0.32;
  for (const r of trim ? trim.ranges() : []) g.fillRect(X(state.offset + r.s), top - 6, X(state.offset + r.e) - X(state.offset + r.s), ph + 6);
  g.globalAlpha = 1; g.strokeStyle = accent; g.lineWidth = 2; g.strokeRect(a, top - 6 + 1, Math.max(2, b - a), ph + 4);
  const p = X(state.offset + clipT());
  g.fillStyle = ink; g.fillRect(p - 1, top - 6, 2, ph + 8);
}

function updateSyncText() {
  if (!state.ride) return;
  const o = state.offset;
  const clock = new Date(state.ride.t0 + o * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' });
  els.syncText.textContent = (o >= 0 ? `Video starts ${fmt.time(o)} into the ride` : `Video starts ${fmt.time(-o)} before the ride`) + ` (${clock})`;
}
function setOffset(o) {
  const lim = state.ride ? state.ride.n : 0;
  state.offset = Math.round(Math.max(-clipDur() + 1, Math.min(lim - 1, o)) * 10) / 10;
  updateSyncText(); state.dirty = true;
  trim.redrawBg();
}

{
  let drag = null;
  const tToX = () => {
    const ride = state.ride, W = els.tl.clientWidth;
    return (Math.max(ride.n, state.offset + clipDur()) - Math.min(0, state.offset)) / W;
  };
  els.tl.tabIndex = 0;
  els.tl.addEventListener('pointerdown', (e) => {
    if (!state.ride || state.exporting) return;
    const r = els.tl.getBoundingClientRect(), k = tToX();
    const t = Math.min(0, state.offset) + (e.clientX - r.left) * k;
    if (t < state.offset || t > state.offset + clipDur()) setOffset(t - clipDur() / 2);
    drag = { x: e.clientX, o: state.offset, k };
    els.tl.setPointerCapture(e.pointerId); els.tl.classList.add('drag');
  });
  els.tl.addEventListener('pointermove', (e) => { if (drag) setOffset(drag.o + (e.clientX - drag.x) * drag.k); });
  const end = () => { drag = null; els.tl.classList.remove('drag'); };
  els.tl.addEventListener('pointerup', end); els.tl.addEventListener('pointercancel', end);
  els.tl.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
    if (d) { e.preventDefault(); setOffset(state.offset + d * (e.shiftKey ? 10 : 1)); }
  });
  document.querySelectorAll('.nudge [data-n]').forEach((b) => b.addEventListener('click', () => setOffset(state.offset + +b.dataset.n)));
  els.autoSync.addEventListener('click', () => applyTimestampSync(true));
  new ResizeObserver(() => drawTimeline()).observe($('tlWrap'));
}

// ---------- settings UI ----------
const WIDGETS = [['power', 'Power', 'power'], ['hr', 'Heart rate', 'hr'], ['cad', 'Cadence', 'cad'], ['speed', 'Speed', 'speed'],
  ['grade', 'Grade', 'grade'], ['elev', 'Elevation', 'ele'], ['map', 'Route map', 'map'], ['time', 'Ride time', null]];
function buildToggles() {
  const has = state.ride?.has || {};
  els.toggles.replaceChildren(...WIDGETS.map(([k, name, need]) => {
    const l = document.createElement('label');
    const avail = !need || has[need];
    l.className = 'tog' + (avail ? '' : ' na');
    l.title = avail ? '' : 'Not in this ride file';
    const i = Object.assign(document.createElement('input'), { type: 'checkbox', id: 'w-' + k, checked: state.opts.widgets[k] && avail, disabled: !avail });
    i.addEventListener('change', () => { state.opts.widgets[k] = i.checked; saveOpts(); });
    l.append(i, document.createTextNode(name));
    return l;
  }));
}
function seg(id, key, cast = (v) => v) {
  const root = $(id);
  const sync = () => root.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(cast(b.dataset.v) === state.opts[key])));
  root.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.opts[key] = cast(b.dataset.v); sync(); saveOpts();
    if (key === 'units') rideMeta();
  });
  sync();
}
seg('units', 'units'); seg('powerAvg', 'powerAvg', Number); seg('look', 'style'); seg('ftpPct', 'ftpPct', (v) => v === '1');
els.ftp.value = state.opts.ftp;
els.ftp.addEventListener('input', () => { state.opts.ftp = Math.max(0, +els.ftp.value || 0); saveOpts(); });
els.scale.value = state.opts.scale;
els.scale.addEventListener('input', () => { state.opts.scale = +els.scale.value; saveOpts(); });
{
  const colors = ['#ff4d2e', '#ffc400', '#2fd17c', '#3d8bff', '#e84393'];
  const root = $('accents');
  const sync = () => root.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.c === state.opts.accent)));
  root.append(...colors.map((c) => {
    const b = document.createElement('button');
    b.dataset.c = c; b.style.background = c; b.setAttribute('aria-label', 'Accent ' + c);
    b.addEventListener('click', () => { state.opts.accent = c; sync(); saveOpts(); drawTimeline(); trim.redrawBg(); });
    return b;
  }));
  sync();
}
els.res.addEventListener('change', sizeCanvas);

// ---------- transport ----------
els.play.addEventListener('click', () => setPlaying(!state.playing));
els.video.addEventListener('ended', () => (rec.active ? stopRecording() : setPlaying(false)));
els.video.addEventListener('seeked', () => (state.dirty = true));
els.scrub.addEventListener('input', () => seek((els.scrub.value / 1000) * clipDur()));
function updateRange() {
  if (!trim) return;
  const kept = trim.kept(), n = trim.ranges().length, d = clipDur();
  els.range.textContent = fmt.time(kept) + (n > 1 ? ` in ${n} parts` : '');
  $('trimText').textContent = trim.isTrimmed() ? `Keeping ${fmt.time(kept)} of ${fmt.time(d)}${n > 1 ? ` in ${n} parts` : ''}` : `Keeping all ${fmt.time(d)}`;
  const s = trim.selected();
  const cut = $('cutBtn');
  cut.disabled = !s;
  cut.textContent = s && !s.keep ? 'Restore section' : 'Remove section';
  $('trimReset').disabled = !trim.isTrimmed();
}
// background of the trim bar: ride power under the clip, so stops and efforts are easy to spot
function drawTrimBg(c, d) {
  const W = c.clientWidth, H = c.clientHeight, dpr = window.devicePixelRatio || 1;
  if (!W || !H) return;
  c.width = Math.round(W * dpr); c.height = Math.round(H * dpr);
  const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const ride = state.ride; if (!ride || !d) return;
  const a = ride.s.power10 || ride.s.speed; if (!a) return;
  // scale to this clip's own range so its efforts and stops stand out
  let max = 100;
  for (let i = Math.max(0, Math.floor(state.offset)); i < Math.min(ride.n, state.offset + d); i++) if (a[i] > max) max = a[i];
  g.beginPath(); g.moveTo(0, H);
  for (let x = 0; x <= W; x += 2) {
    const i = Math.round(state.offset + (x / W) * d);
    const v = i >= 0 && i < ride.n && Number.isFinite(a[i]) ? a[i] / max : 0;
    g.lineTo(x, H - v * H * 0.85);
  }
  g.lineTo(W, H); g.closePath();
  g.fillStyle = state.opts.accent; g.globalAlpha = 0.45; g.fill();
  g.globalAlpha = 1; g.lineWidth = 1.5; g.strokeStyle = state.opts.accent; g.stroke();
}
const trim = createTrim({
  track: $('track'), getDur: clipDur, getT: clipT, seek: (t) => seek(t),
  onChange: () => { updateRange(); drawTimeline(); state.dirty = true; }, drawBg: drawTrimBg,
});
$('splitBtn').addEventListener('click', () => { if (!trim.split()) showErr('Move the playhead away from an existing split or the clip edge to split here.'); else showErr(''); });
$('cutBtn').addEventListener('click', () => trim.toggleSelected());
$('trimReset').addEventListener('click', () => trim.reset());
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input,select,textarea,[role=slider]') || e.metaKey || e.ctrlKey || e.altKey) return;
  const onControl = !!e.target.closest('button,canvas,a');
  if (e.code === 'Space' && !onControl) { e.preventDefault(); rec.active || rec.counting ? stopRecording() : setPlaying(!state.playing); }
  if (e.key === 'r' || e.key === 'R') { e.preventDefault(); toggleRecording(); }
  if ((e.key === 's' || e.key === 'S') && !rec.active) trim.split();
  if (e.key === 'Delete' || e.key === 'Backspace') {
    if (voice.selected()) { e.preventDefault(); voice.removeSelected(); }
    else if (trim.selected()) { e.preventDefault(); trim.toggleSelected(); }
  }
});

// ---------- voiceover ----------
voice = createVoice({
  lane: $('lane'), getDur: clipDur, getT: clipT, seek: (t) => seek(t),
  onChange: () => { updateVoiceUI(); state.dirty = true; },
});
function updateVoiceUI() {
  const n = voice.count();
  $('voiceText').textContent = n ? `${n} ${n === 1 ? 'clip' : 'clips'}, ${fmt.time(voice.total())} of voice` : 'Talk over the video in short takes';
  $('vDel').disabled = !voice.selected();
  $('vClear').disabled = !n;
}
function recUI(on) {
  const b = $('recBtn');
  b.classList.toggle('on', on);
  b.querySelector('span').textContent = on ? 'Stop recording' : 'Record at playhead';
  $('recBadge').hidden = !rec.active;
}
function endStream() { rec.stream?.getTracks().forEach((t) => t.stop()); rec.stream = null; }

async function toggleRecording() {
  if (rec.active || rec.counting) return stopRecording();
  if (state.exporting) return;
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    showErr("This browser can't record audio. Try a current Chrome, Edge or Safari.");
    return;
  }
  showErr('');
  setPlaying(false);
  if (clipT() >= clipDur() - 0.5) seek(0);
  try {
    rec.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch {
    showErr(window.top !== window
      ? 'The microphone is blocked in this embedded preview. Open RideHUD in its own tab (kavinsuresh.com/ridehud) to record.'
      : "Microphone access was blocked. Allow the microphone for this site in your browser's settings, then try again.");
    return;
  }
  // 3-2-1 countdown on the preview
  rec.counting = true; recUI(true);
  const cd = $('countdown');
  const ok = await new Promise((res) => {
    let n = 3; cd.textContent = n; cd.hidden = false;
    const id = setInterval(() => { if (--n <= 0) { clearInterval(id); res(true); } else cd.textContent = n; }, 700);
    rec.cancel = () => { clearInterval(id); res(false); };
  });
  cd.hidden = true; rec.counting = false; rec.cancel = null;
  if (!ok) { endStream(); recUI(false); return; }

  rec.chunks = [];
  rec.mr = new MediaRecorder(rec.stream);
  rec.mr.ondataavailable = (e) => e.data.size && rec.chunks.push(e.data);
  rec.start = clipT();
  rec.active = true;
  rec.mr.start();
  setPlaying(true); // plays the video without the existing voice clips
  recUI(true);
}

async function stopRecording() {
  if (rec.counting) { rec.cancel?.(); return; }
  if (!rec.active) return;
  rec.active = false;
  const m = rec.mr;
  const stopped = new Promise((r) => (m.onstop = r));
  m.stop();
  setPlaying(false);
  await stopped;
  endStream(); recUI(false); voice.showRecording(null);
  try {
    const blob = new Blob(rec.chunks, { type: m.mimeType });
    const buf = await audio().ac.decodeAudioData(await blob.arrayBuffer());
    voice.add(buf, rec.start);
  } catch (e) {
    showErr('Could not read that recording: ' + e.message);
  }
}

$('recBtn').addEventListener('click', toggleRecording);
$('vDel').addEventListener('click', () => voice.removeSelected());
$('vClear').addEventListener('click', () => voice.clear());
$('vVol').addEventListener('input', (e) => { voice.mix.voice = +e.target.value; state.dirty = true; });
$('oVol').addEventListener('input', (e) => { voice.mix.orig = +e.target.value; state.dirty = true; });
$('duck').addEventListener('change', (e) => { voice.mix.duck = e.target.checked; state.dirty = true; });
voice.render(); updateVoiceUI();

function updateBadge() {
  const msg = !state.userRide && !state.video ? 'Sample ride with stand-in footage. Add your own under Your files.'
    : !state.userRide ? 'Showing sample ride data. Add your ride file under Your files to see your numbers.'
    : !state.video ? 'Stand-in footage. Add your video under Your files to export it with this overlay.' : '';
  els.badge.textContent = msg; els.badge.hidden = !msg;
  const r = $('rideDrop'), v = $('videoDrop');
  r.dataset.state = state.userRide ? 'done' : 'sample';
  v.dataset.state = state.video ? 'done' : 'empty';
  $('rideState').textContent = state.userRide ? 'Loaded' : 'Using the sample ride';
  $('videoState').textContent = state.video ? 'Loaded' : 'Not added yet';
  $('ridePick').textContent = state.userRide ? 'Replace' : 'Add';
  $('videoPick').textContent = state.video ? 'Replace' : 'Add';
}

// ---------- files: pickers and drag-and-drop ----------
$('rideInput').addEventListener('change', (e) => e.target.files[0] && setRide(e.target.files[0]));
$('videoInput').addEventListener('change', (e) => e.target.files[0] && setVideo(e.target.files[0]));
function route(files) {
  for (const f of files) {
    if (/\.(gpx|fit|tcx)$/i.test(f.name)) setRide(f);
    else if (f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(f.name)) setVideo(f);
    else showErr(`${f.name} isn't a ride file (GPX, FIT, TCX) or a video.`);
  }
}
{
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  let depth = 0;
  const reset = () => { depth = 0; document.body.classList.remove('dragging'); document.querySelectorAll('.file.over').forEach((x) => x.classList.remove('over')); };
  window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; document.body.classList.add('dragging'); });
  window.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; if (--depth <= 0) reset(); });
  window.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  window.addEventListener('drop', (e) => { if (!hasFiles(e)) return; e.preventDefault(); reset(); route(e.dataTransfer.files); });
  window.addEventListener('blur', reset);
  // each card takes its own kind of file
  for (const [id, kind] of [['rideDrop', 'ride'], ['videoDrop', 'video']]) {
    const el = $(id);
    let d = 0;
    el.addEventListener('dragenter', (e) => { if (hasFiles(e)) { d++; el.classList.add('over'); } });
    el.addEventListener('dragleave', (e) => { if (hasFiles(e) && --d <= 0) { d = 0; el.classList.remove('over'); } });
    el.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); e.stopPropagation(); d = 0; reset();
      const files = [...e.dataTransfer.files];
      const isRide = (f) => /\.(gpx|fit|tcx)$/i.test(f.name);
      const isVideo = (f) => f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(f.name);
      const match = files.find(kind === 'ride' ? isRide : isVideo);
      if (match) kind === 'ride' ? setRide(match) : setVideo(match);
      else showErr(kind === 'ride' ? 'That card takes a ride file (GPX, FIT or TCX).' : 'That card takes a video (MP4, MOV or WebM).');
      const rest = files.filter((f) => f !== match && (isRide(f) || isVideo(f)));
      if (rest.length) route(rest);
    });
  }
}

// ---------- export ----------
{
  const f = pickFormat();
  $('fmtNote').textContent = f
    ? `Saves ${f.ext.toUpperCase()}. Export runs in real time, so a one-minute clip takes about a minute. Keep this tab in front while it runs.`
    : 'This browser cannot record video. Use a current Chrome, Edge or Safari. Save frame still works.';
  els.exportBtn.disabled = !f;
}
els.exportBtn.addEventListener('click', async () => {
  if (state.exporting || rec.active || rec.counting) return;
  setPlaying(false); showErr('');
  const ac = new AbortController();
  state.exporting = ac;
  els.progress.hidden = false; els.exportBtn.disabled = true;
  const setP = (f) => { const p = Math.max(0, Math.min(1, f)); els.bar.style.width = p * 100 + '%'; els.progText.textContent = Math.round(p * 100) + '%'; };
  setP(0);
  try {
    const { blob, ext } = await recordClip({
      canvas: els.out, video: state.video ? els.video : null, ranges: trim.ranges(),
      render, onProgress: setP, signal: ac.signal,
      bus: state.video ? attachVideo(els.video) : voice.count() ? audio() : null,
      onRangeStart: (r) => voice.play(r.s), onRangeEnd: () => voice.stop(),
    });
    setP(1);
    if (DONATE_URL) $('thanks').hidden = false;
    await saveBlob(blob, `${state.video ? state.video.name.replace(/\.[^.]+$/, '') : state.rideBase}-ridehud.${ext}`);
  } catch (e) {
    if (e.name !== 'AbortError') showErr('Export failed: ' + e.message);
  } finally {
    state.exporting = null; els.progress.hidden = true; els.exportBtn.disabled = false; state.dirty = true;
  }
});
els.cancel.addEventListener('click', () => state.exporting?.abort());
els.pngBtn.addEventListener('click', () => {
  render(clipT());
  els.out.toBlob((b) => b && saveBlob(b, `${state.rideBase}-${Math.round(state.offset + clipT())}s.png`), 'image/png');
});

// ---------- start ----------
if (REPO_URL) { const a = $('repo'); a.href = REPO_URL; a.hidden = false; }
if (DONATE_URL) { const a = $('donate'); a.href = DONATE_URL; a.hidden = false; $('thanksLink').href = DONATE_URL; }
sizeCanvas(); buildToggles(); updateBadge(); trim.reset();
document.fonts.load('700 40px "Barlow Condensed"').finally(() => (state.dirty = true));
fetch('sample/sample-ride.gpx')
  .then((r) => (r.ok ? r.text() : Promise.reject(new Error(r.status))))
  .then((txt) => setRide(new File([txt], 'sample-ride.gpx'), false))
  .catch(() => { els.rideMeta.textContent = 'Choose a GPX, FIT or TCX file'; els.rideName.textContent = 'No ride loaded'; });
requestAnimationFrame(loop);
