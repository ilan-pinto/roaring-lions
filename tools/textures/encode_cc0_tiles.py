#!/usr/bin/env python3
"""SPIKE (terrain realism, `&terrain2`, 22 Nov 2026): the five approved Poly Haven CC0 sets as 1024 px RGBA ground tiles.

    python3 -I tools/textures/encode_cc0_tiles.py --src <download dir> [--out assets/textures/t2]

Input: each asset's 1k diffuse JPG and 1k displacement PNG, downloaded from dl.polyhaven.org with the API's own URLs (the lead's
approval of 22 Nov 2026; provenance rows in docs/ASSET_PROVENANCE.md). Output: one `<id>.png` per asset, 1024 x 1024 RGBA:

  * RGB is the diffuse image, untouched (the ground uses it as a RATIO to its own mean, so the palette tone sets the colour);
  * A is the HEIGHT, from the displacement map: stretched between its own 1st and 99th percentiles to 0..1, then written as
    `HEIGHT_FLOOR + h * (255 - HEIGHT_FLOOR)`. The floor keeps every texel's alpha well above 0, so a decoder that premultiplies
    (and un-premultiplies for an upload) cannot crush the RGB of a low texel; the shader inverts it (`T2_HEIGHT_FLOOR`,
    `packages/render/src/three/terrain/terrain2.ts`, which must stay equal to this file's constant).

Deterministic: no randomness, no clock; PNG written at compress level 9 with no metadata. Prints, per tile, the RGB mean in sRGB
bytes (the `GROUND_ALBEDOS` row's `mean`) and the source files' md5s. Reads the downloads as untrusted data: Pillow decodes them,
nothing is executed. Run with `python3 -I`.
"""
import argparse
import hashlib
import os
import sys

import numpy as np
from PIL import Image

ASSETS = ['aerial_sand', 'dry_ground_rocks', 'rock_face_03', 'gravelly_sand', 'dry_ground_01']
HEIGHT_FLOOR = 64
SIZE = 1024


def md5(path):
    with open(path, 'rb') as f:
        return hashlib.md5(f.read()).hexdigest()


def height_of(path):
    im = Image.open(path)
    if im.mode in ('I;16', 'I;16B', 'I'):
        a = np.asarray(im, dtype=np.float64) / 65535.0
    else:
        a = np.asarray(im.convert('RGBA'), dtype=np.float64)[..., 0] / 255.0
    lo, hi = np.percentile(a, 1), np.percentile(a, 99)
    if hi - lo < 1e-6:
        raise SystemExit(f'{path}: a flat displacement map (1st..99th percentile {lo}..{hi})')
    return np.clip((a - lo) / (hi - lo), 0.0, 1.0)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--src', required=True)
    ap.add_argument('--out', default=os.path.join(os.path.dirname(__file__), '..', '..', 'assets', 'textures', 't2'))
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)
    for aid in ASSETS:
        diff = os.path.join(args.src, f'{aid}_diff_1k.jpg')
        disp = os.path.join(args.src, f'{aid}_disp_1k.png')
        rgb = np.asarray(Image.open(diff).convert('RGB'), dtype=np.uint8)
        h = height_of(disp)
        if rgb.shape[:2] != (SIZE, SIZE) or h.shape != (SIZE, SIZE):
            raise SystemExit(f'{aid}: expected {SIZE}x{SIZE}, got {rgb.shape[:2]} and {h.shape}')
        alpha = np.round(HEIGHT_FLOOR + h * (255 - HEIGHT_FLOOR)).astype(np.uint8)
        rgba = np.dstack([rgb, alpha])
        out = os.path.join(args.out, f'{aid}.png')
        Image.fromarray(rgba, 'RGBA').save(out, format='PNG', compress_level=9, optimize=False)
        mean = rgb.reshape(-1, 3).mean(axis=0)
        print(f'{aid}: mean [{mean[0]:.1f}, {mean[1]:.1f}, {mean[2]:.1f}] height mean {h.mean():.3f} '
              f'| {os.path.getsize(out)} bytes | diff md5 {md5(diff)} disp md5 {md5(disp)}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
