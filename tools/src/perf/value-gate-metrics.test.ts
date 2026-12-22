// The unit value gate's maths (GH-2048), against LITERAL oracles: hand-made frames, exact pixel lists, numbers worked out by
// hand and pinned to the digits shown. Nothing here imports a number from the code under test.
//
// Falsified (each run red, then put back; the lines are in the commit message):
//   the annulus including the mask / the guard ring        -> 'the annulus is exactly the ring' and 'the 3+3 guard ...' red
//   the mask threshold inverted                            -> 'the A/B mask ...' red
//   p90 replaced by the mean                               -> 'a four-pixel unit ...' red
//   the shadow arm not disabled (shadow-on as the body)    -> 'a long shadow ...' red
import { describe, expect, it } from 'vitest';
import {
  annulusOf,
  barsFor,
  classify,
  dilate,
  luminance8,
  measureFrame,
  nextTintLevel,
  ownersOf,
  percentile,
  readUnit,
  unitMask,
  weber,
  type Frame,
} from './value-gate-metrics';

const idx = (w: number, x: number, y: number): number => y * w + x;
const ones = (m: Uint8Array): number[] => [...m].flatMap((v, i) => (v === 1 ? [i] : []));

function grey(w: number, h: number, v: number): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(w * h * 4);
  for (let p = 0; p < w * h; p++) data.set([v, v, v, 255], p * 4);
  return { width: w, height: h, data };
}
function put(f: Frame & { data: Uint8Array }, x: number, y: number, rgb: readonly [number, number, number], a = 255): void {
  f.data.set([rgb[0], rgb[1], rgb[2], a], (y * f.width + x) * 4);
}
function maskOf(w: number, h: number, pts: readonly (readonly [number, number])[]): Uint8Array {
  const m = new Uint8Array(w * h);
  for (const [x, y] of pts) m[y * w + x] = 1;
  return m;
}

describe('the A/B unit mask', () => {
  it('differs by MORE than 2 of 255 in any one of R, G, B, and never on alpha', () => {
    const a = grey(8, 8, 100);
    const b = grey(8, 8, 100);
    put(a, 2, 2, [102, 100, 100]); // +2 in R: not more than 2, out
    put(a, 3, 2, [100, 100, 103]); // +3 in B: in
    put(a, 4, 2, [100, 97, 100]); //  -3 in G: in
    put(a, 5, 2, [100, 100, 100], 140); // alpha only: out
    put(a, 6, 2, [101, 101, 101]); // +1 on all three: out
    expect(ones(unitMask(a, b))).toEqual([idx(8, 3, 2), idx(8, 4, 2)]);
    expect(ones(unitMask(a, b))).toEqual([19, 20]);
  });

  it('is empty for two identical frames and refuses frames of different sizes', () => {
    expect(ones(unitMask(grey(8, 8, 40), grey(8, 8, 40)))).toEqual([]);
    expect(() => unitMask(grey(8, 8, 40), grey(8, 4, 40))).toThrow(/differ in size/);
  });
});

describe('square dilation', () => {
  it('grows one pixel into the 3x3 block around it, clipped at the frame edge', () => {
    expect(ones(dilate(maskOf(8, 8, [[3, 3]]), 8, 8, 1))).toEqual([18, 19, 20, 26, 27, 28, 34, 35, 36]);
    expect(ones(dilate(maskOf(8, 8, [[0, 0]]), 8, 8, 2))).toEqual([0, 1, 2, 8, 9, 10, 16, 17, 18]);
  });
  it('radius 0 is a copy, and two dilations compose exactly (3 then 3 is 6)', () => {
    const m = maskOf(16, 16, [[7, 7]]);
    expect(ones(dilate(m, 16, 16, 0))).toEqual([7 * 16 + 7]);
    expect(ones(dilate(dilate(m, 16, 16, 3), 16, 16, 3))).toEqual(ones(dilate(m, 16, 16, 6)));
    expect(ones(dilate(m, 16, 16, 6)).length).toBe(169); // 13 x 13
  });
});

describe('the annulus', () => {
  it('is exactly the ring: the 8 neighbours of one pixel, the pixel and everything farther out excluded', () => {
    // spec: no join, no guard, one pixel of reach. Hand list: rows 2..4, columns 2..4 of an 8-wide frame, centre (3,3) removed.
    const own = maskOf(8, 8, [[3, 3]]);
    const ring = annulusOf(own, own, 8, 8, { join: 0, guard: 0, reach: 1 });
    expect(ones(ring)).toEqual([18, 19, 20, 26, 28, 34, 35, 36]);
  });

  it('removes another unit\'s mask pixels from the ring', () => {
    const own = maskOf(8, 8, [[3, 3]]);
    const other = maskOf(8, 8, [[3, 3], [4, 3], [2, 2]]);
    const ring = annulusOf(own, other, 8, 8, { join: 0, guard: 0, reach: 1 });
    expect(ones(ring)).toEqual([19, 20, 26, 34, 35, 36]);
  });

  it('the 3+3 guard: the default ring around one pixel is square radius 7..15 and nothing nearer', () => {
    // mask pixel at (20,20) of a 40x40 frame; dilated by 3 -> radius 3; the guard puts the ring's inside at radius 6
    // (excluded), so the first ring pixel is 7 away, the last 15 away. 31*31 - 13*13 = 792 pixels.
    const own = maskOf(40, 40, [[20, 20]]);
    const ring = annulusOf(own, own, 40, 40);
    expect(ring.reduce((s, v) => s + v, 0)).toBe(792);
    expect(ring[idx(40, 20, 20)]).toBe(0); // the mask itself
    expect(ring[idx(40, 26, 20)]).toBe(0); // 6 away: still guard
    expect(ring[idx(40, 27, 20)]).toBe(1); // 7 away: first ring pixel
    expect(ring[idx(40, 35, 35)]).toBe(1); // 15 away on both axes: last
    expect(ring[idx(40, 36, 20)]).toBe(0); // 16 away: out
    expect(ring[idx(40, 20, 4)]).toBe(0); //  16 above
    expect(ring[idx(40, 20, 5)]).toBe(1); //  15 above
  });
});

describe('who a mask pixel belongs to', () => {
  it('the nearest anchor within reach, else nobody', () => {
    const mask = maskOf(16, 4, [[1, 1], [2, 1], [13, 1], [8, 3]]);
    const owners = ownersOf(mask, 16, 4, [{ x: 1, y: 1 }, { x: 14, y: 1 }], 3);
    expect([...owners].flatMap((v, i) => (v !== -1 ? [[i, v]] : []))).toEqual([
      [idx(16, 1, 1), 0],
      [idx(16, 2, 1), 0],
      [idx(16, 13, 1), 1],
    ]);
    expect(owners[idx(16, 8, 3)]).toBe(-1); // 7 from either anchor: no owner
  });
});

describe('a whole frame is read unit by unit on crops, and the crop changes nothing', () => {
  it('two units 45 px apart, the second against the frame edge: each reads as it does on the full frame', () => {
    const W = 80;
    const H = 50;
    const ground = grey(W, H, 188);
    const body = grey(W, H, 188);
    // unit 0: a 2x2 of sRGB 119 at (10,20); unit 1: a 2x2 of sRGB 255 at the right edge (78,20)
    for (const [x, y] of [[10, 20], [11, 20], [10, 21], [11, 21]] as const) put(body, x, y, [119, 119, 119]);
    for (const [x, y] of [[78, 20], [79, 20], [78, 21], [79, 21]] as const) put(body, x, y, [255, 255, 255]);
    const cells = measureFrame({
      body,
      ground,
      shadowOn: body,
      anchors: [{ x: 10.5, y: 20.5 }, { x: 78.5, y: 20.5 }],
      reachPx: [6, 6],
      shadowReachPx: 8,
    });
    const mask = unitMask(body, ground);
    const owners = ownersOf(mask, W, H, [{ x: 10.5, y: 20.5 }, { x: 78.5, y: 20.5 }], 6);
    for (const k of [0, 1]) {
      const own = new Uint8Array(W * H);
      owners.forEach((o, p) => {
        if (o === k) own[p] = 1;
      });
      const full = readUnit(body, ground, own, mask);
      expect(cells[k].body).toEqual(full);
    }
    expect(cells[0].body?.vBody).toBeCloseTo(0.63317, 4);
    expect(cells[1].body?.vBody).toBeCloseTo(0.98852 - 0.00004, 3); // |1 - 0.502886| / 0.502886
  });

  it('one reach per anchor: the tank claims pixels a rifleman would not', () => {
    const mask = maskOf(40, 4, [[2, 1], [30, 1]]);
    const anchors = [{ x: 0, y: 1 }, { x: 24, y: 1 }];
    expect([...ownersOf(mask, 40, 4, anchors, [3, 3])].filter((v) => v >= 0)).toEqual([0]); // (30,1) is 6 from its anchor
    expect([...ownersOf(mask, 40, 4, anchors, [3, 7])].filter((v) => v >= 0)).toEqual([0, 1]);
    expect(() => ownersOf(mask, 40, 4, anchors, [3])).toThrow(/one reach per anchor/);
  });
});

describe('a unit tinted to its ground\'s value', () => {
  // Ground sRGB 188; the untinted unit is a 2x2 of sRGB 119. Tinted to the ground's own value it IS the ground: cut from its own
  // frame the mask is empty (the unit vanishes: a missing read, not a 0), cut from the untinted footprint it reads exactly 0.
  const W = 40;
  const ground = grey(W, W, 188);
  const untinted = grey(W, W, 188);
  for (const [x, y] of [[20, 20], [21, 20], [20, 21], [21, 21]] as const) put(untinted, x, y, [119, 119, 119]);
  const tinted = grey(W, W, 188);
  const base = { ground, shadowOn: tinted, anchors: [{ x: 20.5, y: 20.5 }], reachPx: 8, shadowReachPx: 8 };

  it('cut from its own frame the unit has no pixels', () => {
    expect(measureFrame({ ...base, body: tinted })[0].body).toBeNull();
  });
  it('cut from the untinted footprint it reads 0 over four pixels', () => {
    const r = measureFrame({ ...base, body: tinted, maskFrom: untinted })[0].body;
    expect(r?.unitPx).toBe(4);
    expect(r?.vBody).toBe(0);
    expect(r?.vTop).toBe(0);
  });
});

describe('luminance and the percentile', () => {
  it('decodes sRGB to linear before weighting: white is 1, black is 0, a mid grey is not 0.5', () => {
    expect(luminance8(255, 255, 255)).toBeCloseTo(1, 10);
    expect(luminance8(0, 0, 0)).toBe(0);
    expect(luminance8(188, 188, 188)).toBeCloseTo(0.502886, 5);
    expect(luminance8(255, 0, 0)).toBeCloseTo(0.2126, 10);
    expect(luminance8(0, 255, 0)).toBeCloseTo(0.7152, 10);
    expect(luminance8(0, 0, 255)).toBeCloseTo(0.0722, 10);
  });
  it('nearest rank: four values put p90 on the largest, ten on the ninth', () => {
    expect(percentile([5, 1, 3, 2], 0.9)).toBe(5);
    expect(percentile([10, 1, 2, 3, 4, 5, 6, 7, 8, 9], 0.9)).toBe(9);
    expect(Number.isNaN(percentile([], 0.9))).toBe(true);
  });
  it('Weber is the absolute step over the ground, and a black ground is not a divide by zero', () => {
    expect(weber(0.75, 0.5)).toBe(0.5);
    expect(weber(0.25, 0.5)).toBe(0.5);
    expect(weber(0, 0)).toBe(0);
    expect(weber(0.1, 0)).toBe(Number.POSITIVE_INFINITY);
  });
});

describe('V_body and V_top on a known unit', () => {
  // Ground sRGB 188 everywhere (Y 0.502886); a four-pixel unit of sRGB 0, 0, 0, 255 (Y 0, 0, 0, 1).
  // mean Y = 0.25 -> V_body = |0.25 - 0.502886| / 0.502886 = 0.50287; p90 of four values is the largest, Y 1
  // -> V_top = |1 - 0.502886| / 0.502886 = 0.98852. The unit is darker than the ground by its mean: sign -1.
  const W = 40;
  const ground = grey(W, W, 188);
  const body = grey(W, W, 188);
  for (const [x, y, v] of [[20, 20, 0], [21, 20, 0], [20, 21, 0], [21, 21, 255]] as const) put(body, x, y, [v, v, v]);

  it('a four-pixel unit against a known ground', () => {
    const mask = unitMask(body, ground);
    expect(ones(mask)).toEqual([idx(W, 20, 20), idx(W, 21, 20), idx(W, 20, 21), idx(W, 21, 21)]);
    const r = readUnit(body, ground, mask, mask);
    expect(r).not.toBeNull();
    if (r === null) return;
    expect(r.unitPx).toBe(4);
    expect(r.yUnit).toBeCloseTo(0.25, 10);
    expect(r.yGround).toBeCloseTo(0.502886, 5);
    expect(r.vBody).toBeCloseTo(0.50287, 4);
    expect(r.vTop).toBeCloseTo(0.98852, 4);
    expect(r.vTop).toBeGreaterThan(r.vBody + 0.4); // the top reading is not the mean
    expect(r.sign).toBe(-1);
    expect(r.deltaE).toBeCloseTo(15.44, 1); // L* 57 against 76: dL 19 over S_L 1.24
  });

  it('another unit\'s mask is removed from this unit\'s ground', () => {
    // The ground frame carries a black patch where a SECOND unit stands (e.g. its contact shade is baked into the ground).
    // Unit 1 must not read that patch as its ground.
    const g2 = grey(W, W, 188);
    const a2 = grey(W, W, 188);
    for (const [x, y] of [[20, 20], [21, 20], [20, 21], [21, 21]] as const) put(a2, x, y, [0, 0, 0]);
    for (const [x, y] of [[30, 20], [31, 20], [30, 21], [31, 21]] as const) {
      put(g2, x, y, [0, 0, 0]);
      put(a2, x, y, [255, 255, 255]);
    }
    const mask = unitMask(a2, g2);
    const own1 = maskOf(W, W, [[20, 20], [21, 20], [20, 21], [21, 21]]);
    const r = readUnit(a2, g2, own1, mask);
    expect(r?.yGround).toBeCloseTo(0.502886, 5); // the patch (9 px from unit 1) never entered the mean
    // and WITHOUT the exclusion the same read is wrong (this is what the exclusion is for):
    const naive = readUnit(a2, g2, own1, own1);
    expect(naive?.yGround).toBeLessThan(0.5028);
  });

  it('a flat frame, the unit equal to its ground, reads 0', () => {
    const f = grey(W, W, 188);
    const own = maskOf(W, W, [[20, 20], [21, 20], [20, 21], [21, 21]]);
    const r = readUnit(f, f, own, own);
    expect(r?.vBody).toBe(0);
    expect(r?.vTop).toBe(0);
    expect(r?.sign).toBe(0);
    expect(r?.deltaE).toBeCloseTo(0, 6);
  });

  it('a unit with no pixels, or no ground left, is a missing read and not a number', () => {
    const f = grey(W, W, 188);
    expect(readUnit(f, f, new Uint8Array(W * W), new Uint8Array(W * W))).toBeNull();
    const everything = new Uint8Array(W * W).fill(1);
    expect(readUnit(f, f, everything, everything)).toBeNull();
  });
});

describe('the shadow arm', () => {
  // Ground sRGB 188. A four-pixel unit of sRGB 119 (Y 0.184475) with a LONG shadow of six pixels of sRGB 64 (Y 0.051269) cast
  // beside it. Body alone: V_body = |0.184475 - 0.502886| / 0.502886 = 0.63317. If the shadow is in the body arm the six dark
  // pixels join the mask, pull the mean down to 0.1470 and the body reads 0.7921: too high.
  const W = 40;
  const ground = grey(W, W, 188);
  const shadowOff = grey(W, W, 188);
  const shadowOn = grey(W, W, 188);
  const body = [[20, 20], [21, 20], [20, 21], [21, 21]] as const;
  const shadow = [[22, 20], [23, 20], [24, 20], [22, 21], [23, 21], [24, 21]] as const;
  for (const [x, y] of body) {
    put(shadowOff, x, y, [119, 119, 119]);
    put(shadowOn, x, y, [119, 119, 119]);
  }
  for (const [x, y] of shadow) put(shadowOn, x, y, [64, 64, 64]);
  const anchors = [{ x: 20.5, y: 20.5 }];

  it('a long shadow does not move the body reading (shadow-off arm), and is reported on its own', () => {
    const [cell] = measureFrame({ body: shadowOff, ground, shadowOn, anchors, reachPx: 12, shadowReachPx: 12 });
    expect(cell.body?.unitPx).toBe(4);
    expect(cell.body?.vBody).toBeCloseTo(0.63317, 4);
    expect(cell.shadow?.shadowPx).toBe(6);
    expect(cell.shadow?.vShadow).toBeCloseTo(0.89805, 4); // |0.051269 - 0.502886| / 0.502886
    expect(cell.shadow?.sign).toBe(-1);
  });

  it('with the shadow left on in the body arm the same unit reads too high', () => {
    const [cell] = measureFrame({ body: shadowOn, ground, shadowOn, anchors, reachPx: 12, shadowReachPx: 12 });
    expect(cell.body?.unitPx).toBe(10); // the shadow joined the mask
    expect(cell.body?.vBody).toBeCloseTo(0.7921, 3);
    expect(cell.body?.vBody ?? 0).toBeGreaterThan(0.63317 + 0.1);
  });

  it('a unit that casts no shadow has no shadow reading, not a zero', () => {
    const [cell] = measureFrame({ body: shadowOff, ground, shadowOn: shadowOff, anchors, reachPx: 12, shadowReachPx: 12 });
    expect(cell.shadow).toBeNull();
  });
});

describe('the print labels', () => {
  it('LOW below 0.15, OK from 0.25, MID between, and a number that is not one is LOW', () => {
    expect(classify(0.1499)).toBe('LOW');
    expect(classify(0.15)).toBe('MID');
    expect(classify(0.2499)).toBe('MID');
    expect(classify(0.25)).toBe('OK');
    expect(classify(Number.NaN)).toBe('LOW');
    expect(classify(Number.POSITIVE_INFINITY)).toBe('LOW');
  });
  it('--bar moves the LOW edge, and OK never starts below it', () => {
    expect(classify(0.2, barsFor(0.3))).toBe('LOW');
    expect(classify(0.3, barsFor(0.3))).toBe('OK');
    expect(barsFor(0.1)).toEqual({ lowBelow: 0.1, okFrom: 0.25 });
    expect(barsFor(null)).toEqual({ lowBelow: 0.15, okFrom: 0.25 });
  });
});

describe('the tint loop step', () => {
  it('scales the level by ground over unit, at most 4x a step, and stays in (0, 1]', () => {
    expect(nextTintLevel(0.2, 0.1, 0.2)).toBeCloseTo(0.4, 10);
    expect(nextTintLevel(0.2, 0.01, 0.9)).toBeCloseTo(0.8, 10); // clamped to 4x
    expect(nextTintLevel(0.5, 0.1, 0.9)).toBe(1); // capped
    expect(nextTintLevel(0.2, 0, 0.5)).toBeCloseTo(0.8, 10); // a black read: 4x, not infinity
  });
});
