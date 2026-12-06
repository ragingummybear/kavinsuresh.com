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

const audioGraphs = new WeakMap();
// Routes the element's audio through Web Audio once, so it can be recorded.
function audioFor(video) {
  let g = audioGraphs.get(video);
  if (!g) {
    const AC = window.AudioContext || window.webkitAudioContext;
    const ac = new AC();
    const src = ac.createMediaElementSource(video);
    const speakers = ac.createGain();
    const rec = ac.createMediaStreamDestination();
    src.connect(speakers).connect(ac.destination);
    src.connect(rec);
    g = { ac, speakers, rec };
    audioGraphs.set(video, g);
  }
  return g;
}

/**
 * @param {object} p
 * @param {HTMLCanvasElement} p.canvas   canvas that render() draws into
 * @param {HTMLVideoElement|null} p.video  source video, or null for the demo scene
 * @param {number} p.start  clip start (s)   @param {number} p.end  clip end (s)
 * @param {(t:number)=>void} p.render   draws the frame for clip time t
 * @param {(f:number)=>void} p.onProgress   0..1
 * @param {AbortSignal} p.signal
 */
export async function recordClip({ canvas, video, start, end, fps = 30, render, onProgress, signal }) {
  const fmt = pickFormat();
  if (!fmt) throw new Error('This browser cannot record video. Try a current version of Chrome, Edge or Safari.');
  const stream = canvas.captureStream(fps);
  let graph = null;
  if (video) {
    try {
      graph = audioFor(video);
      await graph.ac.resume();
      for (const tr of graph.rec.stream.getAudioTracks()) stream.addTrack(tr);
      graph.speakers.gain.value = 0; // keep export quiet
    } catch { graph = null; }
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

  if (video) {
    video.pause();
    video.muted = false;
    video.currentTime = start;
    await new Promise((res) => video.addEventListener('seeked', res, { once: true }));
  }
  render(start);
  rec.start(500);

  await new Promise((resolve, reject) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    signal?.addEventListener('abort', () => { done = true; reject(new DOMException('Export cancelled', 'AbortError')); }, { once: true });
    if (video) {
      const tick = () => {
        if (done) return;
        const t = video.currentTime;
        render(t);
        onProgress?.((t - start) / (end - start));
        if (t >= end || video.ended) return finish();
        video.requestVideoFrameCallback ? video.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
      };
      video.play().then(() => tick(), reject);
    } else {
      const t0 = performance.now();
      const tick = () => {
        if (done) return;
        const t = start + (performance.now() - t0) / 1000;
        render(Math.min(t, end));
        onProgress?.((t - start) / (end - start));
        if (t >= end) return finish();
        requestAnimationFrame(tick);
      };
      tick();
    }
  }).finally(() => {
    if (video) video.pause();
    if (graph) graph.speakers.gain.value = 1;
    if (rec.state !== 'inactive') rec.stop();
  });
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
