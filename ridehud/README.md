# RideHUD

Put your power, heart rate, cadence, speed, grade, elevation profile and route map on your cycling video, straight from the ride file your bike computer already records. Trim the clip, talk over it, and export.

**[Try it live at kavinsuresh.com/ridehud](https://kavinsuresh.com/ridehud/)**

RideHUD runs entirely in the browser. Ride files, video and voice recordings stay on your computer and are never uploaded, and there is no server, account or install.

![RideHUD editor with the sample ride loaded](docs/screenshot.png)

## What it does

- **Reads GPX, FIT and TCX** from Garmin, Wahoo, Hammerhead, Strava and most other sources. FIT is parsed natively, which matters because many GPX exports leave power out.
- **Shows upload status at a glance.** The Your files column, left of the video, marks each file amber while the sample ride is in use, grey when nothing has been added, and with a green check once your file is loaded. Click a card to choose a file, or drag files onto it. Dropping anywhere else on the page works too.
- **Syncs the ride to the video** automatically from the clip's recorded creation time (the MP4/MOV `mvhd` box). You can then fine-tune it by dragging the video's window along a ride timeline or nudging it by ±1 s and ±10 s.
- **Draws a broadcast-style overlay** with power (1 s, 3 s or 10 s average), FTP zone and a 30-second power history, heart rate, cadence, speed, grade, an elevation profile with progress, a route map and ride time. Each widget can be switched on or off, and the "% of FTP" label beside the zone has its own on/off switch.
- **Styles**: panels or a clean text-only look, adjustable size, five accent colours, imperial or metric units.
- **Trims and cuts.** Drag the ends of the trim bar to trim the start and finish, or split at the playhead and remove sections to cut out the middle. The bar shows the ride's power under the clip, so stops and efforts are easy to find. Preview playback skips removed sections.
- **Records voiceover in short takes.** Press Record at any point. After a 3-2-1 countdown the video plays while you talk, and you press again to stop. Each take becomes a clip on its own lane, lined up with the trim bar. Drag a clip to move it, delete it, or record over it to replace that part. The video's own sound drops automatically while you talk, with separate volume controls for voice and video sound.
- **Exports** the kept parts joined together, with the overlay burned in and the video sound and voiceover mixed. It saves MP4 where the browser supports it and WebM otherwise, and it can also save a single frame as a PNG.
- **Handles any aspect ratio**, so vertical phone clips get the same overlay as landscape.
- With no files loaded it shows a **synthetic sample ride** over stand-in footage and starts at the ride's hardest minute, so you can try it in a few seconds.

![A full-resolution overlay frame](docs/overlay-frame.jpg)

## Using it

1. **Add your files** in the Your files column: a ride file (`.gpx`, `.fit` or `.tcx`) and a video. Click a card or drag files onto it. Both cards turn green when loaded.
2. **Check the sync.** If the camera clock was off, drag the highlighted window on the Sync timeline. A sprint, a hard stop or a power spike makes an easy reference point.
3. **Trim.** Drag the orange ends of the trim bar. To cut out the middle, split at the playhead (`S`) on both sides of the part you don't want, click that section, and remove it.
4. **Add a voiceover (optional).** Move the playhead to where you want to talk, press **Record at playhead** (`R`), and talk after the countdown. Press again to stop. Repeat for as many takes as you like. Wear headphones so the video's sound doesn't get into your mic.
5. **Customize** what's on screen and how it looks in the right-hand column.
6. **Export video.** Export runs in real time, so keep the tab in front while it records.

### Keyboard shortcuts

| Key | Action |
|---|---|
| `Space` | Play or pause. While recording, stop recording. |
| `R` | Start or stop recording a voiceover take |
| `S` | Split the clip at the playhead |
| `Delete` | Delete the selected voice clip, or remove or restore the selected trim section |
| `←` `→` on the Sync timeline | Move the sync by 1 s, or by 10 s with `Shift` |
| `←` `→` on a trim handle | Move the trim point by 0.5 s, or by 5 s with `Shift` |

## Run it locally

It is a static site with no build step:

```bash
git clone https://github.com/ragingummybear/ridehud.git
cd ridehud
python3 -m http.server 8000
# open http://localhost:8000
```

ES modules need to be served over HTTP, so opening `index.html` straight from disk won't work. Microphone recording needs `localhost` or `https`.

Two settings at the top of `js/main.js`:

- `REPO_URL` sets the "View source" link in the header.
- `DONATE_URL` sets the "Support RideHUD" button and the thank-you note shown after an export. Leave it empty to hide both.

To host it, turn on **GitHub Pages** for the repo (Settings, then Pages, deploy from the `main` branch root).

## How it works

```
index.html            UI shell
css/style.css         layout and theme (light and dark)
js/parse.js           GPX / TCX (DOMParser), FIT (binary decoder), MP4 creation-time reader
js/ride.js            resamples to a 1 Hz timeline, fills short gaps, derives distance, speed,
                      grade, rolling power and summary stats (avg, NP, ascent)
js/overlay.js         canvas renderer for every widget, plus the stand-in demo scene
js/trim.js            trim bar: trim handles, splits, kept and removed sections
js/voice.js           voiceover clips: recording placement, overlap handling, playback, ducking, lane UI
js/audio.js           the shared Web Audio graph used by preview and export
js/export.js          MediaRecorder export of the kept ranges, with the mixed audio
js/main.js            state, file handling, sync timeline, settings, recording, preview loop
tools/make_sample.py  generates the synthetic sample ride (GPX, and FIT with --fit)
```

Some details worth knowing:

- **Ride timeline.** Every format is normalised to one sample per second. Gaps of 10 s or less are interpolated, and longer gaps count as stops. Values are interpolated between seconds, so numbers and markers move smoothly at video frame rates.
- **Derived metrics.** When a file has no speed or distance, they are integrated from GPS with haversine distance, ignoring jumps. Grade is computed from smoothed elevation over at least 30 m of travel, which keeps barometric noise from making it jump around.
- **FIT decoding.** The decoder is about 100 lines with no dependencies. It handles definition and data messages, compressed timestamp headers, both byte orders and developer fields, which it skips, and it reads `record` messages including enhanced speed and altitude.
- **Trimming.** The clip is a list of sections covering the whole video, each kept or removed, plus a trim-in and trim-out point. Export and preview both work from the resulting list of kept time ranges.
- **Voiceover.** Each take is recorded with `MediaRecorder` from the microphone and decoded to an `AudioBuffer`. A clip plays a window of its buffer at a position on the clip timeline. A new take replaces whatever it overlaps by trimming or splitting the clips underneath. Playback schedules `AudioBufferSourceNode`s from the playhead and reschedules them on seek.
- **Audio graph.** The video element's sound and the voice clips run through one Web Audio graph: video sound and voice each have a gain stage, feeding a mix that goes to the speakers and to a `MediaStreamDestination`. While a voice clip is active, the video sound is ramped down to 25% (ducking).
- **Export.** The preview canvas is recorded with `canvas.captureStream()` together with the audio graph's stream. For each kept range the video seeks there with the recorder paused, then plays while the recorder resumes and the voice clips are scheduled. The kept parts end up joined in one file.
- **Performance.** The elevation profile and route map are drawn once to offscreen canvases and composited each frame, so only the live values are redrawn.

## Limitations and ideas

- Export runs in real time. A WebCodecs encoder with an MP4 muxer could export faster than real time and is the obvious next step.
- Voice clips live in memory and are lost if you reload the page. Saving a project to IndexedDB would fix that.
- The microphone isn't available inside embedded previews (such as an iframe sandbox). Open the app in its own tab to record.
- HEVC (H.265) clips from iPhones play only where the browser can decode HEVC, which means Safari, and Chrome on recent Macs.
- Planned: lap and segment callouts, W/kg, a map with real map tiles, and saved layout presets.

## Support

If RideHUD is useful to you, you can [buy me a coffee](https://buymeacoffee.com/kavinsuresh).

## License

MIT. See [LICENSE](LICENSE). The sample ride is synthetic data generated by `tools/make_sample.py`.
