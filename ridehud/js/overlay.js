// Draws the data overlay onto a 2D canvas context. Pure rendering: no DOM state.
import { at } from './ride.js';

export const ZONES = [
  { max: 0.55, name: 'Recovery', color: '#9aa3ad' },
  { max: 0.75, name: 'Endurance', color: '#3d8bff' },
  { max: 0.90, name: 'Tempo', color: '#2fbf71' },
  { max: 1.05, name: 'Threshold', color: '#f5c518' },
  { max: 1.20, name: 'VO2 max', color: '#ff8a1f' },
  { max: 1.50, name: 'Anaerobic', color: '#ff3b30' },
  { max: Infinity, name: 'Sprint', color: '#c04dff' },
];
export const zoneOf = (w, ftp) => (ftp > 0 && Number.isFinite(w) ? ZONES.findIndex((z) => w / ftp <= z.max) : -1);

export const DEFAULTS = {
  widgets: { power: true, hr: true, cad: true, speed: true, grade: true, elev: true, map: true, time: true },
  units: 'imperial', ftp: 250, ftpPct: true, powerAvg: 3, style: 'panels', scale: 1, accent: '#ff4d2e',
};

const NUM = '"Barlow Condensed", "Arial Narrow", sans-serif';
const TXT = 'Inter, system-ui, sans-serif';

const fmt = {
  speed: (v, u) => (u === 'metric' ? v * 3.6 : v * 2.23694),
  dist: (v, u) => (u === 'metric' ? v / 1000 : v / 1609.344),
  ele: (v, u) => (u === 'metric' ? v : v * 3.28084),
  time: (s) => {
    s = Math.max(0, Math.floor(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0');
  },
};
export { fmt };

const cache = new Map();

// t = seconds since ride start
export function drawOverlay(ctx, W, H, ride, t, o) {
  if (!ride) return;
  const u = (Math.min(W, H) / 1080) * o.scale;
  const m = Math.round(44 * u), gap = Math.round(12 * u), rowH = Math.round(186 * u);
  const clean = o.style === 'clean';
  const metric = o.units;
  const w = o.widgets;
  const has = ride.has;
  ctx.save();
  ctx.textBaseline = 'alphabetic';
  if (clean) { ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 10 * u; ctx.shadowOffsetY = 2 * u; }

  // ----- bottom row: power + stat tiles, elevation on the right
  const tiles = [];
  if (w.hr && has.hr) tiles.push({ label: 'Heart rate', v: at(ride, 'hr', t), unit: 'bpm', dp: 0, color: '#ff5a7a' });
  if (w.cad && has.cad) tiles.push({ label: 'Cadence', v: at(ride, 'cad', t), unit: 'rpm', dp: 0, color: '#62d0ff' });
  if (w.speed && has.speed) tiles.push({ label: 'Speed', v: fmt.speed(at(ride, 'speed', t), metric), unit: metric === 'metric' ? 'km/h' : 'mph', dp: 1, color: '#ffffff' });
  if (w.grade && has.grade) tiles.push({ label: 'Grade', v: at(ride, 'grade', t), unit: '%', dp: 1, color: '#ffffff' });

  const powerW = Math.round(450 * u), tileW = Math.round(184 * u), elevW = Math.round(500 * u);
  const showPower = w.power && has.power, showElev = w.elev && has.ele && ride.s.dist;
  const rowWidth = (showPower ? powerW + gap : 0) + tiles.length * (tileW + gap);
  let y = H - m - rowH;
  let elevY = y;
  if (showElev && m + rowWidth + elevW > W - m) elevY = y - rowH - gap; // not enough room: stack
  let x = m;
  if (showPower) { drawPower(ctx, x, y, powerW, rowH, u, ride, t, o, clean); x += powerW + gap; }
  for (const tile of tiles) {
    if (x + tileW > W - m) { x = m; y -= rowH + gap; }
    drawTile(ctx, x, y, tileW, rowH, u, tile, clean);
    x += tileW + gap;
  }
  if (showElev) drawElevation(ctx, W - m - Math.min(elevW, W - 2 * m), elevY, Math.min(elevW, W - 2 * m), rowH, u, ride, t, o, clean);

  // ----- top corners
  if (w.map && has.map) {
    const size = Math.round(280 * u);
    drawMap(ctx, W - m - size, m, size, size, u, ride, t, o, clean);
  }
  if (w.time) {
    const tw = Math.round(250 * u), th = Math.round(104 * u);
    if (!clean) panel(ctx, m, m, tw, th, u);
    label(ctx, 'Ride time', m + 20 * u, m + 34 * u, u);
    big(ctx, fmt.time(t), m + 20 * u, m + 88 * u, 54 * u, '#fff', clean);
  }
  ctx.restore();
}

function panel(ctx, x, y, w, h, u) {
  ctx.save();
  ctx.fillStyle = 'rgba(12,13,16,0.62)';
  rr(ctx, x, y, w, h, 14 * u);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = Math.max(1, u);
  ctx.stroke();
  ctx.restore();
}
function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h);
}
function label(ctx, s, x, y, u, color = 'rgba(255,255,255,0.72)') {
  ctx.font = `600 ${Math.round(19 * u)}px ${TXT}`;
  ctx.fillStyle = color;
  ctx.fillText(s, x, y);
}
function big(ctx, s, x, y, size, color) {
  ctx.font = `700 ${Math.round(size)}px ${NUM}`;
  ctx.fillStyle = color;
  ctx.fillText(s, x, y);
  return ctx.measureText(s).width;
}
const show = (v, dp) => (Number.isFinite(v) ? v.toFixed(dp) : '--');

function drawTile(ctx, x, y, w, h, u, tile, clean) {
  if (!clean) panel(ctx, x, y, w, h, u);
  ctx.fillStyle = tile.color;
  if (!clean) { rr(ctx, x + 20 * u, y + 22 * u, 8 * u, 8 * u, 4 * u); ctx.fill(); }
  label(ctx, tile.label, x + (clean ? 20 : 36) * u, y + 32 * u, u);
  big(ctx, show(tile.v, tile.dp), x + 20 * u, y + 122 * u, 72 * u, '#fff', clean);
  ctx.font = `600 ${Math.round(22 * u)}px ${NUM}`;
  ctx.fillStyle = 'rgba(255,255,255,0.7)';
  ctx.fillText(tile.unit, x + 20 * u, y + 158 * u);
}

function drawPower(ctx, x, y, w, h, u, ride, t, o, clean) {
  const key = o.powerAvg === 10 ? 'power10' : o.powerAvg === 3 ? 'power3' : 'power';
  const watts = at(ride, key, t);
  const z = zoneOf(watts, o.ftp);
  const zc = z >= 0 ? ZONES[z].color : o.accent;
  if (!clean) panel(ctx, x, y, w, h, u);
  label(ctx, o.powerAvg > 1 ? `Power · ${o.powerAvg}s` : 'Power', x + 22 * u, y + 32 * u, u);
  const vw = big(ctx, show(watts, 0), x + 20 * u, y + 116 * u, 92 * u, '#fff', clean);
  ctx.font = `600 ${Math.round(30 * u)}px ${NUM}`;
  ctx.fillStyle = 'rgba(255,255,255,0.75)';
  ctx.fillText('W', x + 26 * u + vw, y + 116 * u);

  // zone bar
  if (o.ftp > 0) {
    const bx = x + 22 * u, by = y + h - 26 * u, bw = 190 * u, seg = bw / 7;
    for (let i = 0; i < 7; i++) {
      ctx.fillStyle = i === z ? ZONES[i].color : 'rgba(255,255,255,0.18)';
      rr(ctx, bx + i * seg, by - (i === z ? 4 * u : 0), seg - 3 * u, (i === z ? 12 : 6) * u, 2 * u);
      ctx.fill();
    }
    if (z >= 0) label(ctx, `Z${z + 1} ${ZONES[z].name}${o.ftpPct ? ' · ' + Math.round((watts / o.ftp) * 100) + '% FTP' : ''}`, bx, by - 14 * u, u * 0.9, zc);
  }

  // last 30 s sparkline as bars
  const sx = x + w - 180 * u, sw = 160 * u, sy = y + 46 * u, sh = h - 70 * u;
  const max = Math.max(o.ftp ? o.ftp * 1.6 : 0, ride.summary.maxPower * 0.7 || 400);
  const n = 30, bw = sw / n;
  for (let i = 0; i < n; i++) {
    const tt = t - (n - 1 - i);
    const v = at(ride, 'power', tt);
    if (!Number.isFinite(v)) continue;
    const bh = Math.max(2 * u, Math.min(1, v / max) * sh);
    const zi = zoneOf(v, o.ftp);
    ctx.globalAlpha = 0.35 + 0.65 * (i / n);
    ctx.fillStyle = zi >= 0 ? ZONES[zi].color : o.accent;
    ctx.fillRect(sx + i * bw, sy + sh - bh, bw - 1.5 * u, bh);
  }
  ctx.globalAlpha = 1;
}

function staticLayer(id, w, h, draw) {
  const key = id + ':' + Math.round(w) + 'x' + Math.round(h);
  let c = cache.get(key);
  if (!c) {
    c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
    draw(c.getContext('2d'), c.width, c.height);
    if (cache.size > 24) cache.clear();
    cache.set(key, c);
  }
  return c;
}

function drawElevation(ctx, x, y, w, h, u, ride, t, o, clean) {
  if (!clean) panel(ctx, x, y, w, h, u);
  const px = x + 20 * u, py = y + 50 * u, pw = w - 40 * u, ph = h - 70 * u;
  const { eleSmooth: e, dist: d } = ride.s;
  const d0 = d.find(Number.isFinite) || 0, d1 = d[ride.n - 1];
  const lo = ride.summary.eleMin, hi = Math.max(ride.summary.eleMax, lo + 20);
  const X = (dd) => ((dd - d0) / (d1 - d0 || 1)) * pw;
  const Y = (ee) => ph - ((ee - lo) / (hi - lo)) * ph * 0.9;
  const layer = staticLayer('elev' + ride.t0 + o.accent, pw, ph, (c, cw, ch) => {
    c.beginPath(); c.moveTo(0, ch);
    for (let i = 0; i < ride.n; i += Math.max(1, Math.floor(ride.n / 800))) c.lineTo(X(d[i]), Y(e[i]));
    c.lineTo(cw, ch); c.closePath();
    c.fillStyle = 'rgba(255,255,255,0.16)'; c.fill();
  });
  ctx.drawImage(layer, px, py);

  // ridden part in accent
  const ti = Math.max(0, Math.min(ride.n - 1, t));
  const cx = X(at(ride, 'dist', ti));
  ctx.save();
  ctx.beginPath(); ctx.moveTo(px, py + ph);
  const step = Math.max(1, Math.floor(ride.n / 800));
  for (let i = 0; i <= ti; i += step) ctx.lineTo(px + X(d[i]), py + Y(e[i]));
  ctx.lineTo(px + cx, py + Y(at(ride, 'eleSmooth', ti))); ctx.lineTo(px + cx, py + ph); ctx.closePath();
  ctx.fillStyle = o.accent; ctx.globalAlpha = 0.85; ctx.fill();
  ctx.restore();

  const cy = py + Y(at(ride, 'eleSmooth', ti));
  ctx.fillStyle = '#fff';
  ctx.beginPath(); ctx.arc(px + cx, cy, 7 * u, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = o.accent; ctx.lineWidth = 3 * u; ctx.stroke();

  const dist = fmt.dist(at(ride, 'dist', ti) - d0, o.units), ele = fmt.ele(at(ride, 'ele', ti), o.units);
  const du = o.units === 'metric' ? 'km' : 'mi', eu = o.units === 'metric' ? 'm' : 'ft';
  label(ctx, 'Distance', x + 22 * u, y + 32 * u, u);
  ctx.font = `700 ${Math.round(30 * u)}px ${NUM}`; ctx.fillStyle = '#fff';
  ctx.fillText(show(dist, 1) + ' ' + du, x + 118 * u, y + 34 * u);
  ctx.textAlign = 'right';
  ctx.fillText(show(ele, 0) + ' ' + eu, x + w - 22 * u, y + 34 * u);
  ctx.textAlign = 'left';
}

function drawMap(ctx, x, y, w, h, u, ride, t, o, clean) {
  if (!clean) panel(ctx, x, y, w, h, u);
  const tr = ride.track, pad = 26 * u;
  const sx = (w - 2 * pad) / (tr.maxX - tr.minX || 1), sy = (h - 2 * pad) / (tr.maxY - tr.minY || 1);
  const k = Math.min(sx, sy);
  const ox = x + pad + ((w - 2 * pad) - (tr.maxX - tr.minX) * k) / 2;
  const oy = y + pad + ((h - 2 * pad) - (tr.maxY - tr.minY) * k) / 2;
  const P = (i) => [(tr.x[i] - tr.minX) * k, (tr.y[i] - tr.minY) * k];
  const layer = staticLayer('map' + ride.t0, w, h, (c) => {
    c.lineJoin = c.lineCap = 'round';
    c.beginPath();
    let started = false;
    for (let i = 0; i < ride.n; i += Math.max(1, Math.floor(ride.n / 1500))) {
      if (!Number.isFinite(tr.x[i])) continue;
      const [a, b] = P(i);
      started ? c.lineTo(a, b) : c.moveTo(a, b); started = true;
    }
    c.strokeStyle = 'rgba(0,0,0,0.45)'; c.lineWidth = 9 * u; c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.85)'; c.lineWidth = 4.5 * u; c.stroke();
  });
  ctx.drawImage(layer, ox, oy);
  const i = Math.max(0, Math.min(ride.n - 1, Math.round(t)));
  if (Number.isFinite(tr.x[i])) {
    const [a, b] = P(i);
    ctx.fillStyle = o.accent;
    ctx.globalAlpha = 0.3;
    ctx.beginPath(); ctx.arc(ox + a, oy + b, 16 * u, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath(); ctx.arc(ox + a, oy + b, 8 * u, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 3 * u; ctx.stroke();
  }
}

// Stand-in footage when no video is loaded: a dusk road scene that moves with the ride.
export function drawDemoScene(ctx, W, H, ride, t) {
  const d = ride ? at(ride, 'dist', Math.max(0, t)) || 0 : t * 9;
  const g = ride && ride.has.grade ? at(ride, 'grade', Math.max(0, t)) || 0 : 0;
  const horizon = H * (0.52 + Math.max(-0.06, Math.min(0.06, g / 100)));
  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, '#1d2a4a'); sky.addColorStop(0.6, '#7a4a6a'); sky.addColorStop(1, '#f39a6b');
  ctx.fillStyle = sky; ctx.fillRect(0, 0, W, horizon);
  ctx.fillStyle = '#ffd9a0';
  ctx.beginPath(); ctx.arc(W * 0.68, horizon - H * 0.04, H * 0.07, 0, Math.PI * 2); ctx.fill();
  const layers = [
    { c: '#4a3a5c', amp: 0.12, f: 0.0006, par: 0.08 },
    { c: '#33294a', amp: 0.09, f: 0.0011, par: 0.2 },
    { c: '#1f1a33', amp: 0.06, f: 0.002, par: 0.45 },
  ];
  for (const L of layers) {
    ctx.fillStyle = L.c; ctx.beginPath(); ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += W / 80) {
      const wx = x + d * L.par * 6;
      const hh = Math.sin(wx * L.f) * 0.6 + Math.sin(wx * L.f * 2.7 + 1.3) * 0.4;
      ctx.lineTo(x, horizon - H * L.amp * (0.6 + 0.4 * hh));
    }
    ctx.lineTo(W, H); ctx.closePath(); ctx.fill();
  }
  ctx.fillStyle = '#17141f'; ctx.fillRect(0, horizon, W, H - horizon);
  // road
  const vx = W * 0.5;
  ctx.fillStyle = '#2b2836';
  ctx.beginPath(); ctx.moveTo(vx - W * 0.01, horizon); ctx.lineTo(vx + W * 0.01, horizon);
  ctx.lineTo(W * 0.95, H); ctx.lineTo(W * 0.05, H); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#f5e6c8';
  for (let k = 0; k < 14; k++) {
    const p = ((k + (d / 6) % 1) / 14) ** 2.2;
    const yy = horizon + (H - horizon) * p, hw = W * 0.004 * (0.3 + p * 3), len = (H - horizon) * 0.05 * (0.2 + p);
    ctx.fillRect(vx - hw, yy, hw * 2, len);
  }
}
