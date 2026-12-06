// Ride file parsers. Each returns an array of raw points:
// { t: epoch ms, lat, lon, ele, hr, cad, power, temp, speed (m/s), dist (m) }
// Any field may be undefined when the file does not record it.

export async function parseRideFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.fit')) return parseFIT(await file.arrayBuffer());
  const text = await file.text();
  if (name.endsWith('.tcx') || /<TrainingCenterDatabase/i.test(text.slice(0, 2000))) return parseTCX(text);
  return parseGPX(text);
}

// ---------- XML helpers (namespace agnostic) ----------
function xml(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('This file is not valid XML.');
  return doc;
}
const num = (s) => {
  if (s == null) return undefined;
  const v = parseFloat(s);
  return Number.isFinite(v) ? v : undefined;
};
function descendants(el) {
  const out = {};
  for (const d of el.getElementsByTagName('*')) {
    const k = d.localName.toLowerCase();
    if (!(k in out) && d.children.length === 0) out[k] = d.textContent.trim();
  }
  return out;
}

// GPX 1.1 with Garmin TrackPointExtension, Strava/Wahoo/Hammerhead style <power>
export function parseGPX(text) {
  const doc = xml(text);
  const pts = [];
  for (const p of doc.getElementsByTagNameNS('*', 'trkpt')) {
    const d = descendants(p);
    const time = Date.parse(d.time);
    if (!Number.isFinite(time)) continue;
    pts.push({
      t: time,
      lat: num(p.getAttribute('lat')),
      lon: num(p.getAttribute('lon')),
      ele: num(d.ele),
      hr: num(d.hr ?? d.heartrate),
      cad: num(d.cad ?? d.cadence),
      power: num(d.power ?? d.powerinwatts ?? d.watts),
      temp: num(d.atemp ?? d.temp),
      speed: num(d.speed),
    });
  }
  if (!pts.length) throw new Error('No timestamped track points found in this GPX file.');
  return pts;
}

export function parseTCX(text) {
  const doc = xml(text);
  const pts = [];
  for (const p of doc.getElementsByTagNameNS('*', 'Trackpoint')) {
    const d = descendants(p);
    const time = Date.parse(d.time);
    if (!Number.isFinite(time)) continue;
    pts.push({
      t: time,
      lat: num(d.latitudedegrees),
      lon: num(d.longitudedegrees),
      ele: num(d.altitudemeters),
      dist: num(d.distancemeters),
      hr: num(d.value), // HeartRateBpm > Value
      cad: num(d.cadence),
      power: num(d.watts),
      speed: num(d.speed),
    });
  }
  if (!pts.length) throw new Error('No timestamped track points found in this TCX file.');
  return pts;
}

// ---------- FIT (Garmin / Wahoo / Hammerhead native format) ----------
const FIT_EPOCH = 631065600; // seconds between 1970-01-01 and 1989-12-31 UTC
const SEMI = 180 / 2 ** 31;
const BASE = {
  0x00: [1, 'u8', 0xff], 0x01: [1, 's8', 0x7f], 0x02: [1, 'u8', 0xff], 0x0a: [1, 'u8', 0],
  0x0d: [1, 'u8', 0xff], 0x83: [2, 's16', 0x7fff], 0x84: [2, 'u16', 0xffff], 0x8b: [2, 'u16', 0],
  0x85: [4, 's32', 0x7fffffff], 0x86: [4, 'u32', 0xffffffff], 0x8c: [4, 'u32', 0],
  0x88: [4, 'f32', null], 0x89: [8, 'f64', null],
};

export function parseFIT(buf) {
  const v = new DataView(buf);
  const headerSize = v.getUint8(0);
  const sig = String.fromCharCode(v.getUint8(8), v.getUint8(9), v.getUint8(10), v.getUint8(11));
  if (sig !== '.FIT') throw new Error('This does not look like a FIT file.');
  const end = Math.min(buf.byteLength, headerSize + v.getUint32(4, true));
  const defs = {};
  const pts = [];
  let pos = headerSize;
  let lastTs = 0;

  const read = (type, off, le) => {
    switch (type) {
      case 'u8': return v.getUint8(off);
      case 's8': return v.getInt8(off);
      case 'u16': return v.getUint16(off, le);
      case 's16': return v.getInt16(off, le);
      case 'u32': return v.getUint32(off, le);
      case 's32': return v.getInt32(off, le);
      case 'f32': return v.getFloat32(off, le);
      case 'f64': return v.getFloat64(off, le);
    }
  };

  while (pos < end) {
    const h = v.getUint8(pos++);
    let local, compressedTs = null;
    if (h & 0x80) {
      local = (h >> 5) & 3;
      const off = h & 0x1f;
      let ts = (lastTs & ~0x1f) + off;
      if (off < (lastTs & 0x1f)) ts += 0x20;
      compressedTs = ts;
    } else if (h & 0x40) {
      // definition message
      local = h & 0x0f;
      const le = v.getUint8(pos + 1) === 0;
      const global = v.getUint16(pos + 2, le);
      const n = v.getUint8(pos + 4);
      pos += 5;
      const fields = [];
      for (let i = 0; i < n; i++, pos += 3) {
        fields.push({ num: v.getUint8(pos), size: v.getUint8(pos + 1), base: v.getUint8(pos + 2) });
      }
      let devSize = 0;
      if (h & 0x20) {
        const nd = v.getUint8(pos++);
        for (let i = 0; i < nd; i++, pos += 3) devSize += v.getUint8(pos + 1);
      }
      defs[local] = { le, global, fields, devSize };
      continue;
    } else {
      local = h & 0x0f;
    }

    const def = defs[local];
    if (!def) throw new Error('Corrupt FIT file (data before definition).');
    const rec = {};
    for (const f of def.fields) {
      const bt = BASE[f.base];
      if (bt && bt[0] === f.size) {
        const val = read(bt[1], pos, def.le);
        if (bt[2] === null ? Number.isFinite(val) : val !== bt[2]) rec[f.num] = val;
      }
      pos += f.size;
    }
    pos += def.devSize;
    if (rec[253] != null) lastTs = rec[253];
    if (compressedTs != null) { rec[253] = compressedTs; lastTs = compressedTs; }

    if (def.global === 20 && rec[253] != null) {
      const alt = rec[78] != null ? rec[78] / 5 - 500 : rec[2] != null ? rec[2] / 5 - 500 : undefined;
      const spd = rec[73] != null ? rec[73] / 1000 : rec[6] != null ? rec[6] / 1000 : undefined;
      pts.push({
        t: (rec[253] + FIT_EPOCH) * 1000,
        lat: rec[0] != null ? rec[0] * SEMI : undefined,
        lon: rec[1] != null ? rec[1] * SEMI : undefined,
        ele: alt,
        hr: rec[3],
        cad: rec[4],
        dist: rec[5] != null ? rec[5] / 100 : undefined,
        speed: spd,
        power: rec[7],
        temp: rec[13],
      });
    }
  }
  if (!pts.length) throw new Error('No record messages found in this FIT file.');
  return pts;
}

// ---------- Video creation time from the MP4/MOV "mvhd" box ----------
export async function videoCreationTime(file) {
  const MAC_EPOCH = 2082844800; // seconds between 1904-01-01 and 1970-01-01
  const readU = async (start, len) => new DataView(await file.slice(start, start + len).arrayBuffer());
  let pos = 0;
  for (let guard = 0; guard < 64 && pos + 8 <= file.size; guard++) {
    const hv = await readU(pos, 16);
    let size = hv.getUint32(0);
    const type = String.fromCharCode(hv.getUint8(4), hv.getUint8(5), hv.getUint8(6), hv.getUint8(7));
    let hdr = 8;
    if (size === 1) { size = Number(hv.getBigUint64(8)); hdr = 16; }
    else if (size === 0) size = file.size - pos;
    if (type === 'moov') {
      const len = Math.min(size, 64 * 1024 * 1024);
      const m = await readU(pos + hdr, len - hdr);
      let p = 0;
      while (p + 8 <= m.byteLength) {
        const s = m.getUint32(p);
        const t = String.fromCharCode(m.getUint8(p + 4), m.getUint8(p + 5), m.getUint8(p + 6), m.getUint8(p + 7));
        if (t === 'mvhd') {
          const ver = m.getUint8(p + 8);
          const secs = ver === 1 ? Number(m.getBigUint64(p + 12)) : m.getUint32(p + 12);
          return secs > MAC_EPOCH ? (secs - MAC_EPOCH) * 1000 : null;
        }
        if (s < 8) break;
        p += s;
      }
      return null;
    }
    if (size < 8) break;
    pos += size;
  }
  return null;
}
