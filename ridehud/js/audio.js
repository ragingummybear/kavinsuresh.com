// One shared Web Audio graph for preview and export.
//   video element -> orig gain --\
//   voice clips   -> voice gain --> mix -> monitor -> speakers
//                                     \-> rec (MediaStream, recorded on export)

let bus = null;
const attached = new WeakSet();

export function audio() {
  if (!bus) {
    const AC = window.AudioContext || window.webkitAudioContext;
    const ac = new AC();
    bus = {
      ac,
      orig: ac.createGain(),
      voice: ac.createGain(),
      mix: ac.createGain(),
      monitor: ac.createGain(),
      rec: ac.createMediaStreamDestination(),
    };
    bus.orig.connect(bus.mix);
    bus.voice.connect(bus.mix);
    bus.mix.connect(bus.monitor).connect(ac.destination);
    bus.mix.connect(bus.rec);
  }
  return bus;
}

export const audioStarted = () => !!bus;

// Route a video element's sound through the graph (once per element).
export function attachVideo(video) {
  const a = audio();
  if (!attached.has(video)) {
    a.ac.createMediaElementSource(video).connect(a.orig);
    attached.add(video);
  }
  return a;
}
