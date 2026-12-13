// GH-2053 (Visual A5, the lead's ruling of 6 Dec 2026): the NEVER-SEEN FLOOR check.
//
// The fog pass takes never-seen ground to about a fifth of its displayed luma (Tel Marum at tick 30 read 25/18/8 sRGB, luma about 18, against
// 92 with the fog off). The ruling puts a floor under that tier, at the value `fog-spec.ts`'s own table documents (58/48/31 sRGB), and keeps
// it clearly darker than explored ground. This file is the capture half of that: it asks the PAGE which tiles are never seen (the renderer's
// own fog grid, `renderer.fog`: 0 never, 1 explored, 2 in sight), projects their centres to the screen with the renderer's own
// `worldToScreen`, and reads the photographed frame at those points. Never-seen ground is measured as ground the pass is KNOWN to treat as
// never seen, not guessed from how dark a pixel is, so a floor that is removed cannot hide behind a classifier that moved with it.
//
// Pure from here down (pixels and samples in, a verdict out), so `fog-floor.test.ts` can drive it red with a frame that has no floor.

/** A fog tile state, as `computeFog` writes it. */
export type FogState = 'never' | 'explored' | 'visible';

/** One probed tile: the screen point of its centre (CSS px, canvas-relative) and its state. */
export interface FogProbePoint {
  readonly x: number;
  readonly y: number;
  readonly state: FogState;
}

/**
 * In-page: every tile whose own state and whole 3x3 neighbourhood agree (a tile at the soft edge of the shroud is a blend of two tiers and
 * says nothing about either), projected to the screen. Only points inside the central 20% to 80% of the canvas are returned, the part the
 * HUD never covers (`frame-content.ts`'s `CONTENT_REGION`). Returns JSON.
 */
export const FOG_PROBE_SCRIPT = `(async () => {
  const R = window.__lions.renderer;
  const sim = window.__lions.sim;
  const w = sim.width, h = sim.height;
  const fog = R.fog;
  const canvas = document.querySelector('canvas');
  const box = canvas.getBoundingClientRect();
  const names = ['never', 'explored', 'visible'];
  const points = [];
  for (let ty = 1; ty < h - 1; ty++) {
    for (let tx = 1; tx < w - 1; tx++) {
      const s = fog[ty * w + tx];
      let same = true;
      for (let dy = -1; dy <= 1 && same; dy++) for (let dx = -1; dx <= 1; dx++) if (fog[(ty + dy) * w + tx + dx] !== s) { same = false; break; }
      if (!same) continue;
      const p = R.worldToScreen(tx + 0.5, ty + 0.5);
      const fx = p.x / box.width, fy = p.y / box.height;
      if (fx < 0.2 || fx > 0.8 || fy < 0.2 || fy > 0.8) continue;
      points.push({ x: p.x, y: p.y, state: names[s] });
    }
  }
  return JSON.stringify({ width: w, height: h, points });
})()`;

export interface FogFloorSpec {
  /** The documented never-seen value, sRGB 0..255, as a LITERAL (an oracle takes literals, never the code under test's own constant): fog-spec.ts's table, 58/48/31. */
  readonly floorRgb: readonly [number, number, number];
  /** How far under the floor a mean may read: a floor is a minimum, and the tone chain moves the displayed value a little around it. Fraction of the floor's luma. */
  readonly tolerance: number;
  /** A never-seen point only counts when the fog-off frame shows ground at least this many times brighter than the floor: darker ground is allowed to stay darker than the floor (the floor never LIFTS ground above its own colour). */
  readonly minRevealedOverFloor: number;
  /** Never-seen ground must read at most this fraction of the SAME points with the fog off: the tier stays a tier. */
  readonly maxNeverOverRevealed: number;
  /** ... and at most this fraction of the in-sight ground (the explored tier sits between). */
  readonly maxNeverOverVisible: number;
  /** Fewer sampled never-seen points than this is a frame that does not hold the tier at all: the check refuses it rather than pass on nothing. */
  readonly minNeverPoints: number;
  /** Likewise for in-sight points. */
  readonly minVisiblePoints: number;
}

export interface FogFloorReading {
  readonly neverPoints: number;
  readonly visiblePoints: number;
  /** The never-seen points counted against the floor (their fog-off luma is high enough). */
  readonly floorable: number;
  readonly neverMeanRgb: readonly [number, number, number];
  readonly neverMeanLuma: number;
  readonly revealedMeanLuma: number;
  readonly visibleMeanLuma: number;
  readonly floorLuma: number;
}

/** Rec. 709 luma of an 8-bit sRGB pixel, 0..255 (the encoded value, the unit `fog-spec.ts`'s table is written in). */
export function lumaOf(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export interface PixelBuffer {
  readonly data: Uint8Array | Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

/** Mean RGB of the 3x3 block around a CSS-pixel point; `dpr` maps CSS px to buffer px, `offset` is the capture rect's origin in CSS px. */
function samplePoint(img: PixelBuffer, x: number, y: number, dpr: number, offset: { x: number; y: number }): [number, number, number] | null {
  const cx = Math.round((x + offset.x) * dpr);
  const cy = Math.round((y + offset.y) * dpr);
  let r = 0, g = 0, b = 0, n = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const px = cx + dx;
      const py = cy + dy;
      if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue;
      const i = (py * img.width + px) * 4;
      r += img.data[i];
      g += img.data[i + 1];
      b += img.data[i + 2];
      n++;
    }
  }
  return n === 0 ? null : [r / n, g / n, b / n];
}

/**
 * The reading: `shown` is the frame as shipped, `revealed` the same frame with the fog layer hidden (every tile read as seen), `points` the
 * page's probe. `offset` is the capture rect's origin in the screenshot; `dpr` the device pixel ratio.
 */
export function readFogFloor(
  shown: PixelBuffer,
  revealed: PixelBuffer,
  points: readonly FogProbePoint[],
  spec: FogFloorSpec,
  dpr = 1,
  offset: { x: number; y: number } = { x: 0, y: 0 }
): FogFloorReading {
  const floorLuma = lumaOf(...spec.floorRgb);
  let neverPoints = 0, floorable = 0, visiblePoints = 0;
  let sr = 0, sg = 0, sb = 0, sRevealed = 0, sVisible = 0;
  for (const p of points) {
    const s = samplePoint(shown, p.x, p.y, dpr, offset);
    const v = samplePoint(revealed, p.x, p.y, dpr, offset);
    if (s === null || v === null) continue;
    if (p.state === 'visible') {
      visiblePoints++;
      sVisible += lumaOf(...s);
    } else if (p.state === 'never') {
      neverPoints++;
      if (lumaOf(...v) >= spec.minRevealedOverFloor * floorLuma) {
        floorable++;
        sr += s[0];
        sg += s[1];
        sb += s[2];
        sRevealed += lumaOf(...v);
      }
    }
  }
  const mean = (t: number, n: number): number => (n === 0 ? 0 : t / n);
  const rgb: [number, number, number] = [mean(sr, floorable), mean(sg, floorable), mean(sb, floorable)];
  return {
    neverPoints,
    visiblePoints,
    floorable,
    neverMeanRgb: rgb,
    neverMeanLuma: lumaOf(...rgb),
    revealedMeanLuma: mean(sRevealed, floorable),
    visibleMeanLuma: mean(sVisible, visiblePoints),
    floorLuma,
  };
}

/** The verdict, in the words the gate prints. A frame without the tiers it needs REFUSES (fails) instead of passing on an empty sample. */
export function evaluateFogFloor(reading: FogFloorReading, spec: FogFloorSpec): { ok: boolean; failures: string[] } {
  const failures: string[] = [];
  if (reading.neverPoints < spec.minNeverPoints || reading.floorable < spec.minNeverPoints) {
    failures.push(
      `fog floor: only ${reading.neverPoints} never-seen points (${reading.floorable} bright enough to carry the floor) in the central frame, ` +
        `fewer than ${spec.minNeverPoints}: this frame does not hold the tier, so there is nothing to measure`
    );
    return { ok: false, failures };
  }
  if (reading.visiblePoints < spec.minVisiblePoints) {
    failures.push(`fog floor: only ${reading.visiblePoints} in-sight points, fewer than ${spec.minVisiblePoints}: nothing to compare the never-seen tier against`);
    return { ok: false, failures };
  }
  const min = reading.floorLuma * (1 - spec.tolerance);
  if (reading.neverMeanLuma < min) {
    failures.push(
      `fog floor: never-seen ground reads luma ${reading.neverMeanLuma.toFixed(1)} (mean ${reading.neverMeanRgb.map((c) => c.toFixed(1)).join('/')}) ` +
        `under the floor ${reading.floorLuma.toFixed(1)} (${spec.floorRgb.join('/')}) less ${(spec.tolerance * 100).toFixed(0)}% = ${min.toFixed(1)}: the floor is missing or too low`
    );
  }
  const overRevealed = reading.neverMeanLuma / reading.revealedMeanLuma;
  if (overRevealed > spec.maxNeverOverRevealed) {
    failures.push(
      `fog floor: never-seen ground reads ${(overRevealed * 100).toFixed(0)}% of the same ground with the fog off, over ${(spec.maxNeverOverRevealed * 100).toFixed(0)}%: the tier no longer reads as fog`
    );
  }
  const overVisible = reading.neverMeanLuma / reading.visibleMeanLuma;
  if (overVisible > spec.maxNeverOverVisible) {
    failures.push(
      `fog floor: never-seen ground reads ${(overVisible * 100).toFixed(0)}% of in-sight ground (luma ${reading.neverMeanLuma.toFixed(1)} against ${reading.visibleMeanLuma.toFixed(1)}), ` +
        `over ${(spec.maxNeverOverVisible * 100).toFixed(0)}%: it is no longer clearly darker than seen ground`
    );
  }
  return { ok: failures.length === 0, failures };
}

/**
 * The `fog-floor` scenario's spec (Tel Marum, tick 30, the play zoom). `floorRgb` is NOT the documented 58/48/31: on Tel Marum's dark ground
 * (fog off, luma 86.5) the explored cap binds (`FOG_FLOOR_OF_EXPLORED`, one half of the explored tier's linear value), so the floor in force
 * there is the value MEASURED below, taken as a literal. The documented 58/48/31 is what the `fogged` frame's brighter ground approaches
 * (see `FOGGED_FOG_FLOOR`). Numbers: GH-2053's measurement comment on `baseline.ts`'s `fog-floor` entry.
 */
export const FOG_FLOOR_TEL_MARUM_SPEC: FogFloorSpec = {
  floorRgb: [44, 30, 13],
  tolerance: 0.1,
  minRevealedOverFloor: 1.5,
  maxNeverOverRevealed: 0.5,
  maxNeverOverVisible: 0.5,
  minNeverPoints: 100,
  minVisiblePoints: 40,
};
