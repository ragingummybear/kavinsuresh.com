// Turns raw points into a 1 Hz ride timeline with derived metrics.

const FIELDS = ['lat', 'lon', 'ele', 'hr', 'cad', 'power', 'temp', 'speed', 'dist'];
const MAX_GAP = 10; // seconds; longer gaps are treated as stopped / no data

export function buildRide(points, name = 'Ride') {
  const pts = points.filter((p) => Number.isFinite(p.t)).sort((a, b) => a.t - b.t);
  if (pts.length < 2) throw new Error('The ride needs at least two timestamped points.');
  const t0 = pts[0].t;
  const n = Math.floor((pts[pts.length - 1].t - t0) / 1000) + 1;
  if (n > 3600 * 48) throw new Error('This ride is longer than 48 hours, which looks wrong.');

  const s = {};
  for (const f of FIELDS) {
    const a = new Float64Array(n).fill(NaN);
    let any = false;
    for (const p of pts) {
      if (p[f] == null || !Number.isFinite(p[f])) continue;
      a[Math.round((p.t - t0) / 1000)] = p[f];
      any = true;
    }
    s[f] = any ? fillGaps(a, f === 'lat' || f === 'lon' || f === 'dist' || f === 'ele' ? Infinity : MAX_GAP) : null;
  }

  // distance: recorded, or integrated from GPS
  if (!s.dist && s.lat && s.lon) {
    const d = new Float64Array(n).fill(NaN);
    let acc = 0, pl = NaN, po = NaN;
    for (let i = 0; i < n; i++) {
      const la = s.lat[i], lo = s.lon[i];
      if (Number.isFinite(la) && Number.isFinite(lo)) {
        if (Number.isFinite(pl)) {
          const step = haversine(pl, po, la, lo);
          if (step < 60) acc += step; // ignore GPS jumps
        }
        pl = la; po = lo;
      }
      d[i] = acc;
    }
    s.dist = d;
  }

  // speed: recorded, or from distance
  if (!s.speed && s.dist) {
    const v = new Float64Array(n).fill(NaN);
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2);
      v[i] = b > a ? (s.dist[b] - s.dist[a]) / (b - a) : 0;
    }
    s.speed = v;
  }
  if (s.speed) s.speed = smooth(s.speed, 3);

  // grade from smoothed elevation over at least ~30 m of travel
  if (s.ele && s.dist) {
    const e = smooth(s.ele, 7);
    s.eleSmooth = e;
    const g = new Float64Array(n).fill(0);
    let j = 0;
    for (let i = 0; i < n; i++) {
      while (j < i && s.dist[i] - s.dist[j + 1] >= 30) j++;
      const dd = s.dist[i] - s.dist[j];
      g[i] = dd >= 20 ? ((e[i] - e[j]) / dd) * 100 : i ? g[i - 1] : 0;
    }
    s.grade = smooth(g, 5);
  }

  if (s.power) {
    s.power3 = rolling(s.power, 3);
    s.power10 = rolling(s.power, 10);
  }

  const ride = { name, t0, n, s, has: {}, summary: {} };
  for (const f of ['power', 'hr', 'cad', 'speed', 'ele', 'lat', 'grade', 'temp']) ride.has[f] = !!s[f];
  ride.has.map = !!(s.lat && s.lon);
  ride.summary = summarize(ride);
  if (ride.has.map) ride.track = projectTrack(s.lat, s.lon);
  return ride;
}

// value at fractional second t (linear between samples)
export function at(ride, field, t) {
  const a = ride.s[field];
  if (!a || t < 0 || t > ride.n - 1) return NaN;
  const i = Math.floor(t), f = t - i;
  const v0 = a[i], v1 = a[Math.min(i + 1, ride.n - 1)];
  if (!Number.isFinite(v1)) return v0;
  if (!Number.isFinite(v0)) return v1;
  return v0 + (v1 - v0) * f;
}

function fillGaps(a, maxGap) {
  let last = -1;
  for (let i = 0; i < a.length; i++) {
    if (!Number.isFinite(a[i])) continue;
    if (last >= 0 && i - last > 1 && i - last <= maxGap) {
      for (let k = last + 1; k < i; k++) a[k] = a[last] + ((a[i] - a[last]) * (k - last)) / (i - last);
    }
    last = i;
  }
  return a;
}

function smooth(a, w) {
  const out = new Float64Array(a.length);
  const h = Math.floor(w / 2);
  for (let i = 0; i < a.length; i++) {
    let sum = 0, c = 0;
    for (let k = i - h; k <= i + h; k++) {
      if (k >= 0 && k < a.length && Number.isFinite(a[k])) { sum += a[k]; c++; }
    }
    out[i] = c ? sum / c : NaN;
  }
  return out;
}

function rolling(a, w) {
  const out = new Float64Array(a.length);
  for (let i = 0; i < a.length; i++) {
    let sum = 0, c = 0;
    for (let k = Math.max(0, i - w + 1); k <= i; k++) if (Number.isFinite(a[k])) { sum += a[k]; c++; }
    out[i] = c ? sum / c : NaN;
  }
  return out;
}

function haversine(la1, lo1, la2, lo2) {
  const R = 6371000, r = Math.PI / 180;
  const dla = (la2 - la1) * r, dlo = (lo2 - lo1) * r;
  const x = Math.sin(dla / 2) ** 2 + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(dlo / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

function projectTrack(lat, lon) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const midLat = lat.find(Number.isFinite) * Math.PI / 180;
  const k = Math.cos(midLat);
  const x = new Float64Array(lat.length), y = new Float64Array(lat.length);
  for (let i = 0; i < lat.length; i++) {
    x[i] = lon[i] * k; y[i] = -lat[i];
    if (!Number.isFinite(x[i]) || !Number.isFinite(y[i])) continue;
    minX = Math.min(minX, x[i]); maxX = Math.max(maxX, x[i]);
    minY = Math.min(minY, y[i]); maxY = Math.max(maxY, y[i]);
  }
  return { x, y, minX, maxX, minY, maxY };
}

function summarize(ride) {
  const { s, n } = ride;
  const mean = (a) => {
    if (!a) return NaN;
    let sum = 0, c = 0;
    for (const v of a) if (Number.isFinite(v)) { sum += v; c++; }
    return c ? sum / c : NaN;
  };
  const max = (a) => (a ? a.reduce((m, v) => (Number.isFinite(v) && v > m ? v : m), -Infinity) : NaN);
  let ascent = 0;
  if (s.eleSmooth) {
    let ref = s.eleSmooth[0];
    for (const e of s.eleSmooth) {
      if (!Number.isFinite(e)) continue;
      if (e - ref > 2) { ascent += e - ref; ref = e; } else if (e < ref) ref = e;
    }
  }
  let np = NaN;
  if (s.power) {
    const r30 = rolling(s.power, 30);
    np = Math.pow(mean(r30.map((v) => v ** 4)), 0.25);
  }
  return {
    duration: n - 1,
    distance: s.dist ? s.dist[n - 1] - (s.dist.find(Number.isFinite) || 0) : NaN,
    ascent,
    avgPower: mean(s.power), maxPower: max(s.power), np,
    avgHr: mean(s.hr), maxHr: max(s.hr),
    maxSpeed: max(s.speed),
    eleMin: s.eleSmooth ? -max(s.eleSmooth.map((v) => -v)) : NaN,
    eleMax: max(s.eleSmooth),
  };
}
