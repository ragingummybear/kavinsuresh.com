"""Generates sample/sample-ride.gpx: a synthetic 45-minute ride with a climb,
power, heart rate and cadence. Run with: python3 tools/make_sample.py
Pass --fit to also write sample/sample-ride.fit (needs `pip install fit-tool`)."""
import math, random, sys, datetime as dt, pathlib

random.seed(7)
OUT = pathlib.Path(__file__).resolve().parent.parent / "sample"
OUT.mkdir(exist_ok=True)
START = dt.datetime(2026, 11, 14, 16, 2, 0, tzinfo=dt.timezone.utc)
DUR = 45 * 60

# route: a closed loop with some wiggle, centred on an arbitrary point
LAT0, LON0 = 47.6205, -122.3493
def route(f):  # f in [0,1) -> lat, lon
    a = 2 * math.pi * f
    r = 0.045 + 0.008 * math.sin(3 * a) + 0.004 * math.sin(7 * a + 1)
    return LAT0 + r * math.sin(a) * 0.9, LON0 + r * math.cos(a) * 1.4

def elevation(f):
    climb = 120 * math.exp(-((f - 0.38) / 0.09) ** 2)
    return 40 + climb + 12 * math.sin(2 * math.pi * f * 4) + 6 * math.sin(2 * math.pi * f * 11)

pts, f, hr, power_s = [], 0.0, 105.0, 180.0
loop_len = 0.0
prev = route(0)
for i in range(1, 2001):
    cur = route(i / 2000)
    loop_len += math.dist((prev[0], prev[1] * math.cos(math.radians(LAT0))), (cur[0], cur[1] * math.cos(math.radians(LAT0)))) * 111_000
    prev = cur

for t in range(DUR + 1):
    grade = (elevation(f + 0.001) - elevation(f)) / (0.001 * loop_len)
    target = 200 + 1600 * max(grade, -0.03) + (330 if 900 < t < 960 else 0) + (420 if 2400 < t < 2425 else 0)
    if 1500 < t < 1530: target = 0  # coasting
    power_s += (target - power_s) * 0.18 + random.gauss(0, 14)
    power = max(0, round(power_s))
    speed = max(3.0, 11.5 - 55 * grade + (power - 210) / 90)
    f = (f + speed / loop_len) % 1
    hr += (min(188, 92 + power * 0.32) - hr) * 0.03
    cad = 0 if power == 0 else round(max(60, min(105, 88 - grade * 120 + random.gauss(0, 2))))
    lat, lon = route(f)
    pts.append(dict(t=START + dt.timedelta(seconds=t), lat=lat, lon=lon, ele=elevation(f), hr=round(hr), cad=cad, power=power))

with open(OUT / "sample-ride.gpx", "w") as fh:
    fh.write('<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="RideHUD sample generator" '
             'xmlns="http://www.topografix.com/GPX/1/1" '
             'xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">\n'
             '<metadata><name>Sample ride (synthetic)</name></metadata>\n<trk><name>Sample ride (synthetic)</name><trkseg>\n')
    for p in pts:
        fh.write(f'<trkpt lat="{p["lat"]:.6f}" lon="{p["lon"]:.6f}"><ele>{p["ele"]:.1f}</ele>'
                 f'<time>{p["t"].strftime("%Y-%m-%dT%H:%M:%SZ")}</time><extensions><power>{p["power"]}</power>'
                 f'<gpxtpx:TrackPointExtension><gpxtpx:hr>{p["hr"]}</gpxtpx:hr><gpxtpx:cad>{p["cad"]}</gpxtpx:cad>'
                 f'</gpxtpx:TrackPointExtension></extensions></trkpt>\n')
    fh.write('</trkseg></trk>\n</gpx>\n')
print("wrote", OUT / "sample-ride.gpx", len(pts), "points")

if "--fit" in sys.argv:
    from fit_tool.fit_file_builder import FitFileBuilder
    from fit_tool.profile.messages.file_id_message import FileIdMessage
    from fit_tool.profile.messages.record_message import RecordMessage
    from fit_tool.profile.profile_type import FileType, Manufacturer
    b = FitFileBuilder(auto_define=True, min_string_size=50)
    fid = FileIdMessage(); fid.type = FileType.ACTIVITY; fid.manufacturer = Manufacturer.DEVELOPMENT.value
    fid.product = 0; fid.time_created = round(START.timestamp() * 1000); fid.serial_number = 1
    b.add(fid)
    for p in pts:
        r = RecordMessage()
        r.timestamp = round(p["t"].timestamp() * 1000)
        r.position_lat, r.position_long = p["lat"], p["lon"]
        r.altitude = p["ele"]; r.heart_rate = p["hr"]; r.cadence = p["cad"]; r.power = p["power"]
        b.add(r)
    b.build().to_file(str(OUT / "sample-ride.fit"))
    print("wrote", OUT / "sample-ride.fit")
