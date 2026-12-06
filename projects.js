// Your portfolio projects. Newest at the top.
//
// To add a project, copy a block, paste it at the top of the list and edit it.
// "image" is a path in this repo (or leave it out). "links" can hold as many links as you like.
// In "body", blank lines start a new paragraph, and [link text](https://...) makes a link.

window.PROJECTS = [
  {
    title: "RideHUD",
    date: "2026-12-06",
    summary: "A browser app that overlays power, heart rate and route data from a ride file onto cycling video.",
    tags: ["Web app", "JavaScript", "Canvas", "Cycling"],
    image: "ridehud/docs/overlay-frame.jpg",
    imageAlt: "A video frame with RideHUD's overlay: power in watts with its training zone, heart rate, cadence, speed, grade, an elevation profile and a route map",
    links: [
      { label: "Try it live", href: "ridehud/" },
      { label: "Source code", href: "https://github.com/ragingummybear/ridehud" },
    ],
    body: `I wanted my ride footage to look like a race broadcast, with power, heart rate and the climb on screen. The tools I found were desktop apps, paid, or wanted my files uploaded, so I built one that runs entirely in the browser.

Drop in a GPX, FIT or TCX file from a bike computer and a video. RideHUD lines them up using the timestamp stored in the video file, and you can fine-tune the sync by dragging the clip along a ride timeline. You trim and cut the clip, record voiceover in short takes that sit on their own track, pick the widgets and style, then export with the overlay burned in and the audio mixed.

Under the hood: a dependency-free FIT decoder, a 1 Hz ride model that derives speed, grade and rolling power, a canvas renderer for the overlay, and MediaRecorder for export. With no files loaded it plays a synthetic sample ride that starts at the hardest minute, so anyone can see what it does in a few seconds.`,
  },
];
