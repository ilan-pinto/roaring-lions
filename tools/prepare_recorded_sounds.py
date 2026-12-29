#!/usr/bin/env python3
"""Cut battle sounds out of the approved Freesound recordings (GH-1904).

    python3 tools/prepare_recorded_sounds.py SRC_DIR [OUT_DIR] [--only=<set>,...]

SRC_DIR holds the recordings as <freesound id>.mp3 (the public previews, which
are not committed). Each take in TAKES is cut at its own onset, mono 44.1 kHz,
faded out, and levelled so its loudest 0.4 s matches the synthesised set it
replaces (TARGET): a new sound changes the character, never the mix. Peaks stay
at or under -1 dBTP after encoding.

Writes OUT_DIR/<set>/<set>_NN.{ogg,m4a} (default dist/recorded-sounds, which git
ignores), OUT_DIR/takes.json, and OUT_DIR/compare.html: the shipped sound
against the takes, for the lead to judge by ear. It never writes assets/audio/
or data/audio.json.

The lead's picks of 24 Dec 2026 ship: hmg 1 2 3, autocannon 1 3 4, tank_gun 2 4,
destroyed 1 2 3 and near_miss 1 2 4, renumbered from 01. The others were not
picked. The lead's picks of 29 Dec 2026: atgm_launch 2 3 4, mortar_thump 1 2,
impact_pen 1 2 3 and aps_intercept 1 2 3 4. No impact_bounce take was picked.
"""
import array
import io
import json
import math
import os
import re
import subprocess
import sys
import wave

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sound_review as sr  # noqa: E402

RATE = 44100
PEAK_CEILING = -1.0
PREROLL_S = 0.004
LIMITER_MAX = 3.0  # dB

SOURCES = {
    "239138": ("50 Cal MG", "qubodup", "CC0-1.0"),
    "162262": ("Firing 25mm from LAVS during training", "qubodup", "CC0-1.0"),
    "162259": ("Mk 46 30mm gun - automatic fire", "qubodup", "CC0-1.0"),
    "189344": ("Tanks Shooting.flac", "qubodup", "CC0-1.0"),
    "182429": ("Explosion", "qubodup", "CC0-1.0"),
    "67472": ("M67 Fragmentation Grenade Explosion 3", "qubodup", "CC0-1.0"),
    "162261": ("Explosion of mine-clearing line charge (MCLC)", "qubodup", "CC0-1.0"),
    "550342": ("Foley_Stones_Falls_Debris_Stereo_DR05.wav", "Nox_Sound", "CC0-1.0"),
    "184274": ("Launching Anti-Tank Missiles", "qubodup", "CC0-1.0"),
    "67541": ("TOW missile launch", "qubodup", "CC0-1.0"),
    "529239": ("Mortar", "Mozfoo", "CC0-1.0"),
    "187542": ("M-327 Mortar Shots", "qubodup", "CC0-1.0"),
    "784155": ("Metal Plate Hit 4", "loganzsound", "CC0-1.0"),
    "784156": ("Metal Plate Hit 5", "loganzsound", "CC0-1.0"),
    "784157": ("Metal Plate Hit 6", "loganzsound", "CC0-1.0"),
    "336004": ("Sharp Explosion 3", "Rudmer_Rotteveel", "CC0-1.0"),
    "336005": ("Sharp Explosion 2", "Rudmer_Rotteveel", "CC0-1.0"),
    "336006": ("Sharp Explosion 1", "Rudmer_Rotteveel", "CC0-1.0"),
    "336010": ("Sharp Explosion 5", "Rudmer_Rotteveel", "CC0-1.0"),
    "336011": ("Sharp Explosion 4", "Rudmer_Rotteveel", "CC0-1.0"),
}


def layer(sid, at, length, fade, speed=1.0, db=0.0, soft=0.0):
    """One recording in a mix. Every layer is first levelled alike, then moved by `db`. `soft` turns the first 15 ms down:
    a hammer on plate is a tick some 20 dB over its own ring, and the ring is the part that says metal."""
    return {"sid": sid, "at": at, "length": length, "fade": fade, "speed": speed, "db": db, "soft": soft}


# set -> (source id, onset s, length s, fade out s, what it is[, speed]). Onsets were read off the 5 ms level envelope.
# A take built from layers is (what it is, [layer(...), ...]) instead.
# A gun's take is the LAST shot of a burst, so its tail is the recording's own and not the next shot.
TAKES = {
    "hmg": [
        ("239138", 0.45, 0.60, 0.25, "the last shot of a .50 cal burst"),
        ("239138", 1.73, 0.75, 0.30, "the last shot of a second burst"),
        ("239138", 3.23, 0.46, 0.20, "the last shot of a third burst"),
    ],
    "autocannon": [
        ("162262", 0.53, 0.80, 0.30, "a 25 mm gun"),
        ("162262", 2.545, 0.34, 0.14, "a 25 mm gun"),
        ("162262", 6.08, 0.43, 0.18, "a 25 mm gun"),
        ("162259", 10.07, 0.75, 0.40, "a 30 mm gun, with more background noise"),
    ],
    "tank_gun": [
        ("189344", 0.15, 1.90, 0.90, "a tank on a training range"),
        ("189344", 14.66, 1.40, 0.60, "a tank on a training range"),
        ("189344", 21.30, 1.90, 0.90, "a tank on a training range"),
        ("189344", 28.56, 1.90, 0.90, "a tank on a training range"),
    ],
    "destroyed": [
        ("182429", 0.03, 2.00, 0.80, "an explosion from a US government video"),
        ("67472", 0.01, 2.10, 0.90, "a hand grenade"),
        ("162261", 0.02, 1.30, 0.35, "army engineers blowing up roadside bombs"),
    ],
    # The lone stones in this recording are 5 ms clicks: levelled to the set they lose 7 to 14 dB of peak to the limiter,
    # which LIMITER_MAX refuses. These are its clusters, and they end before the recorder's hiss shows.
    "near_miss": [
        ("550342", 10.250, 0.20, 0.14, "a few stones, close together"),
        ("550342", 25.175, 0.40, 0.34, "a rush of stones and debris"),
        ("550342", 25.350, 0.40, 0.34, "the same rush, a moment later"),
        ("550342", 10.250, 0.20, 0.14, "take 1 slowed down, so it is deeper", 0.55),
        ("550342", 25.350, 0.28, 0.24, "take 3 slowed down, so it is deeper", 0.55),
    ],
    "atgm_launch": [
        ("184274", 0.010, 1.90, 1.20, "an anti-tank missile on a training range"),
        ("184274", 10.005, 1.90, 1.00, "a second missile: the launch, then its motor"),
        ("184274", 20.015, 1.20, 0.60, "a third shot, a bang with no rocket roar"),
        ("the bang of take 3 with the roar of a real TOW missile under it", [
            layer("184274", 20.015, 1.20, 0.60), layer("67541", 0.20, 1.70, 1.10, db=-7)]),
    ],
    # 187542 has a second noise 0.4 s after each shot, so its takes end before it.
    "mortar_thump": [
        ("529239", 0.004, 1.50, 1.00, "a training mortar, with an echo its maker added"),
        ("529239", 0.004, 0.65, 0.50, "the same shot, cut short so there is less echo"),
        ("187542", 0.006, 0.40, 0.25, "a 120 mm mortar"),
        ("187542", 2.006, 0.38, 0.25, "the same mortar, a second shot"),
    ],
    "impact_pen": [
        ("a sharp blast with a steel plate hit inside it", [
            layer("336006", 0.004, 0.55, 0.40, soft=4), layer("784157", 0.004, 0.36, 0.20, 0.6, -3, 10)]),
        ("another blast and another hit on the plate", [
            layer("336005", 0.004, 0.55, 0.40, soft=4), layer("784155", 0.004, 0.36, 0.20, 0.5, -3, 10)]),
        ("a deeper blast, with more steel", [
            layer("336006", 0.004, 0.50, 0.35, 0.7, soft=5), layer("784156", 0.004, 0.36, 0.20, 0.45, 0, 11)]),
    ],
    "impact_bounce": [
        ("a hammer on thick steel plate, slowed down", [layer("784155", 0.004, 0.40, 0.20, 0.6, soft=10)]),
        ("a second hit, slowed down", [layer("784156", 0.004, 0.40, 0.20, 0.6, soft=10)]),
        ("a third hit, slowed down", [layer("784157", 0.004, 0.36, 0.18, 0.6, soft=8)]),
        ("the third hit slowed down more, so it is heavier", [layer("784157", 0.004, 0.36, 0.18, 0.42, soft=8)]),
    ],
    "aps_intercept": [
        ("one sharp blast", [layer("336011", 0.004, 0.50, 0.35, soft=4)]),
        ("a blast with a quick echo", [layer("336004", 0.004, 0.60, 0.40, soft=4)]),
        ("three cracks in half a second", [layer("336010", 0.004, 0.90, 0.45, soft=4)]),
        ("take 1 with a hit on steel plate", [
            layer("336011", 0.004, 0.50, 0.35, soft=4), layer("784157", 0.004, 0.36, 0.20, 0.8, -4, 10)]),
    ],
}
# The mean loudest 0.4 s (LUFS) of the synthesised clips each set shipped until 24 Dec 2026. Literals: those clips are gone.
TARGET = {"hmg": -22.1, "autocannon": -21.4, "tank_gun": -15.8, "destroyed": -12.6, "near_miss": -24.7,
          "atgm_launch": -20.4, "mortar_thump": -14.3, "impact_pen": -18.3, "impact_bounce": -20.6, "aps_intercept": -19.3}
# (set, take) -> dB off the target. These two blasts boom longer than the clips they replace, so at the same peak loudness
# they covered a death call: 5.8 and 4.7 LU clear in `pnpm audio:mix`'s two loss scenes, where 6 is the bar and the old clips
# gave 6.6 or more. That run draws ONE take per scene, so each was measured alone.
TRIM = {("destroyed", 1): -0.8, ("destroyed", 3): -2.0,
        ("aps_intercept", 1): -3.0}  # one lone crack is nearly all peak: at 2 dB down the limiter still took 3.7 dB of it
# oggenc, not ffmpeg: Homebrew's ffmpeg 8 has no libvorbis, and its own `vorbis` encoder is experimental.
ENCODE = {
    "ogg": lambda dst: ["oggenc", "-Q", "-q", "4", "-o", dst, "-"],
    "m4a": lambda dst: ["ffmpeg", "-v", "error", "-y", "-i", "-", "-c:a", "aac", "-b:a", "128k", dst],
}


def decode(path):
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"], capture_output=True)
    if r.returncode or not r.stdout:
        sys.exit(f"cannot decode {path}: {r.stderr.decode()[:200]}")
    x = array.array("f")
    x.frombytes(r.stdout)
    return x


def wav(x):
    b = io.BytesIO()
    with wave.open(b, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(array.array("h", (int(max(-1.0, min(1.0, v)) * 32767) for v in x)).tobytes())
    return b.getvalue()


def loud(x):
    """(loudest 0.4 s in LUFS, true peak in dBTP) of samples."""
    r = subprocess.run(["ffmpeg", "-nostats", "-hide_banner", "-loglevel", "verbose", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", "-",
                        "-af", "apad=pad_dur=1,ebur128=peak=true:framelog=verbose", "-f", "null", "-"], input=x.tobytes(), capture_output=True).stderr.decode()
    return max(float(m) for m in re.findall(r"M:\s*(-?[\d.]+)", r)), float(re.findall(r"Peak:\s*(-?[\d.]+) dBFS", r)[-1])


def cut(x, at, length, fade):
    a = max(0, int((at - 0.012) * RATE))
    near = x[a:a + int(0.045 * RATE)]
    top = max(abs(v) for v in near)
    start = max(0, a + next(i for i, v in enumerate(near) if abs(v) >= 0.5 * top) - int(PREROLL_S * RATE))
    y = array.array("f", x[start:start + int(length * RATE)])
    n_in, n_out = int(PREROLL_S * RATE), int(fade * RATE)
    for i in range(min(n_in, len(y))):
        y[i] *= i / n_in
    for i in range(min(n_out, len(y))):
        k = i / n_out
        y[-1 - i] *= k * k
    return y


def slowed(x, speed):
    r = subprocess.run(["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", "-", "-af",
                        f"asetrate={round(RATE * speed)},aresample={RATE}", "-f", "f32le", "-"], input=x.tobytes(), capture_output=True)
    y = array.array("f")
    y.frombytes(r.stdout)
    return y


def softened(x, db):
    """The first 15 ms down by `db`, back to full over the next 15."""
    n = int(0.015 * RATE)
    low = 10 ** (-db / 20)
    return array.array("f", (v * (low if i < n else min(1.0, low + (1 - low) * (i - n) / n)) for i, v in enumerate(x)))


def mixed(raw, layers):
    out = array.array("f")
    for l in layers:
        y = cut(raw[l["sid"]], l["at"], l["length"], l["fade"])
        y = slowed(y, l["speed"]) if l["speed"] != 1 else y
        y = softened(y, l["soft"]) if l["soft"] else y
        k = 10 ** ((-24 - loud(y)[0] + l["db"]) / 20)
        out.extend([0.0] * (len(y) - len(out)))
        for i, v in enumerate(y):
            out[i] += v * k
    return out


def sources_of(take):
    return [l["sid"] for l in take[1]] if isinstance(take[1], list) else [take[0]]


def check_one_shot(x, name, rapid):
    """A gun's take is ONE shot that starts at once: loud within 15 ms and, for a rapid gun, no second shot hidden
    in its tail. A tank's rumble swings by as much as a second shot would, so the tank takes are held by their
    lengths instead: the next onset after each is further off than the take is long (1.45, 2.10, 2.78, 3.67 s)."""
    h = RATE // 200
    e = [10 * math.log10(sum(v * v for v in x[k * h:(k + 1) * h]) / h + 1e-10) for k in range(len(x) // h)]
    top = max(e[:12])
    if max(e[:3]) < top - 3:
        sys.exit(f"{name}: starts late, {max(e[:3]):.0f} dB in the first 15 ms against {top:.0f} dB")
    if not rapid:
        return
    mean = lambda v: 10 * math.log10(sum(10 ** (u / 10) for u in v) / len(v))  # noqa: E731
    for k in range(16, len(e) - 3):
        # 15 ms, not 5: a tank's rumble crackles for a block at a time, and a shot lasts longer.
        now = mean(e[k:k + 3])
        if now > top - 8 and now > mean(e[k - 6:k]) + 5:
            sys.exit(f"{name}: a second shot {k * 5} ms in, {now:.0f} dB against {top:.0f} dB")


def limited(x, gain_db, ceiling_db):
    r = subprocess.run(["ffmpeg", "-v", "error", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", "-", "-af",
                        f"volume={gain_db}dB,alimiter=limit={10 ** (ceiling_db / 20):.5f}:attack=1:release=40:level=disabled",
                        "-f", "f32le", "-"], input=x.tobytes(), capture_output=True)
    y = array.array("f")
    y.frombytes(r.stdout)
    return y


def fit(x, target, ceiling=PEAK_CEILING - 1.2):
    """Level to `target`, keeping the limiter's own loss under control. Returns samples, loudness, dB the limiter took."""
    gain = target - loud(x)[0]
    want = gain
    for _ in range(4):
        y = limited(x, gain, ceiling)
        off = target - loud(y)[0]
        if abs(off) < 0.2:
            break
        gain += off
    return y, loud(y)[0], gain - want


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    flags = [a for a in sys.argv[1:] if a.startswith("--")]
    only = [n for a in flags if a.startswith("--only=") for n in a[7:].split(",")] or list(TAKES)
    if len(args) not in (1, 2) or any(not a.startswith("--only=") for a in flags) or any(n not in TAKES for n in only):
        sys.exit(__doc__)
    src = args[0]
    out = os.path.abspath(args[1] if len(args) == 2 else os.path.join(sr.ROOT, "dist", "recorded-sounds"))
    if out.startswith(sr.AUDIO):
        sys.exit("this tool only writes candidates, never assets/audio/")
    with open(os.path.join(sr.ROOT, "data", "audio.json")) as f:
        man = json.load(f)
    raw = {i: decode(os.path.join(src, f"{i}.mp3")) for i in {i for n in only for t in TAKES[n] for i in sources_of(t)}}
    rows, report = [], []
    for name in only:
        takes = TAKES[name]
        s = man["sets"][name]
        olds = [os.path.join(sr.AUDIO, v["file"]) for v in s["variants"]]
        os.makedirs(os.path.join(out, name), exist_ok=True)
        label, gap = sr.SETS[name][1], sr.SETS[name][4]
        base = {"group": label, "gain": s["gain"] * man["master_gain"], "loop": False, "gap": gap, "jitter": s.get("pitch_jitter", 0), "tag": ""}
        rows.append({**base, "id": f"{name} today", "name": "Today's sound", "detail": "What the game plays now.", "files": olds, "ask": False})
        news = []
        for n, take in enumerate(takes, 1):
            target = TARGET[name] + TRIM.get((name, n), 0)
            if isinstance(take[1], list):
                what, layers = take
                at, speed, piece = [l["at"] for l in layers], [], mixed(raw, layers)
            else:
                sid, at, length, fade, what, *speed = take
                piece = cut(raw[sid], at, length, fade)
            if name != "destroyed":  # a blast is several bangs by nature
                check_one_shot(piece, f"{name} take {n}", rapid=name in ("hmg", "autocannon"))
            piece = slowed(piece, *speed) if speed else piece
            stem = os.path.join(out, name, f"{name}_{n:02d}")
            for headroom in (1.2, 2.2):  # an encoder can overshoot: once more with 1 dB extra before refusing
                y, heard, limiter = fit(piece, target, PEAK_CEILING - headroom)
                if limiter > LIMITER_MAX:
                    sys.exit(f"{name} take {n}: too spiky for {target:.1f} LUFS, the limiter would take {limiter:.1f} dB")
                peaks = {}
                for ext, command in ENCODE.items():
                    r = subprocess.run(command(f"{stem}.{ext}"), input=wav(y), capture_output=True)
                    if r.returncode:
                        sys.exit(r.stderr.decode())
                    peaks[ext] = loud(decode(f"{stem}.{ext}"))[1]
                if max(peaks.values()) <= PEAK_CEILING:
                    break
            if max(peaks.values()) > PEAK_CEILING:
                sys.exit(f"{stem}: peak {peaks} is over {PEAK_CEILING} dBTP")
            used = [(i, *SOURCES[i]) for i in sources_of(take)]
            report.append({"file": f"{name}/{name}_{n:02d}.ogg", "source": " and ".join(f"https://freesound.org/people/{by}/sounds/{i}/" for i, _, by, _ in used),
                           "title": " and ".join(t for _, t, _, _ in used), "credit": " and ".join(dict.fromkeys(by for _, _, by, _ in used)),
                           "license": " and ".join(dict.fromkeys(lic for *_, lic in used)), "from_s": at, "length_s": round(len(y) / RATE, 2), "loudness": round(heard, 1), "target": round(target, 1),
                           "limiter_db": round(limiter, 1), "peak": peaks, "kb": round(os.path.getsize(f"{stem}.ogg") / 1024)})
            news.append(f"{stem}.ogg")
            rows.append({**base, "id": f"{name} new {n}", "name": f"New take {n}", "detail": f"{what[0].upper()}{what[1:]}. {len(y) / RATE:.1f} s."
                         + (f" Set {-TRIM[(name, n)]:g} dB quieter." if (name, n) in TRIM else ""),
                         "files": [f"{stem}.ogg"], "gap": None, "ask": True})
        rows.insert(len(rows) - len(takes), {**base, "id": f"{name} new", "name": "All new takes together", "detail": "Press this to hear them mixed, as the game would.",
                                             "files": news, "only_row": True, "ask": False})
    with open(os.path.join(out, "takes.json"), "w") as f:
        json.dump(report, f, indent=1)
    sr.write_html(os.path.join(out, "compare.html"), "Old against new",
                  "<p>Today&rsquo;s version first, then the new takes, all cut from real recordings. Mark each new take <b>Use</b> or <b>Drop</b>, press Copy, and paste the text into the chat.</p>"
                  '<p class="dim">Nothing plays until you click. New takes are set to the same loudness as today&rsquo;s sound, so only the character changes. The few set quieter say so.</p>',
                  [r["group"] for r in rows if r["id"].endswith("today")], rows, ["use", "drop"], "lions-sound-compare-" + "-".join(only), embed=True)
    for r in report:
        print(f"{r['file']:28} {r['length_s']:.2f} s  {r['loudness']} LUFS (target {r['target']}), limiter {r['limiter_db']} dB, peak ogg {r['peak']['ogg']} m4a {r['peak']['m4a']}, {r['kb']} KB")


if __name__ == "__main__":
    main()
