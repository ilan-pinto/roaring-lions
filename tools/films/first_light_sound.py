"""The sound of First Light: 24 seconds, no music (docs/cinematics/blender-films-plan.md, section 2).

    blender -b --factory-startup --python tools/films/first_light_sound.py

Runs in Blender only for its numpy. The digging, the fall and the radio are made here; the wind, the
engine and the far rifle fire are the game's own files. The same file comes out on every run.
"""
import os
import subprocess
import sys
import wave

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from first_light import SCRAPES  # noqa: E402  the picture's own times

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SR, SECONDS = 48000, 24
RNG = np.random.default_rng(20261223)
mix = np.zeros((SR * SECONDS, 2))


def band(x, lo, hi):
    """Keep lo..hi Hz, with soft shoulders so that nothing rings."""
    f = np.fft.rfftfreq(len(x), 1 / SR)
    up = 1 / (1 + (lo / np.maximum(f, 1e-6)) ** 4) if lo else 1.0
    return np.fft.irfft(np.fft.rfft(x) * up / (1 + (f / hi) ** 4), len(x))


def noise(s):
    return RNG.standard_normal(int(SR * s))


def level(x, rms):
    return x * rms / max(1e-9, np.sqrt(np.mean(x * x)))


def ramp(n, a, b):
    """0 to 1 over the first `a` seconds, back to 0 over the last `b`."""
    e = np.ones(n)
    i, j = int(a * SR), int(b * SR)
    if i:
        e[:i] = np.sin(np.linspace(0, np.pi / 2, i)) ** 2
    if j:
        e[-j:] *= np.cos(np.linspace(0, np.pi / 2, j)) ** 2
    return e


def put(x, start, gain=1.0, pan=0.0):
    a = int(start * SR)
    x = x[:max(0, len(mix) - a)] * gain
    mix[a:a + len(x), 0] += x * np.cos((pan + 1) * np.pi / 4) * 1.414
    mix[a:a + len(x), 1] += x * np.sin((pan + 1) * np.pi / 4) * 1.414


def asset(rel):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", os.path.join(REPO, "assets", "audio", rel), "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(float)


def scrape(s, muffle):
    """Iron pulled through packed earth, heard through a floor: slow strokes, each a run of small catches."""
    n = int(SR * s)
    t = np.arange(n) / SR
    out = np.zeros(n)
    at = 0.0
    while at < s - 0.15:
        dur = 0.34 + 0.16 * RNG.random()
        m = min(n - int(at * SR), int(dur * SR))
        u = np.arange(m) / m
        catch = np.interp(np.arange(m), np.linspace(0, m, int(dur * 58)), RNG.random(int(dur * 58)) ** 2)
        out[int(at * SR):int(at * SR) + m] += band(noise(dur + 0.01)[:m], 90, muffle) * catch * np.sin(np.pi * u) ** 0.7
        at += dur + 0.05 + 0.10 * RNG.random()
    out = level(out, 1.0) + level(band(noise(s)[:n], 28, 75), 0.5) * (0.6 + 0.4 * np.sin(6.283 * 2.1 * t))
    return level(out * ramp(n, 0.12, 0.2), 1.0)


def grit(s, count, lo=2500):
    out = np.zeros(int(SR * s))
    for _ in range(count):
        k = int(SR * (0.004 + 0.012 * RNG.random()))
        a = int((len(out) - k) * RNG.random() ** 1.4)
        out[a:a + k] += band(noise(0.02)[:k], lo, 9000) * np.exp(-np.linspace(0, 6, k)) * RNG.random()
    return level(out, 1.0)


# 1. The room, 0 to 6
put(level(band(noise(6), 40, 160), 0.007) * ramp(SR * 6, 0.8, 0.2), 0)
put(np.sin(6.283 * 100 * np.arange(SR * 6) / SR) * ramp(SR * 6, 0.8, 0.2), 0, 0.0022)
for (a, b, g), muffle in zip(SCRAPES, (420, 800)):
    put(scrape(b - a, muffle), a, 0.085 * g, -0.25 + 0.3 * g)
put(grit(1.6, 26), 4.3, 0.006)

# 2. The road, 6 to 10; the wind goes on under shot 3 until the ground gives way
wind = level(asset("ambience/amb_open.m4a")[:SR * 6], 0.030)
put(wind * ramp(len(wind), 0.5, 0.4), 5.8)
put(scrape(2.4, 300), 7.3, 0.020, -0.3)

# 3. The ground opens: it groans from 10.5, goes at 11.5, and then there is nothing
put(level(band(noise(1.4), 24, 90), 0.06) * ramp(int(SR * 1.4), 1.2, 0.05), 10.3)
put(grit(1.0, 60, 1200), 10.7, 0.012)
n = int(SR * 2.4)
t = np.arange(n) / SR
thud = np.sin(6.283 * (34 * t + 26 * (1 - np.exp(-9 * t)) / 9)) * np.exp(-3.4 * t)
fall = level(band(noise(2.4), 45, 900), 0.30) * np.exp(-2.6 * t) + level(band(noise(2.4), 25, 110), 0.28) * np.exp(-1.7 * t)
put((0.62 * thud + fall) * ramp(n, 0.03, 0.9), 11.52)
put(grit(1.7, 260, 900) * np.exp(-1.9 * np.arange(int(SR * 1.7)) / SR), 11.75, 0.045)

# 4. The wall: far firing dies away, then the radio, and nobody answers it
far = level(asset("ambience/amb_open.m4a")[SR * 8:SR * 13], 0.018)
put(far * ramp(len(far), 0.6, 0.6), 13.8)
shots = [asset(f"small_arms/{f}") for f in sorted(os.listdir(os.path.join(REPO, "assets", "audio", "small_arms"))) if f.endswith(".m4a")]
if not shots:
    raise SystemExit("no rifle files in assets/audio/small_arms")
for i, (at, g) in enumerate(((13.95, 1.0), (14.12, .8), (14.28, .9), (14.62, .6), (14.75, .55), (15.15, .30), (15.7, .16))):
    s = band(shots[i % len(shots)], 60, 520)  # a kilometre of air takes the crack off
    tail = np.convolve(np.pad(s, (0, SR // 2)), np.exp(-np.linspace(0, 7, 4800)) * RNG.standard_normal(4800), "same")
    put(level(s, 1.0), at, 0.030 * g, 0.5)
    put(level(tail, 1.0), at + 0.12, 0.012 * g, 0.2)
for at, s in ((15.25, 1.0), (16.55, 0.75)):
    hiss = band(noise(s), 500, 3000)
    hiss = level(np.tanh(level(hiss, 0.9)), 0.034) * ramp(len(hiss), 0.004, 0.012)
    k = int(0.012 * SR)
    hiss[:k] += level(band(noise(0.02)[:k], 2500, 9000), 0.10) * np.exp(-np.linspace(0, 6, k))
    hiss[-k:] += level(band(noise(0.02)[:k], 2000, 8000), 0.08) * np.exp(-np.linspace(0, 6, k))
    put(hiss, at, 1.0, -0.15)

# 5. The yard: a starter turns twice, the engine catches, and it idles under the title
yard = level(asset("ambience/amb_open.m4a")[SR * 16:SR * 22 + SR // 4], 0.022)
put(yard * ramp(len(yard), 0.4, 0.7), 17.75)
idle = asset("engines/wheeled_idle_a.m4a")
idle = np.tile(idle, 2)[:int(SR * 5.0)]
for at, s in ((18.35, 0.28), (18.74, 0.36)):
    q = np.arange(int(SR * s)) / SR
    put(level(np.sign(np.sin(6.283 * 23 * q)) * band(noise(s)[:len(q)], 180, 1500), 0.05) * ramp(len(q), 0.02, 0.05), at, 1, 0.1)
put(level(idle, 0.075) * ramp(len(idle), 0.25, 0.8), 19.0, 1, 0.1)

peak = np.abs(mix).max()
mix = np.tanh(mix * 1.15) if peak > 0.9 else mix
mix *= 0.80 / np.abs(mix).max()
out = os.path.join(REPO, "art", "film-renders", "first_light", "first_light.wav")
os.makedirs(os.path.dirname(out), exist_ok=True)
with wave.open(out, "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes((np.clip(mix, -1, 1) * 32767).astype("<i2").tobytes())
print("SOUND", out)
for s in range(0, SECONDS, 1):
    print(f"SOUND {s:2d}s rms {20 * np.log10(np.sqrt(np.mean(mix[s * SR:(s + 1) * SR] ** 2)) + 1e-9):6.1f} dB peak {20 * np.log10(np.abs(mix[s * SR:(s + 1) * SR]).max() + 1e-9):6.1f}")
