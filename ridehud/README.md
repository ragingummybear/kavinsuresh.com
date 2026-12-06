# RideHUD

Put your power, heart rate, cadence, speed, grade, elevation profile and route map on your cycling video, straight from the ride file your bike computer already records.

**[Try it live at kavinsuresh.com/ridehud](https://kavinsuresh.com/ridehud/)**

RideHUD runs entirely in the browser. Ride files and video are read locally and never uploaded anywhere, and there is no server, account or install.

![RideHUD editor with the sample ride loaded](docs/screenshot.png)

## What it does

- **Reads GPX, FIT and TCX** from Garmin, Wahoo, Hammerhead, Strava and most other sources. FIT is parsed natively, which matters because many GPX exports leave power out.
- **Syncs the ride to the video** automatically from the clip's recorded creation time (the MP4/MOV `mvhd` box). You can then fine-tune it by dragging the video's window along a ride timeline or nudging it by ±1 s and ±10 s.
- **Draws a broadcast-style overlay** with power (1 s, 3 s or 10 s average), FTP zone and a 30-second power history, heart rate, cadence, speed, grade, an elevation profile with progress, a route map and ride time. Each widget can be toggled on or off.
- **Styles**: panels or a clean text-only look, adjustable size, five accent colours, imperial or metric units.
- **Trims and cuts**: drag the ends of the trim bar to trim the start and finish, or split at the playhead and remove sections to cut out the middle. The trim bar shows the ride's power under the clip, so stops and efforts are easy to spot.
- **Exports** the trimmed clip with the overlay burned in and the original audio kept, as MP4 where the browser supports it and WebM otherwise. It can also save a single frame as a PNG.
- **Handles any aspect ratio**, so vertical phone clips get the same overlay as landscape.
- With no files loaded it shows a **synthetic sample ride** over stand-in footage and starts at the ride's hardest minute, so you can try it in a few seconds.

![A full-resolution overlay frame](docs/overlay-frame.jpg)

## Using it

1. Open the app and drop in a ride file (`.gpx`, `.fit` or `.tcx`) and a video.
2. Check the sync. If the camera clock was off, drag the highlighted window on the timeline. A sprint, a hard stop or a power spike makes an easy reference point.
3. Choose the widgets and style. Trim the clip with the trim bar: drag its ends, or split at the playhead (`S`) and remove a section to cut it out.
4. Click **Export video**. Export runs in real time, so keep the tab in front while it records.

Keyboard: `Space` plays and pauses, `S` splits at the playhead, `Delete` removes or restores the selected section. With the timeline focused, `←` and `→` move the sync by 1 s, or by 10 s with `Shift`.

## Run it locally

It is a static site with no build step:

```bash
git clone https://github.com/ragingummybear/ridehud.git
cd ridehud
python3 -m http.server 8000
# open http://localhost:8000
```

ES modules need to be served over HTTP, so opening `index.html` straight from disk won't work.

To show a **Support RideHUD** button, set `DONATE_URL` at the top of `js/main.js` to your donation page.

To host it, turn on **GitHub Pages** for the repo (Settings, then Pages, deploy from the `main` branch root). `REPO_URL` at the top of `js/main.js` sets the "View source" link in the header.

## How it works

```
index.html          UI shell
css/style.css       layout and theme (light and dark)
js/parse.js         GPX / TCX (DOMParser), FIT (binary decoder), MP4 creation-time reader
js/ride.js          resamples to a 1 Hz timeline, fills short gaps, derives distance, speed,
                    grade, rolling power and summary stats (avg, NP, ascent)
js/overlay.js       canvas renderer for every widget, plus the stand-in demo scene
js/export.js        MediaRecorder export (canvas stream + Web Audio for the clip's sound)
js/main.js          state, file handling, sync timeline, settings, preview loop
tools/make_sample.py  generates the synthetic sample ride (GPX, and FIT with --fit)
```

Some details worth knowing:

- **Ride timeline.** Every format is normalised to one sample per second. Gaps of 10 s or less are interpolated, and longer gaps count as stops. Values are interpolated between seconds, so numbers and markers move smoothly at video frame rates.
- **Derived metrics.** When a file has no speed or distance, they are integrated from GPS with haversine distance, ignoring jumps. Grade is computed from smoothed elevation over at least 30 m of travel, which keeps barometric noise from making it jump around.
- **FIT decoding.** The decoder is about 100 lines with no dependencies. It handles definition and data messages, compressed timestamp headers, both byte orders and developer fields, which it skips, and it reads `record` messages including enhanced speed and altitude.
- **Performance.** The elevation profile and route map are drawn once to offscreen canvases and composited each frame, so only the live values are redrawn.
- **Export.** The preview canvas is recorded with `canvas.captureStream()`. The video's audio is routed through Web Audio into the same `MediaStream`, then encoded with `MediaRecorder` at a bitrate scaled to the resolution.

## Limitations and ideas

- Export runs in real time. A WebCodecs encoder with an MP4 muxer could export faster than real time and is the obvious next step.
- HEVC (H.265) clips from iPhones play only where the browser can decode HEVC, which means Safari, and Chrome on recent Macs.
- Planned: lap and segment callouts, W/kg, a map with real map tiles, and saved layout presets.

## Support

If RideHUD is useful to you, you can [buy me a coffee](https://buymeacoffee.com/kavinsuresh).

## License

MIT. See [LICENSE](LICENSE). The sample ride is synthetic data generated by `tools/make_sample.py`.
