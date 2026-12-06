// Records the preview canvas (plus the video's audio) into a video file with MediaRecorder.
// Recording runs in real time: a 60 s clip takes about 60 s to export.

export function pickFormat() {
  const options = [
    ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'mp4'],
    ['video/mp4;codecs=avc1,mp4a.40.2', 'mp4'],
    ['video/mp4', 'mp4'],
    ['video/webm;codecs=vp9,opus', 'webm'],
    ['video/webm;codecs=vp8,opus', 'webm'],
    ['video/webm', 'webm'],
  ];
  if (typeof MediaRecorder === 'undefined') return null;
  for (const [mime, ext] of options) if (MediaRecorder.isTypeSupported(mime)) return { mime, ext };
  return null;
}

/**
 * @param {object} p
 * @param {HTMLCanvasElement} p.canvas   canvas that render() draws into
 * @param {HTMLVideoElement|null} p.video  source video, or null for the demo scene
 * @param {{s:number,e:number}[]} p.ranges  clip time ranges to keep, in order
 * @param {(t:number)=>void} p.render   draws the frame for clip time t
 * @param {(f:number)=>void} p.onProgress   0..1
 * @param {AbortSignal} p.signal
 * @param {object} [p.bus]   shared audio graph (js/audio.js); its mix is recorded
 * @param {(r:{s:number,e:number})=>void} [p.onRangeStart]   called as each kept part starts playing
 * @param {()=>void} [p.onRangeEnd]
 */
export async function recordClip({ canvas, video, ranges, fps = 30, render, onProgress, signal, bus, onRangeStart, onRangeEnd }) {
  const fmt = pickFormat();
  if (!fmt) throw new Error('This browser cannot record video. Try a current version of Chrome, Edge or Safari.');
  if (!ranges?.length) throw new Error('Nothing to export: every part of the clip is trimmed out.');
  const stream = canvas.captureStream(fps);
  if (bus) {
    await bus.ac.resume();
    for (const tr of bus.rec.stream.getAudioTracks()) stream.addTrack(tr);
    bus.monitor.gain.value = 0; // keep export quiet
  }
  const px = canvas.width * canvas.height;
  const rec = new MediaRecorder(stream, {
    mimeType: fmt.mime,
    videoBitsPerSecond: Math.round(Math.min(40e6, Math.max(6e6, px * fps * 0.18))),
    audioBitsPerSecond: 192000,
  });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const stopped = new Promise((res) => (rec.onstop = res));
  const total = ranges.reduce((a, r) => a + r.e - r.s, 0);
  let done = 0, aborted = false;
  signal?.addEventListener('abort', () => (aborted = true), { once: true });
  const check = () => { if (aborted) throw new DOMException('Export cancelled', 'AbortError'); };

  try {
    for (const [i, r] of ranges.entries()) {
      check();
      // jump to the next kept part while the recorder is paused, so the cut is seamless
      if (video) {
        video.pause();
        video.muted = false;
        video.currentTime = r.s;
        await new Promise((res) => video.addEventListener('seeked', res, { once: true }));
      }
      render(r.s);
      if (i === 0) rec.start(500); else rec.resume();
      await new Promise((resolve, reject) => {
        const fin = () => resolve();
        if (video) {
          const tick = () => {
            if (aborted) return reject(new DOMException('Export cancelled', 'AbortError'));
            const t = video.currentTime;
            render(Math.min(t, r.e));
            onProgress?.((done + Math.min(t, r.e) - r.s) / total);
            if (t >= r.e - 0.02 || video.ended) return fin();
            video.requestVideoFrameCallback ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
          };
          // frame callbacks stop when the video ends, so listen for the end too
          video.addEventListener('ended', fin, { once: true });
          video.play().then(() => { onRangeStart?.(r); tick(); }, reject);
        } else {
          const t0 = performance.now();
          onRangeStart?.(r);
          const tick = () => {
            if (aborted) return reject(new DOMException('Export cancelled', 'AbortError'));
            const t = r.s + (performance.now() - t0) / 1000;
            render(Math.min(t, r.e));
            onProgress?.((done + Math.min(t, r.e) - r.s) / total);
            if (t >= r.e) return fin();
            requestAnimationFrame(tick);
          };
          tick();
        }
      });
      onRangeEnd?.();
      if (video) video.pause();
      if (rec.state === 'recording') rec.pause();
      done += r.e - r.s;
    }
  } finally {
    if (video) video.pause();
    onRangeEnd?.();
    if (bus) bus.monitor.gain.value = 1;
    if (rec.state !== 'inactive') rec.stop();
  }
  await stopped;
  stream.getVideoTracks().forEach((t) => t.stop());
  return { blob: new Blob(chunks, { type: fmt.mime.split(';')[0] }), ext: fmt.ext };
}

// Saves a Blob: through the Claude artifact downloads capability when hosted there,
// otherwise with a normal download link.
export async function saveBlob(blob, filename) {
  if (window.claude?.use) {
    try {
      const dl = await window.claude.use('downloads');
      if (dl) { await dl.save({ filename, data: blob }); return; }
    } catch (e) {
      if (e?.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
