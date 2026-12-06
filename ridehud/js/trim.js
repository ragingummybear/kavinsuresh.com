// Trim bar: drag the ends to trim, split at the playhead and remove sections to cut the middle.
// The clip is a list of sections covering [0, duration]; each section is kept or removed.

const MIN = 0.3; // shortest section, seconds

export function createTrim({ track, getDur, getT, seek, onChange, drawBg }) {
  let segs = [], tin = 0, tout = 0, sel = -1;
  const pct = (t) => (getDur() ? (t / getDur()) * 100 : 0);

  const api = {
    reset() {
      const d = getDur();
      segs = [{ s: 0, e: d, keep: true }]; tin = 0; tout = d; sel = -1;
      render(); onChange();
    },
    split(t = getT()) {
      const i = segs.findIndex((g) => t > g.s + MIN && t < g.e - MIN);
      if (i < 0) return false;
      const g = segs[i];
      segs.splice(i, 1, { s: g.s, e: t, keep: g.keep }, { s: t, e: g.e, keep: g.keep });
      sel = i + 1;
      render(); onChange();
      return true;
    },
    toggleSelected() {
      if (sel < 0) return;
      segs[sel].keep = !segs[sel].keep;
      if (!api.ranges().length) segs[sel].keep = true; // never remove everything
      render(); onChange();
    },
    selected: () => (sel >= 0 ? segs[sel] : null),
    // kept time ranges in clip seconds, in order, merged
    ranges() {
      const out = [];
      for (const g of segs) {
        if (!g.keep) continue;
        const s = Math.max(g.s, tin), e = Math.min(g.e, tout);
        if (e - s < 0.05) continue;
        const last = out[out.length - 1];
        if (last && Math.abs(last.e - s) < 0.01) last.e = e; else out.push({ s, e });
      }
      return out;
    },
    kept: () => api.ranges().reduce((a, r) => a + r.e - r.s, 0),
    isTrimmed: () => segs.length > 1 || tin > 0.01 || tout < getDur() - 0.01,
    // where playback should be for time t: t itself if kept, else the next kept start (null at the end)
    playable(t) {
      for (const r of api.ranges()) {
        if (t < r.s) return r.s;
        if (t < r.e - 0.02) return t;
      }
      return null;
    },
    first: () => (api.ranges()[0] || { s: 0 }).s,
    playhead(t) { if (ph) ph.style.left = pct(t) + '%'; },
    render: () => render(),
    redrawBg() { if (bg && drawBg) drawBg(bg, getDur()); },
  };

  let ph = null, bg = null;
  function render() {
    const d = getDur();
    track.replaceChildren();
    bg = document.createElement('canvas'); bg.className = 'tbg';
    track.append(bg);
    if (drawBg) requestAnimationFrame(() => drawBg(bg, d));
    segs.forEach((g, i) => {
      const el = document.createElement('div');
      el.className = 'tseg' + (g.keep ? '' : ' cut') + (i === sel ? ' sel' : '');
      el.style.left = pct(g.s) + '%'; el.style.width = pct(g.e - g.s) + '%';
      if (!g.keep && pct(g.e - g.s) > 6) el.textContent = 'Removed';
      track.append(el);
      if (i > 0) {
        const b = document.createElement('div');
        b.className = 'cutline'; b.style.left = pct(g.s) + '%'; b.dataset.b = i;
        b.title = 'Drag to move this split';
        track.append(b);
      }
    });
    for (const [cls, l, w] of [['out', 0, pct(tin)], ['out', pct(tout), 100 - pct(tout)]]) {
      if (w <= 0) continue;
      const o = document.createElement('div'); o.className = cls; o.style.left = l + '%'; o.style.width = w + '%'; track.append(o);
    }
    for (const [k, t] of [['in', tin], ['out', tout]]) {
      const h = document.createElement('div');
      h.className = 'handle h-' + k; h.dataset.h = k; h.style.left = pct(t) + '%';
      h.setAttribute('role', 'slider'); h.tabIndex = 0;
      h.setAttribute('aria-label', k === 'in' ? 'Trim start' : 'Trim end');
      h.setAttribute('aria-valuemin', '0'); h.setAttribute('aria-valuemax', String(Math.round(d)));
      h.setAttribute('aria-valuenow', String(Math.round(t)));
      track.append(h);
    }
    ph = document.createElement('div'); ph.className = 'tph'; track.append(ph);
    api.playhead(getT());
  }

  // pointer interaction
  let drag = null;
  const tAt = (x) => {
    const r = track.getBoundingClientRect();
    return Math.max(0, Math.min(getDur(), ((x - r.left) / r.width) * getDur()));
  };
  track.addEventListener('pointerdown', (e) => {
    if (!getDur()) return;
    const h = e.target.dataset.h, b = e.target.dataset.b;
    drag = h ? { h } : b ? { b: +b } : { scrub: true };
    if (drag.scrub) {
      const t = tAt(e.clientX);
      const i = segs.findIndex((g) => t >= g.s && t <= g.e);
      sel = i; render(); seek(t); onChange();
    }
    track.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  track.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const t = tAt(e.clientX);
    if (drag.h === 'in') { tin = Math.min(t, tout - MIN * 2); seek(tin); }
    else if (drag.h === 'out') { tout = Math.max(t, tin + MIN * 2); seek(tout); }
    else if (drag.b != null) {
      const a = segs[drag.b - 1], c = segs[drag.b];
      const v = Math.max(a.s + MIN, Math.min(c.e - MIN, t));
      a.e = v; c.s = v; seek(v);
    } else { seek(t); return; }
    render(); onChange();
  });
  const end = () => { drag = null; };
  track.addEventListener('pointerup', end); track.addEventListener('pointercancel', end);
  track.addEventListener('keydown', (e) => {
    const h = e.target.dataset?.h;
    if (!h || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    const step = (e.shiftKey ? 5 : 0.5) * (e.key === 'ArrowLeft' ? -1 : 1);
    if (h === 'in') { tin = Math.max(0, Math.min(tout - MIN * 2, tin + step)); seek(tin); }
    else { tout = Math.min(getDur(), Math.max(tin + MIN * 2, tout + step)); seek(tout); }
    render(); onChange();
    track.querySelector('.h-' + h)?.focus();
  });
  new ResizeObserver(() => { if (bg && drawBg) drawBg(bg, getDur()); }).observe(track);

  return api;
}
