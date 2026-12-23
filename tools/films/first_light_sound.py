"""The sound of First Light (docs/cinematics/blender-films-plan.md, section 2).

    blender -b --factory-startup --python tools/films/first_light_sound.py

Runs in Blender only for its numpy. The bed is the game's own theme, in the two cuts the lead picked by ear
(`tools/recut_music.py`); the picture is cut on its bars. Every effect is one of the game's real recordings or
cleared effects (rifles, shell and bomb bursts, the whistle), some slowed, sped up or dulled. Nothing here is
synthesised, and the procedural wind beds are not used: the lead switched those off on 9 Oct 2026.
"""
import os
import subprocess
import sys
import wave

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from first_light import BAR, BARS, DIGS, PITS, SHELL, SHOTS  # noqa: E402  the picture's own times

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SR, SECONDS = 48000, BARS[-1] * BAR
mix = np.zeros((int(SR * SECONDS), 2))


def h(i, k):
    x = np.sin(i * 127.1 + k * 311.7) * 43758.5453
    return x - np.floor(x)


def asset(rel, channels=1):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", os.path.join(REPO, "assets", "audio", rel + ".m4a"), "-ac", str(channels), "-ar", str(SR), "-f", "f32le", "-"],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).astype(float).reshape(-1, channels)


def band(x, lo, hi):
    f = np.fft.rfftfreq(len(x), 1 / SR)
    up = 1 / (1 + (lo / np.maximum(f, 1e-6)) ** 4) if lo else 1.0
    return np.fft.irfft(np.fft.rfft(x) * up / (1 + (f / hi) ** 4), len(x))


def rate(x, r):
    """Play it faster (r > 1: smaller, sharper) or slower (r < 1: bigger, lower)."""
    return np.interp(np.arange(0, len(x) - 1, r), np.arange(len(x)), x)


def ease(x, a, b):
    x = x.copy()
    i, j = int(a * SR), int(b * SR)
    shape = (lambda q: q[:, None]) if x.ndim == 2 else (lambda q: q)
    if i:
        x[:i] *= shape(np.sin(np.linspace(0, np.pi / 2, i)) ** 2)
    if j:
        x[-j:] *= shape(np.cos(np.linspace(0, np.pi / 2, j)) ** 2)
    return x


def put(x, start, gain=1.0, pan=0.0, peak=True):
    a = int(start * SR)
    if a >= len(mix):
        return
    x = x[:len(mix) - a]
    if x.ndim == 1:
        if peak:
            x = x / max(1e-9, np.abs(x).max())
        x = np.stack([x * np.cos((pan + 1) * np.pi / 4), x * np.sin((pan + 1) * np.pi / 4)], 1)
    mix[a:a + len(x)] += x * gain


def far(x, metres):
    """Air and walls take the top off a sound, and the distance spreads it."""
    d = band(x, 40, max(260, 9000 / (1 + metres / 40)))
    out = np.concatenate([d, np.zeros(SR)])
    for k, (late, g) in enumerate(((0.043, .40), (0.091, .32), (0.17, .24), (0.29, .16), (0.46, .10))):
        i = int(late * SR)
        out[i:i + len(d)] += band(d, 60, 1400 / (1 + k * 0.5)) * g
    return out


rifles = [asset(f"small_arms/small_arms_0{i}")[:, 0] for i in (1, 2, 3)]
shells = [asset(f"barrage_impact/barrage_impact_0{i}")[:, 0] for i in (1, 2, 3)]
bombs = [asset(f"strike_impact/strike_impact_0{i}")[:, 0] for i in (1, 2, 3)]
whistle = asset("incoming_whistle/incoming_whistle_02")[:, 0]
calm, battle = asset("music/holding_the_perimeter_calm", 2), asset("music/holding_the_perimeter_battle", 2)
t0 = {s: SHOTS[s][0] for s in SHOTS}
beat = BAR / 4

# The music: calm for seven bars, the battle cut for six, a held breath at the wall, and calm again for the yard.
put(ease(calm[:int(7 * BAR * SR)], 1.2, 0.03), 0, 0.52)
put(ease(battle[:int(6 * BAR * SR)], 0.02, 0.10), t0[4], 0.46)
put(ease(calm[int(4 * BAR * SR):int(7 * BAR * SR)], 0.9, 0.5), t0[7], 0.24)
put(ease(calm[:int(4 * BAR * SR)], 0.3, 1.6), t0[8], 0.58)


def dig(start, gain, muffle, i, pan=0.0):
    """A pick going into packed earth: a shell burst's own body, sped up until it is a hand's blow."""
    hit = ease(rate(shells[i % 3][:int(1.2 * SR)], 2.5 + 0.5 * h(i, 1)), 0.0, 0.12)
    put(band(hit, 70, muffle), start, gain * (0.8 + 0.3 * h(i, 2)), pan)
    fall = ease(rate(shells[(i + 1) % 3][int(0.10 * SR):int(1.3 * SR)], 1.5), 0.04, 0.4)  # and the earth it brings down
    put(band(fall, 300, muffle * 3), start + 0.13, gain * 0.20, pan)


for i in range(4):  # in the tunnel: close, once a half bar, on the beat
    dig(i * 2 * beat + beat, 0.42, 2600, i, 0.1)
n = 0
for a, b, g in DIGS:  # through a floor: only the thud of it
    at = t0[2] + a
    while at < t0[2] + b:
        dig(at, 0.36 * g, 240 + 260 * g, n, -0.2)
        at, n = at + beat, n + 1

# The ground opens, five times round the post.
for k, (_, born) in enumerate(PITS):
    put(far(rate(bombs[k % 3], 0.80 + 0.05 * k), 60 + 30 * k), t0[3] + born, (0.62, 0.44, 0.40, 0.36, 0.42)[k], (-.3, -.1, -.6, .5, .2)[k])
put(ease(band(rate(bombs[2], 0.55), 25, 160), 0.7, 1.5), t0[3] + 0.1, 0.34)


def burst(start, gain, metres, i, pan):
    put(far(rate(rifles[i % 3], 0.97 + 0.06 * h(i, 5)), metres), start, gain, pan)


for i in range(5):  # they come up: firing starts, still a way off
    burst(t0[4] + 0.9 + i * 0.93, 0.16 + 0.03 * i, 150, i, (-0.7, 0.4, -0.2, 0.7, 0.0)[i])
# The gate: ours close, theirs far; the round comes in on the bar; then the ears are gone.
for i, (at, g, m, p) in enumerate(((0.05, .42, 8, -.4), (0.55, .26, 120, .1), (1.05, .40, 8, .5), (1.75, .24, 140, -.2))):
    burst(t0[5] + at, g, m, i, p)
put(ease(whistle[-int(2.2 * SR):], 0.5, 0.05), t0[5] + SHELL - 2.12, 0.30, -0.2)
put(shells[0], t0[5] + SHELL, 0.95)
put(band(bombs[0], 25, 700), t0[5] + SHELL, 0.80)
for i in range(3):
    burst(t0[5] + SHELL + 1.2 + 0.62 * i, 0.10, 260, i, (-.5, .4, .1)[i])
# The lane.
for i, (at, g) in enumerate(((0.5, .20), (1.9, .24), (3.0, .17), (4.2, .13))):
    burst(t0[6] + at, g, 90, i + 1, (.6, -.5, .7, -.3)[i])
put(far(shells[1], 220), t0[6] + 2.61, 0.30, 0.6)
put(far(bombs[1], 400), t0[6] + 4.7, 0.34, -0.4)
# First light: it dies away.
for i, (at, g) in enumerate(((0.9, .085), (2.7, .055), (5.0, .030))):
    burst(t0[7] + at, g, 420, i, (.5, -.5, .3)[i])

# The music and the far fire duck for a second and a half after the round lands.
a = int((t0[5] + SHELL + 0.10) * SR)
k = np.arange(len(mix) - a) / SR
duck = np.interp(k, [0, 0.25, 0.9, 2.4], [1.0, 0.55, 0.50, 1.0])
mix[a:] *= duck[:, None]

mix = np.tanh(mix * 1.1)
mix *= 0.89 / np.abs(mix).max()
out = os.path.join(REPO, "art", "film-renders", "first_light", "first_light.wav")
os.makedirs(os.path.dirname(out), exist_ok=True)
with wave.open(out, "wb") as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes((np.clip(mix, -1, 1) * 32767).astype("<i2").tobytes())
print("SOUND", out)
for s in SHOTS:
    x = mix[int(t0[s] * SR):int((t0[s] + SHOTS[s][1]) * SR)]
    print(f"SOUND shot {s} rms {20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-9):6.1f} dB, peak {20 * np.log10(np.abs(x).max() + 1e-9):6.1f}")
