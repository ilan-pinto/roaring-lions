// The part of the three-vs-three baseline gate that runs on EVERY push.
//
// The gate itself needs Playwright, a Vite dev server and a WebGL context, so
// it lives in its own workflow. Everything that decides anything, though, is
// pure -- which threshold a scenario is judged on, which metric votes, when a
// stored baseline stops applying, and what counts as the same capture
// environment -- and that is what this file pins. It is the same split
// `diff.ts` and `capture-protocol.ts` already make between measuring and
// capturing.
//
// Several of these tests exist because a real measurement said something
// counter-intuitive, and a future reader tightening the code would otherwise
// "fix" it back:
//   - a scenario can fail on `meanAbsChannelDelta` with `diffPixels` at ZERO
//     (the palette-step regression this renderer actually suffers);
//   - `combat` must NOT vote, however tempting a fifth green tick looks;
//   - `vehicle`'s thresholds must still reject the pre-freeze flake's high
//     mode, because widening to absorb it was the rejected fix; and
//   - the thresholds must still score the recorded boulder-deletion numbers
//     `relief`-only, which is the map-coverage blind spot written down as
//     arithmetic -- and, separately, `RELIEF_SCENARIO`'s camera must still be
//     POINTED at that boulder field, which is the half the arithmetic cannot
//     see and which `RELIEF_SCENARIO framing` asserts against `tel_marum.json`.
//
// And the FIRST test in this file is here because the version it replaced
// could not fail: it compared `Object.keys(BASELINES)` against a hand-written
// copy of `Object.keys(BASELINES)` and never imported `SCENARIOS` at all, so a
// scenario shipped with no calibrated threshold was green.

import { describe, it, expect } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMap } from '@lions/data';
import { maps } from '@lions/data/content';
import { PNG } from 'pngjs';
import { meshManifestFor, meshPlanFor, MISSION_UNIT_PICTURES } from '../../../packages/app/src/mesh-catalogue';
import { rendererOptionsFor } from '../../../packages/app/src/renderer-options';
import {
  BASELINES,
  REPAINT_CONTROL_MAX_DIFF_PIXELS,
  REPAINT_CONTROL_MAX_MEAN_DELTA,
  capturePreconditionMismatches,
  checksForArm,
  envKey,
  evaluateBaseline,
  evaluateLayerCheck,
  evaluateToneCheck,
  glFamily,
  isGated,
  layerVerdictWord,
  specFor,
  votingFailures,
} from './baseline';
import type { GpuArm } from './backend';
import { computeDiff, type DiffSummary } from './diff';
import {
  CAPTURE_PRECONDITION_STATEMENTS,
  capturePreconditionFor,
  HIDE_ALERT_FEED_STATEMENTS,
  PARK_POINTER_STATEMENTS,
  CAPTURE_VIEWPORT,
  HALAM_BACKDROP_SCENARIO,
  RELIEF_SCENARIO,
  SCENARIOS,
  captureScript,
  layerToggleScript,
} from './capture-protocol';

function summary(over: Partial<DiffSummary>): DiffSummary {
  return {
    baseline: 'a.png',
    candidate: 'b.png',
    region: null,
    width: 1400,
    height: 900,
    totalPixels: 1_260_000,
    diffPixels: 0,
    diffPixelPct: 0,
    changedPixels: 0,
    meanAbsChannelDelta: 0,
    maxAbsChannelDelta: 0,
    thresholdUsed: 0.1,
    diffImagePath: null,
    ...over,
  };
}

describe('BASELINES', () => {
  it('covers every scenario the gate captures, since a missing entry throws', () => {
    // The retired golden-diff-gate.ts's rule too: a scenario with no calibrated
    // entry must not pass silently.
    //
    // THE ASSERTION READS `SCENARIOS`, NOT A HAND-WRITTEN LIST. What was here
    // before compared `Object.keys(BASELINES).sort()` against a literal copy
    // of `Object.keys(BASELINES)` -- a test that could not fail, and did not:
    // adding a fifth scenario to `SCENARIOS` with no `BASELINES` entry left
    // all eighteen specs in this file green while the gate itself would have
    // thrown at run time in CI, or (worse, on a `--scenario`-filtered run)
    // never looked at it at all.
    expect(Object.keys(BASELINES).sort()).toEqual(SCENARIOS.map((s) => s.id).sort());
    expect(() => specFor('no-such-scenario')).toThrow(/no BASELINES entry/);
  });

  it('names every scenario it gates, so the reverse direction is covered too', () => {
    // The equality above already forces both directions, but only while both
    // sides are compared as sets. Spelled out: an entry here with no scenario
    // behind it is a threshold nothing captures, which reads as coverage and
    // is not.
    const captured = new Set(SCENARIOS.map((s) => s.id));
    for (const id of Object.keys(BASELINES)) expect(captured.has(id)).toBe(true);
  });

  it('gates by default and only combat opts out', () => {
    expect(isGated(BASELINES.quiet)).toBe(true);
    expect(isGated(BASELINES['open-ground'])).toBe(true);
    expect(isGated(BASELINES.vehicle)).toBe(true);
    expect(isGated(BASELINES.relief)).toBe(true);
    // Not an oversight. Two captures of the SAME commit differ by 969-3847
    // pixels on this scene, and the scatter defect reads 3231 -- inside that
    // band. There is no honest threshold, so it is reported and does not vote.
    expect(isGated(BASELINES.combat)).toBe(false);
  });

  it('scopes open-ground to the measured-stable ground crop, not the whole frame', () => {
    expect(BASELINES['open-ground'].region).toEqual({ x: 950, y: 500, w: 450, h: 400 });
    expect(BASELINES.quiet.region).toBeNull();
  });

  it('covers a map with relief and boulders, which two of the five shipped maps cannot', () => {
    // `tel_marum` is the only shipped map with an elevation grid and the only
    // one with `b` tiles. Before `relief` existed the gate sampled
    // `beit_sahwan_outskirts` and `tutorial_ground` only, both flat and
    // boulder-free, and deleting every boulder decor object left it green.
    const maps = SCENARIOS.filter((s) => s.sandboxMap !== undefined).map((s) => s.sandboxMap);
    expect(maps).toContain('tel_marum');
    expect(BASELINES.relief).toBeDefined();
  });
});

describe('evaluateBaseline', () => {
  it('fails on meanAbsChannelDelta alone, with diffPixels at zero', () => {
    // THE case this gate exists for. The scatter defect (671acdb), re-injected
    // into today's HEAD and captured, measured exactly this on the open-ground
    // crop: pixelmatch counted 0 differing pixels because the whole ground
    // moved by one palette step (19/255, under pixelmatch's 0.1 threshold),
    // while the mean channel delta read 0.3519 against a 0.0000 noise floor.
    // A gate written the usual way -- pixel count only -- is blind to it.
    const v = evaluateBaseline(
      summary({ diffPixels: 0, meanAbsChannelDelta: 0.3519 }),
      BASELINES['open-ground']
    );
    expect(v.ok).toBe(false);
    expect(v.failures.join(' ')).toMatch(/meanAbsChannelDelta 0\.3519 > 0\.02/);
    // Exactly one failure: the pixel count is inside budget and contributes
    // nothing. (The one message mentions `diffPixels` in its own explanation,
    // so count the failures rather than grepping the text.)
    expect(v.failures).toHaveLength(1);
  });

  it('passes the POOLED worst-case run-to-run noise on every gated scenario', () => {
    // The worst same-environment reading observed for each scenario across
    // EVERY sample taken on this machine with the frame loop frozen, not the
    // worst of one sample. If a future edit tightens a threshold under these,
    // the gate starts crying wolf -- which is how a gate earns an allowlist.
    //
    // `vehicle` has been over-narrow twice and then over-wide once, which is why
    // the number here is a union rather than a sample:
    //   - before the frame-loop freeze this test carried 133 px / 0.0170 while
    //     an independent 18-run sample measured 45-1549 px / 0.0110-0.1299 and
    //     the scenario false-red 28% of the time (the rAF loop repainting
    //     between the capture script and the screenshot --
    //     `FREEZE_FRAME_LOOP_STATEMENTS`);
    //   - after the freeze it carried a 94-run macOS union, 5-157 px /
    //     0.0029-0.0069, which was the ambient-FX backlog of c0044ff6 and not
    //     renderer noise, and 300 px / 0.02 sat above it;
    //   - GH-803 (2026-10-25) re-derived it from CI: 200 of 217 runs read a
    //     literal 0 px / 0.0000, and the largest post-fix NON-zero noise ever
    //     recorded is the 2026-09-23 read of 9 px / 0.0012 (1 px x2, 9 px x3).
    //     That is what is asserted, so a threshold tightened under it goes red
    //     here rather than in CI.
    expect(evaluateBaseline(summary({ diffPixels: 9, meanAbsChannelDelta: 0.0012 }), BASELINES.vehicle).ok).toBe(true);
    expect(evaluateBaseline(summary({ diffPixels: 0, meanAbsChannelDelta: 0 }), BASELINES.vehicle).ok).toBe(true);
    expect(evaluateBaseline(summary({ diffPixels: 9, meanAbsChannelDelta: 0.0012 }), BASELINES.kitted).ok).toBe(true);
    expect(evaluateBaseline(summary({ diffPixels: 1, meanAbsChannelDelta: 0.0001 }), BASELINES.quiet).ok).toBe(true);
    expect(
      evaluateBaseline(summary({ diffPixels: 0, meanAbsChannelDelta: 0 }), BASELINES['open-ground']).ok
    ).toBe(true);
    expect(evaluateBaseline(summary({ diffPixels: 0, meanAbsChannelDelta: 0 }), BASELINES.relief).ok).toBe(true);
  });

  it('would have gone red on the pre-freeze vehicle flake, which is why it was fixed not widened', () => {
    // The high mode of the measured bimodal distribution on an UNMODIFIED
    // tree. It must still fail: widening `vehicle` until this passed was the
    // rejected option, because a threshold that absorbs 1549 px / 0.1299 also
    // absorbs the 0.1953 the scatter defect reads on this scenario.
    expect(
      evaluateBaseline(summary({ diffPixels: 1549, meanAbsChannelDelta: 0.1299 }), BASELINES.vehicle).ok
    ).toBe(false);
  });

  it('fails the measured scatter-defect signal on every gated scenario', () => {
    // Re-measured against the re-blessed baselines under the frozen frame
    // loop, by reverse-applying `d9fd1c7`'s own diff onto HEAD.
    expect(evaluateBaseline(summary({ diffPixels: 14, meanAbsChannelDelta: 0.047 }), BASELINES.quiet).ok).toBe(
      false
    );
    expect(
      evaluateBaseline(summary({ diffPixels: 0, meanAbsChannelDelta: 0.3519 }), BASELINES['open-ground']).ok
    ).toBe(false);
    expect(evaluateBaseline(summary({ diffPixels: 63, meanAbsChannelDelta: 0.1953 }), BASELINES.vehicle).ok).toBe(
      false
    );
    expect(evaluateBaseline(summary({ diffPixels: 86, meanAbsChannelDelta: 0.1452 }), BASELINES.relief).ok).toBe(
      false
    );
  });

  it('scores the RECORDED boulder-deletion numbers relief-only -- arithmetic over two sets of constants, not a capture', () => {
    // WHAT THIS TEST IS, said plainly, because its old name ("fails the boulder
    // deletion on relief, and on relief alone") promised something it never
    // did. There is no renderer here, no capture, and no `relief` PNG: four
    // hardcoded literals -- the numbers a real gate run measured with
    // `decor-place.ts`'s `if (boulder) return 'boulder'` turned into `return
    // null` -- are fed to `evaluateBaseline` and checked against thresholds
    // defined a few lines away in the same module. Re-aim `RELIEF_SCENARIO`'s
    // camera off the boulder corridor, which is exactly the change that
    // reopens the blind spot, and this test still passes.
    //
    // It is kept because the narrow property it DOES pin is worth pinning:
    // these thresholds still separate that measured signal from that measured
    // noise, so tightening `vehicle` under 9 px / 0.0012 or loosening
    // `relief` past 36001 px / 2.6292 goes red here. The property the old name
    // claimed -- that the gate is still pointed at the boulder field at all --
    // is pinned by `RELIEF_SCENARIO framing` below, against `tel_marum.json`.
    expect(
      evaluateBaseline(summary({ diffPixels: 36001, meanAbsChannelDelta: 2.6292 }), BASELINES.relief).ok
    ).toBe(false);
    expect(evaluateBaseline(summary({ diffPixels: 1, meanAbsChannelDelta: 0.0001 }), BASELINES.quiet).ok).toBe(true);
    expect(
      evaluateBaseline(summary({ diffPixels: 0, meanAbsChannelDelta: 0 }), BASELINES['open-ground']).ok
    ).toBe(true);
    expect(evaluateBaseline(summary({ diffPixels: 9, meanAbsChannelDelta: 0.0012 }), BASELINES.vehicle).ok).toBe(
      true
    );
  });

  it('goes red on every real render change CI measured on vehicle and kitted, at 40 px / 0.004 (GH-803)', () => {
    // Real readings, not synthetic ones: each is the footprint of a render
    // change that CI's `visual` job measured against a committed baseline on
    // linux-x64-swiftshader (the run ids are beside `vehicle`'s constants).
    // Before GH-803 the smallest of them, PR 788's per-surface roughness at
    // 36 px / 0.0203, was red by 0.0003 of magnitude (1.5%) and 8x under the
    // pixel limit -- a change 1.5% smaller was invisible to the gate. Mutating
    // either threshold back toward 300 px / 0.02 turns this test red.
    const vehicle: Array<[number, number]> = [
      [36, 0.0203],
      [43, 0.0202],
      [639, 0.313],
      [702, 0.3163],
      [781, 0.0805],
      [817, 0.0994],
      [5279, 0.2134],
    ];
    for (const [px, mean] of vehicle) {
      const v = evaluateBaseline(summary({ diffPixels: px, meanAbsChannelDelta: mean }), BASELINES.vehicle);
      expect(v.ok, `vehicle ${px} px / ${mean}`).toBe(false);
    }
    const kitted: Array<[number, number]> = [
      [38, 0.0256],
      [40, 0.0258],
      [658, 0.3328],
      [810, 0.0865],
      [843, 0.1106],
      [5450, 0.2243],
    ];
    for (const [px, mean] of kitted) {
      const v = evaluateBaseline(summary({ diffPixels: px, meanAbsChannelDelta: mean }), BASELINES.kitted);
      expect(v.ok, `kitted ${px} px / ${mean}`).toBe(false);
    }
    // The magnitude is what carries the smallest one: 5.1x over 0.004, while
    // its 36 px is UNDER the 40 px limit.
    const smallest = evaluateBaseline(summary({ diffPixels: 36, meanAbsChannelDelta: 0.0203 }), BASELINES.vehicle);
    expect(smallest.failures).toHaveLength(1);
    expect(smallest.failures[0]).toMatch(/meanAbsChannelDelta 0\.0203 > 0\.004/);
    // Extrapolated, not measured: the same change at 15% less magnitude (31 px /
    // 0.0173) passed the old 300 px / 0.02 and is red now.
    expect(evaluateBaseline(summary({ diffPixels: 31, meanAbsChannelDelta: 0.0173 }), BASELINES.vehicle).ok).toBe(false);
    // And the ceiling is the one the other zero-noise whole-frame scenarios carry.
    expect(BASELINES.vehicle.maxDiffPixels).toBe(BASELINES.quiet.maxDiffPixels);
    expect(BASELINES.vehicle.maxMeanAbsChannelDelta).toBe(BASELINES.quiet.maxMeanAbsChannelDelta);
  });

  it('never votes on a report-only scenario, whatever the numbers say', () => {
    const v = evaluateBaseline(summary({ diffPixels: 999_999, meanAbsChannelDelta: 200 }), BASELINES.combat);
    expect(v.ok).toBe(true);
    expect(v.gated).toBe(false);
  });

  it('reports both metrics when both are over', () => {
    const v = evaluateBaseline(summary({ diffPixels: 5000, meanAbsChannelDelta: 3 }), BASELINES.quiet);
    expect(v.failures).toHaveLength(2);
  });
});

// ============================================================================
// RELIEF_SCENARIO framing -- the guard the boulder-deletion test only looked
// like it was
// ============================================================================
//
// `relief` catches a terrain regression for exactly one reason: its camera is
// pointed at `tel_marum`'s boulder corridor. Nothing enforced that. The
// scenario's `cameraTile`, `zoom` and `sandboxMap` are three plain literals,
// and moving any of them off the feature -- the single change that puts the
// map-coverage blind spot back -- left every spec in this file green, because
// none of them read the scenario at all.
//
// So this block asserts the geometry, from `tel_marum.json` rather than from a
// number typed here: every authored `b` tile must land inside the capture rect
// at the scenario's own camera and zoom, and the field must still cover a real
// share of the frame. It needs no browser and no PNG, so it runs in
// `pnpm test` with everything else.

/** `tools` may import `@lions/sim` and `@lions/data` only (eslint.config.mjs),
 *  and `packages/render` deliberately does not export its projection anyway
 *  ("Projection is a question you ask the renderer... a second exported copy
 *  of the arithmetic is a source of truth that drifts", `render/src/index.ts`).
 *  So the three numbers the framing check needs are READ OUT of `project.ts`
 *  instead of copied into this file: a copy would go on asserting against a
 *  frame the renderer had stopped drawing, silently and green. Throws rather
 *  than defaulting if the constant moves or is renamed. */
function renderConstant(name: string): number {
  const file = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../packages/render/src/project.ts'
  );
  const m = new RegExp(`export const ${name} = (-?[0-9.]+);`).exec(readFileSync(file, 'utf8'));
  if (!m) {
    throw new Error(
      `baseline.test.ts: could not read ${name} out of packages/render/src/project.ts. The ` +
        'framing check below needs the real projection scale; fix this reader rather than ' +
        'hardcoding a number here.'
    );
  }
  return Number(m[1]);
}

const TILE_W = renderConstant('TILE_W');
const TILE_H = renderConstant('TILE_H');
const ELEV_STEP = renderConstant('ELEV_STEP');

/** Tile -> pixel inside the capture, the 2:1 dimetric projection
 *  `packages/render/src/project.ts` defines: `worldToScreen(wx, wy, cam, vp,
 *  lift)` with `lift = ELEV_STEP * height`, which is what puts a raised tile
 *  and whatever stands on it up the screen together. Ground-level agreement
 *  between the two backends is what `three/camera.ts`'s 30-degree pitch is FOR
 *  (see `ELEVATION` in that file), so this models the three capture too. */
function tileToCapture(
  x: number,
  y: number,
  height: number,
  cam: { x: number; y: number; zoom: number }
): { x: number; y: number } {
  const isoX = (wx: number, wy: number): number => ((wx - wy) * TILE_W) / 2;
  const isoY = (wx: number, wy: number): number => ((wx + wy) * TILE_H) / 2;
  return {
    x: (isoX(x, y) - isoX(cam.x, cam.y)) * cam.zoom + CAPTURE_VIEWPORT.width / 2,
    y:
      (isoY(x, y) - height * ELEV_STEP - isoY(cam.x, cam.y)) * cam.zoom +
      CAPTURE_VIEWPORT.height / 2,
  };
}

describe('RELIEF_SCENARIO framing', () => {
  const json = maps[RELIEF_SCENARIO.sandboxMap as keyof typeof maps];
  const map = parseMap(json);
  const boulders: [number, number][] = [];
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      if (map.boulder[y * map.width + x] !== 0) boulders.push([x, y]);
    }
  }
  const cam = {
    x: RELIEF_SCENARIO.cameraTile?.[0] ?? NaN,
    y: RELIEF_SCENARIO.cameraTile?.[1] ?? NaN,
    zoom: RELIEF_SCENARIO.zoom ?? 1,
  };

  it('is aimed at the only shipped map that has boulders at all', () => {
    expect(RELIEF_SCENARIO.sandboxMap).toBe('tel_marum');
    // The field itself, read from the map rather than asserted from memory:
    // the corridor x 10-11 / y 12-17 and the scree apron x 9-12 / y 18 that
    // `CLAUDE.md` and `RELIEF_SCENARIO`'s own comment both name.
    expect(boulders).toHaveLength(16);
    expect(Math.min(...boulders.map((b) => b[0]))).toBe(9);
    expect(Math.max(...boulders.map((b) => b[0]))).toBe(12);
    expect(Math.min(...boulders.map((b) => b[1]))).toBe(12);
    expect(Math.max(...boulders.map((b) => b[1]))).toBe(18);
    // A marker-framed scenario would need the map's marker table instead; this
    // one is `cameraTile`, and the check below reads it directly.
    expect(RELIEF_SCENARIO.cameraTile).toBeDefined();
  });

  it('puts every authored boulder tile inside the capture rect', () => {
    // 32 px of margin, not zero: a tile ON the edge of the frame is half out
    // of it, and the point of the scenario is that losing the field moves a
    // large, central part of the picture.
    const MARGIN = 32;
    const outside = boulders
      .map(([x, y]) => ({ x, y, p: tileToCapture(x, y, map.elevation[y * map.width + x], cam) }))
      .filter(
        (t) =>
          t.p.x < MARGIN ||
          t.p.y < MARGIN ||
          t.p.x > CAPTURE_VIEWPORT.width - MARGIN ||
          t.p.y > CAPTURE_VIEWPORT.height - MARGIN
      );
    expect(
      outside.map((t) => `(${t.x},${t.y}) -> ${t.p.x.toFixed(0)},${t.p.y.toFixed(0)}`)
    ).toEqual([]);
  });

  it('frames the field large enough for its deletion to be the picture, not a speck', () => {
    // The measured signal is 36001 differing pixels / 2.6292 against a
    // 0/0.0000 floor. That is a property of the FRAMING as much as of the
    // feature: at zoom 0.35 (the in-game floor) the same field is a smear a
    // few dozen pixels across, and the same deletion would read as noise.
    const pts = boulders.map(([x, y]) => tileToCapture(x, y, map.elevation[y * map.width + x], cam));
    const spanX = Math.max(...pts.map((p) => p.x)) - Math.min(...pts.map((p) => p.x));
    const spanY = Math.max(...pts.map((p) => p.y)) - Math.min(...pts.map((p) => p.y));
    expect(spanX / CAPTURE_VIEWPORT.width).toBeGreaterThan(0.25);
    expect(spanY / CAPTURE_VIEWPORT.height).toBeGreaterThan(0.25);
  });
});

// ============================================================================
// HALAM_BACKDROP_SCENARIO (GH-2656): the valley backdrop, framed from the map's own data
// ============================================================================
//
// The scenario's whole point is that its frame holds the backdrop. That rests on three literals (the map, the marker, the zoom), so this
// block reads the map's own `backdrop` block and rim and projects them, the way `relief`'s block does for its boulders: a map with no block,
// a camera moved off the west wall, or a zoom that drops it from the frame turns this red in `pnpm test`, with no browser.
describe('HALAM_BACKDROP_SCENARIO framing (GH-2656)', () => {
  const raw = maps[HALAM_BACKDROP_SCENARIO.sandboxMap as keyof typeof maps];
  const map = parseMap(raw);
  const json = raw as unknown as {
    backdrop?: { valley: string; pieces: { id: string; at: [number, number]; rot: number }[] };
    markers: Record<string, [number, number]>;
  };
  const marker = json.markers[HALAM_BACKDROP_SCENARIO.cameraMarker ?? ''];
  // `__lions.goto(marker)` puts the camera ON the marker's coordinates (main.ts), no half-tile offset.
  const cam = { x: marker?.[0] ?? NaN, y: marker?.[1] ?? NaN, zoom: HALAM_BACKDROP_SCENARIO.zoom ?? 1 };
  const MARGIN = 32;
  const inFrame = (p: { x: number; y: number }): boolean =>
    p.x >= MARGIN && p.y >= MARGIN && p.x <= CAPTURE_VIEWPORT.width - MARGIN && p.y <= CAPTURE_VIEWPORT.height - MARGIN;
  const rimHeight = (y: number): number => map.elevation[y * map.width];

  it('is aimed at a Wadi Halam map whose JSON carries a backdrop block, at a named marker on its west rim, at zoom 1', () => {
    expect(HALAM_BACKDROP_SCENARIO).toMatchObject({ sandboxMap: 'wadi_halam_4', cameraMarker: 'civ_refuge', zoom: 1, targetTick: 100 });
    expect(json.backdrop?.valley).toBe('ns');
    expect(marker).toEqual([3, 24]);
    // The other Wadi Halam maps draw the skirt: no block, so the `backdrop` toggle has nothing to switch (it returns 0).
    for (const id of ['wadi_halam_basin', 'wadi_halam_5']) expect((maps[id as keyof typeof maps] as { backdrop?: unknown }).backdrop, id).toBeUndefined();
  });

  it('frames the feet of the west wall and the rim beside it', () => {
    // rot 0 stands a piece on the WEST side (the placement convention, pinned in `backdrop-kit.test.ts` against `layout.py`); each one's
    // map-facing edge is at or beyond x = 0, which this asserts rather than trusts. A foot beyond the map (x < 0) is projected at the
    // height of the nearest rim row, clamped into the map: the floor ring blends to the rim, so that is where the foot stands.
    const west = (json.backdrop?.pieces ?? []).filter((p) => p.rot === 0);
    expect(west.length).toBe(22);
    expect(west.every((p) => p.at[0] <= 0)).toBe(true);
    const seen = west.filter((p) => inFrame(tileToCapture(p.at[0], p.at[1], rimHeight(Math.max(0, Math.min(map.height - 1, Math.round(p.at[1])))), cam)));
    expect(seen.map((p) => `${p.id}@${p.at.join(',')}`)).toEqual([
      'bd_wall_far_c@0,8',
      'bd_wall_far_b@0,24',
      'bd_wall_far_a@0,40',
      'bd_terrace_a@-0.52,4',
      'bd_terrace_b@-0.52,12',
      'bd_terrace_a@-0.52,20',
      'bd_terrace_b@-0.52,28',
      'bd_terrace_a@-0.52,36',
      'bd_scree_a@-7,20',
    ]);
    const rim = Array.from({ length: map.height }, (_, y) => y).filter((y) => inFrame(tileToCapture(0, y, rimHeight(y), cam)));
    expect([rim.length, rim[0], rim.at(-1)]).toEqual([38, 4, 41]);
  });

  // RED FIRST, with no pixels (GH-2656): the `backdrop` toggle (`ThreeRenderer.setDebugLayerVisible`) returns 0 objects, and so moves
  // 0 px, unless BOTH the renderer was given the map's block (`opts.backdrop`) AND the kit was loaded (`this.backdrop`). The oracle for
  // each is the app's own boot code, called on the scenario's own map: `rendererOptionsFor` builds the first, and `meshPlanFor` ->
  // `meshManifestFor` decides whether `loadBackdropKit` runs at all. Pointing the scenario at `wadi_halam_basin` (no block) fails both.
  it('boots a map on which the backdrop toggle has something to switch: the block reaches the renderer and the kit is loaded', () => {
    const opts = rendererOptionsFor(map, { colorVision: 'default', quality: 'high' }, '/');
    expect(opts.backdrop?.pieces.length).toBe(46);
    const kitUrl = meshManifestFor(meshPlanFor(map, new Set()), MISSION_UNIT_PICTURES).backdrop;
    expect(kitUrl).toBe('/meshes/backdrop/wadi_halam_kit.glb');
    // And the file that URL serves is on disk (`assets/meshes/` is what the dev server and the build serve at `/meshes/`).
    const served = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../assets', (kitUrl ?? '').replace(/^\//, ''));
    expect(existsSync(served), served).toBe(true);
  });

  it('is report-only, never baselined, and asks one check: that hiding the backdrop moves the frame', () => {
    expect(SCENARIOS).toContain(HALAM_BACKDROP_SCENARIO);
    const spec = BASELINES['halam-backdrop'];
    expect(isGated(spec)).toBe(false);
    expect([spec.maxDiffPixels, spec.maxMeanAbsChannelDelta, spec.region]).toEqual([0, 0, null]);
    expect((spec.layerChecks ?? []).map((c) => [c.layer, c.kind ?? 'floor'])).toEqual([['backdrop', 'floor']]);
    const c = spec.layerChecks?.[0];
    // GH-2667: the floor is a third of three CI readings (230860 px / 8.1488, `MEASURED` below), and the check still votes on nothing
    // until the lead gates the scenario.
    expect([c?.minDiffPixels, c?.minMeanAbsChannelDelta]).toEqual([76953, 2.7162]);
    expect(c?.reportOnly).toMatch(/GH-2667/);
    expect(spec.rationale).toMatch(/REPORT-ONLY/);
  });
});

describe('envKey', () => {
  it('folds a driver string down to a family, so a Chromium bump does not orphan a baseline', () => {
    // Both strings are real, read from this harness's own runs.
    expect(glFamily('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)')).toBe(
      'swiftshader'
    );
    expect(glFamily('ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)')).toBe('metal');
    expect(glFamily('llvmpipe (LLVM 15.0.7, 256 bits)')).toBe('llvmpipe');
    expect(glFamily('something nobody has seen')).toBe('unknown');
  });

  it('separates the two GL backends that were measured to disagree', () => {
    // 230 differing pixels / 0.0320 meanAbsChannelDelta between them on `quiet`
    // alone -- 100x that scenario's run-to-run noise. Sharing one baseline
    // across both would need thresholds wide enough to miss the defect.
    const sw = envKey('darwin', 'arm64', 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0)), SwiftShader driver)');
    const hw = envKey('darwin', 'arm64', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M3 Pro, Unspecified Version)');
    expect(sw).toBe('darwin-arm64-swiftshader');
    expect(hw).toBe('darwin-arm64-metal');
    expect(sw).not.toBe(hw);
  });

  it('separates runners as well as backends', () => {
    const mac = envKey('darwin', 'arm64', 'SwiftShader driver');
    const linux = envKey('linux', 'x64', 'SwiftShader driver');
    expect(mac).not.toBe(linux);
    expect(linux).toBe('linux-x64-swiftshader');
  });
});

describe('capturePreconditionMismatches', () => {
  const stored = {
    tick: 200,
    camera: { x: 31, y: 22, zoom: 1 },
    rect: { w: 1400, h: 900 },
    region: null,
    sha256: 'x',
  };
  const live = { tick: 200, camera: { x: 31, y: 22, zoom: 1 }, rect: { w: 1400, h: 900 } };

  it('is silent when the baseline still applies', () => {
    expect(capturePreconditionMismatches(stored, live, null)).toEqual([]);
  });

  it('catches a re-authored scenario rather than reporting it as a regression', () => {
    expect(capturePreconditionMismatches(stored, { ...live, tick: 240 }, null)).toEqual(['tick 200 -> 240']);
    expect(
      capturePreconditionMismatches(stored, { ...live, camera: { x: 31, y: 22, zoom: 1.5 } }, null)
    ).toEqual(['zoom 1 -> 1.5']);
    expect(capturePreconditionMismatches(stored, { ...live, rect: { w: 1280, h: 720 } }, null)).toEqual([
      'canvas 1400x900 -> 1280x720',
    ]);
  });

  it('catches a region moved under a baseline captured for a different one', () => {
    const out = capturePreconditionMismatches(stored, live, { x: 0, y: 0, w: 10, h: 10 });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/^region null -> /);
  });
});

describe('computeDiff region', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'golden-region-'));

  /** Two 40x40 images identical except for one 10x10 patch at (0,0). */
  function pair(): [string, string] {
    const a = new PNG({ width: 40, height: 40 });
    const b = new PNG({ width: 40, height: 40 });
    for (let i = 0; i < a.data.length; i += 4) {
      a.data[i] = b.data[i] = 100;
      a.data[i + 1] = b.data[i + 1] = 100;
      a.data[i + 2] = b.data[i + 2] = 100;
      a.data[i + 3] = b.data[i + 3] = 255;
    }
    for (let y = 0; y < 10; y++) {
      for (let x = 0; x < 10; x++) {
        const p = (x + y * 40) << 2;
        b.data[p] = 250;
        b.data[p + 1] = 10;
        b.data[p + 2] = 10;
      }
    }
    const pa = path.join(dir, 'a.png');
    const pb = path.join(dir, 'b.png');
    writeFileSync(pa, PNG.sync.write(a));
    writeFileSync(pb, PNG.sync.write(b));
    return [pa, pb];
  }

  it('sees the whole frame when no region is given', () => {
    const [a, b] = pair();
    const s = computeDiff(a, b);
    expect(s.region).toBeNull();
    expect(s.diffPixels).toBe(100);
    expect(s.totalPixels).toBe(1600);
  });

  it('scopes every number to the region, and excludes what falls outside it', () => {
    // This is the whole mechanism behind `open-ground`'s 1762 -> 0 noise drop:
    // the unstable content is elsewhere in the frame, so a region that does not
    // contain it reports nothing.
    const [a, b] = pair();
    const inside = computeDiff(a, b, { region: { x: 0, y: 0, w: 20, h: 20 } });
    expect(inside.diffPixels).toBe(100);
    expect(inside.totalPixels).toBe(400);
    const outside = computeDiff(a, b, { region: { x: 20, y: 20, w: 20, h: 20 } });
    expect(outside.diffPixels).toBe(0);
    expect(outside.meanAbsChannelDelta).toBe(0);
    expect(outside.region).toEqual({ x: 20, y: 20, w: 20, h: 20 });
  });

  it('refuses a region that leaves the capture rather than reading garbage', () => {
    const [a, b] = pair();
    expect(() => computeDiff(a, b, { region: { x: 30, y: 30, w: 20, h: 20 } })).toThrow(/falls outside/);
  });

  it('measures a sub-threshold palette step on meanAbsChannelDelta while pixelmatch counts zero', () => {
    // A synthetic stand-in for the real defect: every pixel of the region moved
    // by 19/255, exactly the limestone.3 -> limestone.4 step the scatter fix
    // turned on. pixelmatch's 0.1 threshold does not see it; the magnitude pass
    // does. If this ever starts reporting diffPixels > 0, the gate's primary
    // metric has quietly changed and BASELINES needs recalibrating.
    const a = new PNG({ width: 20, height: 20 });
    const b = new PNG({ width: 20, height: 20 });
    for (let i = 0; i < a.data.length; i += 4) {
      a.data[i] = 200;
      a.data[i + 1] = 180;
      a.data[i + 2] = 148;
      a.data[i + 3] = 255;
      b.data[i] = 181;
      b.data[i + 1] = 161;
      b.data[i + 2] = 129;
      b.data[i + 3] = 255;
    }
    const pa = path.join(dir, 'step-a.png');
    const pb = path.join(dir, 'step-b.png');
    writeFileSync(pa, PNG.sync.write(a));
    writeFileSync(pb, PNG.sync.write(b));
    const s = computeDiff(pa, pb);
    expect(s.diffPixels).toBe(0);
    expect(s.meanAbsChannelDelta).toBeCloseTo(19, 5);
    expect(evaluateBaseline(s, BASELINES['open-ground']).ok).toBe(false);
    // And `changedPixels` counts EVERY one of them, because it has no
    // threshold at all. This is the property the tone-collapse ratio stands on:
    // it compares two FOOTPRINTS, and a mark that differs from its ground by
    // one palette step is part of the footprint. Measured on the real scatter
    // layer the two counts differ by more than 2x (8558 exact against 3498
    // perceptual), so reading the perceptual one there would score a third of
    // the marks as absent on a clean tree.
    expect(s.changedPixels).toBe(400);
  });
});

// ============================================================================
// The reference-free half: the visible-toggle A/B
// ============================================================================
//
// These tests exist because this gate has now shipped one reference-free check
// that could not fail (`groundTextureCheck`, blinded by a texture and passing
// at 0.2330 against a <0.95 budget) and one toggle layer that could not pass
// (`units`, re-shown by the very repaint meant to photograph it missing). Both
// failure modes are silent from the outside: the run is green and the log
// reads like coverage. So the direction of every comparison, and the identity
// of every layer name, is pinned here rather than in a comment.

describe('evaluateLayerCheck', () => {
  const check = {
    layer: 'decor',
    minDiffPixels: 4700,
    minMeanAbsChannelDelta: 0.4,
    rationale: 'test',
  };

  it('fails when hiding the layer changes almost nothing -- the erasure defect', () => {
    // `decor-place.ts`'s `familyFor` -> `return null` erases every decor object
    // on every map, so hiding the (now empty) decor batches changes nothing at
    // all. This is the exact reading that must be red, and the one the retired
    // groundTextureCheck scored as a clean-tree PASS.
    const v = evaluateLayerCheck(summary({ diffPixels: 0, meanAbsChannelDelta: 0 }), check);
    expect(v.ok).toBe(false);
    expect(v.failures.join(' ')).toMatch(/hiding "decor" moved meanAbsChannelDelta 0\.0000 < 0\.4/);
    expect(v.failures).toHaveLength(2);
  });

  it('passes the measured clean-tree signal', () => {
    const v = evaluateLayerCheck(summary({ diffPixels: 14180, meanAbsChannelDelta: 1.2038 }), check);
    expect(v.ok).toBe(true);
    expect(v.failures).toEqual([]);
  });

  it('is a FLOOR, not a ceiling -- an enormous delta passes', () => {
    // The inversion that makes this half of the gate work, and the one a reader
    // tidying `evaluateBaseline` and this function into one shape would break:
    // "the layer contributes far more than expected" is not a finding here.
    const v = evaluateLayerCheck(summary({ diffPixels: 1_000_000, meanAbsChannelDelta: 200 }), check);
    expect(v.ok).toBe(true);
  });

  it('fails on meanAbsChannelDelta alone, with the pixel count well clear', () => {
    // The mirror of `evaluateBaseline`'s first test, for the same measured
    // reason: a palette-quantised layer can move a wide area by one step and
    // leave pixelmatch at zero, so magnitude is the primary metric in both
    // directions.
    const v = evaluateLayerCheck(summary({ diffPixels: 9999, meanAbsChannelDelta: 0.01 }), check);
    expect(v.ok).toBe(false);
    expect(v.failures).toHaveLength(1);
    expect(v.failures[0]).toMatch(/primary floor/);
  });
});

describe('BASELINES layerChecks', () => {
  /** `DEBUG_LAYERS` parsed out of the renderer source as TEXT.
   *
   *  `@lions/tools` does not depend on `@lions/render` and should not start:
   *  this package is the headless half of the project and pulling three.js into
   *  `pnpm test` for one array would be a poor trade. Reading the declaration
   *  is the same technique `textured-building.test.ts` uses to pin a TypeScript
   *  set against a Python one, and it fails loudly if the declaration is
   *  renamed or reshaped rather than silently matching nothing. */
  function debugLayersFromRendererSource(): string[] {
    const src = readFileSync(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        '../../../packages/render/src/three/debug-layers.ts'
      ),
      'utf8'
    );
    const m = /export const DEBUG_LAYERS = \[([^\]]*)\] as const;/.exec(src);
    if (!m) throw new Error('could not find DEBUG_LAYERS in packages/render/src/three/debug-layers.ts');
    return [...m[1].replace(/\/\/.*$/gm, '').matchAll(/'([^']+)'/g)].map((x) => x[1]); // comments stripped: an apostrophe in one shifts the quote pairing
  }

  it('names only layers the renderer can actually toggle', () => {
    // A name the renderer does not know THROWS in the page, which surfaces as a
    // capture failure rather than as a layer that appears to draw nothing --
    // but only once someone runs the browser half. This catches it in
    // `pnpm test`.
    const known = debugLayersFromRendererSource();
    expect(known.length).toBeGreaterThan(0);
    for (const [id, spec] of Object.entries(BASELINES)) {
      for (const check of spec.layerChecks ?? []) {
        expect(known, `scenario "${id}" declares layer "${check.layer}"`).toContain(check.layer);
      }
    }
  });

  it('has a `units` layer, and it only works because the per-frame path consults a flag', () => {
    // This test asserted the OPPOSITE until 2026-09-10, and the measurement it
    // was built on is still true about the obvious implementation:
    // `updateMeshUnits`/`updateVehicleMeshes` assign `root.visible` from fog
    // every frame, so the repaint that should photograph units missing is the
    // call that puts them back -- 76 px / 0.0100 on the `vehicle` scenario,
    // whose subject IS mesh vehicles, against 6922 px / 0.5014 for scatter in
    // the same frame.
    //
    // What changed is the renderer, not the conclusion: `unitsDebugHidden`
    // (`ThreeRenderer.ts`) is a flag those two writes consult, which takes the
    // same toggle to 23149 px / 2.0236. Pinning the FLAG here, not just the
    // layer name, is the point -- a `units` entry in `DEBUG_LAYERS` without it
    // would be a check that reads 76 px and fails on a healthy tree.
    expect(debugLayersFromRendererSource()).toContain('units');
    const renderer = readFileSync(
      path.resolve(
        path.dirname(fileURLToPath(import.meta.url)),
        '../../../packages/render/src/three/ThreeRenderer.ts'
      ),
      'utf8'
    );
    expect(renderer, 'the per-frame visibility writes must consult unitsDebugHidden').toContain(
      // GH-681: `unitIsDrawn` is `unitIsObserved` plus the earth (a buried
      // unit has no body); the flag is still consulted first.
      '!this.unitsDebugHidden && unitIsDrawn('
    );
  });

  it('gives every gated scenario either a reference-free check or a stated reason to have none', () => {
    // The exit-3 regime in one assertion: with no stored baseline, a scenario
    // with no layer check is CAPTURED and not judged. Two scenarios opt out and
    // both carry a measured reason in their own comment (`vehicle`: the only
    // thing it uniquely frames cannot be toggled; `combat`: the scene does not
    // hold still between two photographs). If a THIRD opts out, that is a
    // decision someone should have to make deliberately.
    const withoutChecks = Object.entries(BASELINES)
      // GH-2053: `fog-floor` judges through `fogFloor` (the never-seen floor check), not a layer toggle, and that is a reference-free check too.
      .filter(([, spec]) => (spec.layerChecks ?? []).length === 0 && spec.fogFloor === undefined)
      .map(([id]) => id);
    // `vehicle` left this list on 2026-09-10 when `units` became measurable.
    // `combat` remains: its scene does not hold still between two photographs
    // (two screenshots with NO repaint between them differ by 10,989 px, then
    // 22,215), so no toggle there can be told from the frame moving.
    // `dusk` (ground plan 2, Task 11) joined it deliberately: it is
    // report-only from birth (spec §3.6), not a scene where a toggle failed to
    // separate signal from noise -- there is no defect class for a floor to
    // catch on a preset that is pinned by unit tests and judged by eye.
    expect(withoutChecks.sort()).toEqual(['combat', 'dusk']);
  });

  it('covers all three maps the gate looks at, for scatter, decor and ground albedo alike', () => {
    // Coverage stated as a fact rather than assumed from the table's shape: the
    // decor erase that walked past the old self-check has to fail on more than
    // one map, and the scatter defect has to be visible somewhere other than
    // the crop it was first found in.
    const byLayer = new Map<string, string[]>();
    for (const [id, spec] of Object.entries(BASELINES)) {
      for (const check of spec.layerChecks ?? []) {
        byLayer.set(check.layer, [...(byLayer.get(check.layer) ?? []), id]);
      }
    }
    // GH-3187: `relief` no longer declares scatter. Its map's calm ground leaves almost no grain mesh in the frame (134 px
    // against a floor of 1375), and the floor was not lowered to fit. Scatter still has three maps: `quiet` and
    // `open-ground` are arid, `aftermath` is the highland's.
    expect(byLayer.get('scatter')?.sort()).toEqual(['aftermath', 'open-ground', 'quiet']);
    expect(byLayer.get('decor')?.sort()).toEqual(['open-ground', 'quiet', 'relief']);
    expect(byLayer.get('ground-albedo')?.sort()).toEqual(['open-ground', 'quiet', 'relief']);
    // Only two scenarios frame a building at all; `open-ground` and `relief`
    // read a literal 0 for it and must not declare it.
    expect(byLayer.get('buildings')).toEqual(['quiet']);
    // Shell upgrade Phase 0 Task 9. The vignette is visible in every framing
    // and the skirt in every framing whose viewport reaches past the map
    // edge; both are declared on the two whole-frame scenarios with a
    // bit-zero repaint control, on two different maps. `open-ground` declares
    // neither: its crop is region-scoped to mid-map ground, where hiding the
    // skirt moves a literal 0 px / 0.0000 -- see that scenario's own comment
    // for why the crop was measured and left where it is rather than moved
    // out of the vignette's fall-off.
    expect(byLayer.get('vignette')?.sort()).toEqual(['quiet', 'relief']);
    expect(byLayer.get('skirt')?.sort()).toEqual(['quiet', 'relief']);
    // Ground Task 9, and Task 17's `aftermath` joins both as a second map.
    // The road is now witnessed on `quiet`'s cardinal outskirts crossroads
    // AND `aftermath`'s diagonal qarn_hadid road. The macro field is
    // witnessed only where the pure `buildMacroField` predicts mean |m| >= 0.2
    // over the crop (F-18): quiet 0.253, open-ground 0.381 and aftermath
    // 0.2130 (0.2645 before the fix wave's reframe) clear it, relief (0.181) does not and must not declare it -- see
    // that scenario's own comment.
    expect(byLayer.get('roads')?.sort()).toEqual(['aftermath', 'quiet']);
    expect(byLayer.get('macro')?.sort()).toEqual(['aftermath', 'open-ground', 'quiet']);
    // Task 17 (D4): the two decal pools draw nowhere else in the gate, so
    // `aftermath` is their only witness.
    expect(byLayer.get('decals')).toEqual(['aftermath']);
    // Plan 3 Task 8 (GH-238 K8): the merged vehicle kit draws in no other
    // gated frame -- the sandbox force boots with an empty brigade account
    // everywhere but under `&kit` -- so `kitted` is its only witness.
    expect(byLayer.get('kit')).toEqual(['kitted']);
    // GH-705 Task 6: the per-role surface pass moves only frames that carry
    // lit unit bodies at a readable size.
    expect(byLayer.get('unit-surface')?.sort()).toEqual(['kitted', 'vehicle']);
    // GH-1361 slice 1: the sun glint lives on lit gun metal at a readable size, so the same two frames witness it.
    // Slice 2: the same layer hides the glint on the water's ripple rings, which only the one rain map shows.
    expect(byLayer.get('glint')?.sort()).toEqual(['kitted', 'vehicle', 'wetland']);
    // Ruling D9: the four rain layers had no gated frame before `wetland`.
    for (const layer of ['wet', 'marsh', 'ripples', 'rain']) expect(byLayer.get(layer), layer).toEqual(['wetland']);
  });

  it('sets every floor strictly below the signal it was measured from, on both metrics', () => {
    // The measured clean-tree deltas, identical across 5 consecutive full-gate
    // runs (macOS SwiftShader, frame loop frozen). Written out here so the
    // arithmetic behind "a third of the signal" is checkable without a browser,
    // and so a floor edited upward past its own measurement is caught in
    // `pnpm test` rather than by a red gate nobody can explain.
    //
    // RE-MEASURED 2026-09-15 on the lit renderer with the sun as a SIDE light
    // (Task 16: `SUN_DIRECTION` (-0.406, 0.819, 0.406), the rig azimuth 135 =
    // the camera's LEFT), 5 consecutive full-gate runs. Both earlier readings
    // -- the front-lit sun of 2026-09-14 and the pre-lit renderer -- are quoted
    // in each `rationale` in `baseline.ts`, so the direction of both moves is
    // on the record.
    //
    // The pattern worth knowing before reading a number here as noise: the
    // azimuth flip moved every check that frames a VERTICAL FACE or a caster's
    // ground shadow (quiet/buildings +77% px, relief/decor +16%, vehicle/units
    // +8%, quiet/decor +10% on magnitude) and left every check on flat ground
    // almost exactly where it was (open-ground/scatter, the same 3615 px;
    // relief/scatter +1%; both `ground-albedo` crops). The sun's Y component
    // did not change, so lit ground did not change.
    const MEASURED: Record<string, Record<string, { px: number; mean: number }>> = {
      'halam-backdrop': {
        // GH-2667: linux-x64-swiftshader, visual-scenes (2), bit-identical: ci.yml run 50131380431 job 154579389631 (dev 5433a1c12),
        // run 50158524347 job 154675015032 (dev a69318f8f) and run 50126730619 job 154563036730 (a PR merge ref); four more PR runs read the same.
        backdrop: { px: 230860, mean: 8.1488 },
      },
      wetland: {
        // GH-1361 slice 2, 23 Dec 2026: relief-read-signal.ts --scenario=wetland, 3 fresh-page runs on linux SwiftShader, bit-identical.
        glint: { px: 391, mean: 0.0317 },
        wet: { px: 1309, mean: 0.6091 },
        marsh: { px: 887, mean: 0.4191 },
        ripples: { px: 373, mean: 0.0324 },
        rain: { px: 12103, mean: 0.6885 },
      },
      'soft-smoke': {
        // GH-1873: ci.yml run 46055616289 attempts 1-2 and run 46059436724 attempt 2, linux-x64-swiftshader, world view, bit-identical.
        'soft-depth': { px: 2641, mean: 0.229 },
      },
      quiet: {
        // L1 (GH-943), 2 Nov 2026: relief-read-signal.ts --layers=environment, 3 fresh-page runs, bit-identical.
        environment: { px: 69, mean: 0.8959 },
        // GH-2053 (7 Dec 2026): under the never-seen floor, ci.yml run 47682769887 attempts 1-3, bit-identical. Was 2105 / 0.4032.
        scatter: { px: 486, mean: 0.1319 },
        // Ground plan 2, Task 11, 2026-09-28: re-measured once, 3 runs,
        // bit-identical -- more than double the 10505/0.7573 this floor was
        // last set from, after Tasks 5 (props)/7 (sway)/9 (haze) each landed
        // a shadow/lit interaction that hiding decor now also clears.
        decor: { px: 21823, mean: 1.3264 },
        'ground-albedo': { px: 51, mean: 1.0316 },
        buildings: { px: 216469, mean: 10.6308 },
        // Shell upgrade Phase 0 Task 9, 2026-09-17, 3 consecutive full-gate
        // runs, bit-identical across all three (see `SHELL_P0` in
        // `baseline.ts`), each one watched going red at 0 px / 0.0000 with
        // the layer erased rather than merely toggled.
        vignette: { px: 20583, mean: 2.192 },
        skirt: { px: 21455, mean: 0.8442 },
        // Ground Task 9, 2026-09-25, 3 consecutive full-gate runs,
        // bit-identical (`GROUND_T9` in `baseline.ts`). `macro`'s 6 px is
        // sub-threshold, so its pixel floor is 0 and the magnitude carries it.
        roads: { px: 187, mean: 0.468 },
        macro: { px: 6, mean: 0.4798 },
        // Ground plan 2, Task 5, 2026-09-27: the prop batch, 3 runs,
        // bit-identical; 18 props in frame. Re-measured 2026-09-28 after
        // density 0.75 and the lighter tyre (the lead's answers), and again
        // after the gunmetal rubber (Task 7, carried item).
        props: { px: 2302, mean: 0.1397 },
        // Ground plan 2, Task 7, 2026-09-28: `uSwayAmp` to 0 at tick 200,
        // 3 runs, bit-identical.
        wind: { px: 1218, mean: 0.0853 },
        // Ground plan 2, Task 9, 2026-09-28: `uHazeAmp` to 0, 3 runs, bit-identical.
        haze: { px: 2959, mean: 0.7545 },
      },
      'open-ground': {
        // L1: as above. 4 px is under SUB_THRESHOLD_PX; the magnitude floor carries it.
        environment: { px: 4, mean: 0.0814 },
        scatter: { px: 3615, mean: 1.6088 },
        // Ground plan 2, Task 11, 2026-09-28: re-measured once, 3 runs,
        // bit-identical -- up 12.6%/10.9% from the 1025/0.646 this floor was
        // last set from, the same Tasks 5/7/9 growth as `quiet`'s decor check.
        decor: { px: 1154, mean: 0.7165 },
        'ground-albedo': { px: 470, mean: 2.6616 },
        // Ground Task 9, as above: 0 px, the whole contribution sub-threshold.
        macro: { px: 0, mean: 0.8773 },
      },
      relief: {
        // GH-1226 S7 (see the note above `ragdoll`): the smaller of the two node readings.
        'height-blend': { px: 23572, mean: 1.12 },
        // L1: as above.
        environment: { px: 12848, mean: 1.2654 },
        // Ground plan 2, Task 9, 2026-09-28: 4 px is sub-threshold -- the far
        // ramp is smooth -- so the pixel floor is 0 and the magnitude carries it.
        haze: { px: 4, mean: 0.3875 },
        // No scatter row: the check left this scenario with GH-3187 (see `baseline.ts`).
        decor: { px: 52587, mean: 4.7771 },
        'ground-albedo': { px: 8, mean: 1.9043 },
        vignette: { px: 59402, mean: 3.4137 },
        // G5 (`skirtRing`, 2026-09-25): region-scoped to `{x:0,y:0,w:260,
        // h:140}`, the frame corner the ring draws in on this corridor-zoomed
        // framing -- see `baseline.ts`'s rationale for the controller ruling
        // and why (the fix's whole-frame reading, 2705 px / 0.0880, falls
        // BELOW the old whole-frame floor of 1100 px / 0.095; scoping the
        // region rather than lowering that floor keeps the check's
        // sensitivity where the layer actually draws). This was `3403 px /
        // 0.2858` against the OLD one-rectangle skirt, whole-frame.
        skirt: { px: 2705, mean: 3.0455 },
        // Relief read, 2026-10-15: tools/src/perf/relief-read-signal.ts (the
        // gate's own capture), 3 fresh-page runs, bit-identical. Both layers'
        // contributions are sub-threshold here: magnitude floors alone.
        'slope-light': { px: 0, mean: 0.0555 },
        'height-contours': { px: 0, mean: 0.4817 },
        // Crown summits, 2026-10-15: the same tool with --layers=crown, in the
        // crown's minimap box, 3 fresh-page runs, bit-identical.
        crown: { px: 80, mean: 4.4339 },
      },
      // Ground fix wave (I-2), 2026-09-25: `aftermath` reframed off the
      // sandbox force (zoom 2.2, no drone). 23 consecutive fresh-process
      // full-gate runs, BIT-IDENTICAL on every check (`GROUND_T17` in
      // `baseline.ts`); Task 17's <1% spread was the force's animating units
      // and live fight, now out of frame.
      aftermath: {
        'height-blend': { px: 153643, mean: 8.4311 },
        decals: { px: 124019, mean: 6.2238 },
        // GH-2056: relief-read-signal.ts --layers=ground-wear, 3 fresh-page runs, bit-identical (SwiftShader; CI re-measures at the bless).
        'ground-wear': { px: 3469, mean: 0.369 },
        roads: { px: 1453, mean: 0.4848 },
        // 3 px is under SUB_THRESHOLD_PX -- the pixel floor is 0 below.
        macro: { px: 3, mean: 0.7082 },
        scatter: { px: 6193, mean: 0.7816 },
        // Ground plan 2, Task 5, 2026-09-27: one wrecked car in frame, 3 runs,
        // bit-identical.
        props: { px: 5351, mean: 0.4518 },
        // Relief read, 2026-10-15: the same tool, 3 fresh-page runs, bit-identical.
        'slope-light': { px: 9, mean: 1.4944 },
        'height-contours': { px: 3, mean: 0.3962 },
        crown: { px: 61, mean: 2.1612 },
        // Crater rims (Defilade Task 5), 2026-10-23: relief-read-signal.ts
        // --layers=crater-rims, 3 fresh-page runs, bit-identical.
        'crater-rims': { px: 10133, mean: 0.615 },
        environment: { px: 17317, mean: 2.3523 },
      },
      // The LOW end of the measured range (29622-29624 px / 2.9600-2.9620 over
      // 5 runs), so "floor is a third of the signal" is checked against the
      // weakest reading rather than the flattering one.
      vehicle: {
        // GH-943 P2 (T5), 8 Nov 2026: ci.yml `visual` runs 42456785749 and 42473526531 (SwiftShader), bit-identical.
        'selection-ring': { px: 4104, mean: 0.1775 },
        // GH-943 P3 (T5) Step A, 9 Nov 2026: ci.yml run 42584225531 attempts 1-3 (SwiftShader), bit-identical.
        outline: { px: 306, mean: 0.0142 },
        units: { px: 29622, mean: 2.96 },
        // L1 (GH-943), 2 Nov 2026: relief-read-signal.ts --layers=environment, 3 fresh-page runs, bit-identical.
        environment: { px: 1074, mean: 0.4642 },
        // GH-705 Task 6, 2026-10-23: relief-read-signal.ts --layers=unit-surface,
        // 3 fresh-page runs, bit-identical.
        'unit-surface': { px: 43, mean: 0.0202 },
        // GH-1361 slice 1, 16 Nov 2026: relief-read-signal.ts --layers=glint, 3 fresh-page runs, bit-identical (SwiftShader).
        // GH-2158 (PR 2163), 9 Dec 2026: re-measured after the barrel tier's deliberate cut (gain 0.45), the same tool, 3 fresh-page runs,
        // bit-identical, SwiftShader; equal to ci.yml's red run. Was 552 / 0.0869.
        glint: { px: 154, mean: 0.028 },
        // GH-1361: the positive bloom floor, hiding bloom with the glint ON; the same tool, 3 fresh-page runs, bit-identical (SwiftShader).
        // GH-2158 (PR 2163), 9 Dec 2026: re-measured with the glint above; equal to ci.yml's red run. Was 485 / 0.08.
        bloom: { px: 126, mean: 0.0259 },
        // L3 (GH-943), 2 Nov 2026: relief-read-signal.ts --layers=team-mask, 3 fresh-page runs, bit-identical.
        'team-mask': { px: 283, mean: 0.0132 },
        // GH-984 N2, 2026-11-03: `nature:capture --phase=signal`, 3 fresh loads, bit-identical, ANGLE Metal (CI re-measures at the bless).
        // 25 px is sub-threshold: the pixel floor is 0 and the magnitude carries it.
        disturb: { px: 25, mean: 0.0015 },
        // GH-984 N3, 2026-11-04: `nature:capture --phase=signal --layer=wash`, 3 fresh loads, bit-identical, ANGLE Metal (CI re-measures at the bless).
        wash: { px: 15, mean: 0.0008 },
      },
      // Plan 3 Task 8 (GH-238 K8), 2026-10-07: `kit:capture -- --toggle`, the
      // gate's own capture code, 3 fresh loads per layer, bit-identical
      // (`KIT_K8` in `baseline.ts`). `units` carries `vehicle`'s own floor and
      // is checked against THIS frame's reading, which the kit only raises.
      kitted: {
        units: { px: 37565, mean: 3.7734 },
        kit: { px: 6460, mean: 0.4278 },
        'unit-surface': { px: 40, mean: 0.0258 },
        // GH-1361 slice 1, 16 Nov 2026: the same tool, 3 fresh-page runs, bit-identical.
        // GH-2158 (PR 2163), 9 Dec 2026: re-measured with `vehicle`'s glint, the same tool, 3 fresh-page runs, bit-identical. Was 117 / 0.0463.
        glint: { px: 147, mean: 0.0279 },
        environment: { px: 1542, mean: 0.4733 },
        // GH-943 P3 (T5) Step A, 9 Nov 2026: ci.yml run 42584225531 attempts 1-3 (SwiftShader), bit-identical.
        outline: { px: 306, mean: 0.0142 },
        // GH-2170: the POSITIVE bloom question (glint on). PR 2163's re-derivation on RL Old Mac, SwiftShader, 3 bit-identical runs.
        // NOT a CI reading: the check is REPORT-ONLY until three CI readings replace this and set its floor.
        bloom: { px: 127, mean: 0.0267 },
      },
      // L2 (GH-943), 2 Nov 2026: relief-read-signal.ts --scenario=graded --layers=grade,units,environment, 3 fresh-page runs, bit-identical.
      graded: {
        grade: { px: 186, mean: 5.0668 },
        units: { px: 50100, mean: 1.8734 },
        environment: { px: 192, mean: 0.3496 },
        // GH-943 P3 (T5) Step A, 9 Nov 2026: ci.yml run 42584225531 attempts 1-3 (SwiftShader), bit-identical.
        outline: { px: 306, mean: 0.0124 },
      },
      // L1 (GH-943), 2 Nov 2026: relief-read-signal.ts --layers=environment,fog,haze,units on `fogged`, 3 fresh-page runs, bit-identical.
      fogged: {
        environment: { px: 253, mean: 0.3295 },
        fog: { px: 350407, mean: 29.3152 },
        haze: { px: 285, mean: 0.9784 },
        units: { px: 9036, mean: 0.6724 },
      },
      // GH-1197 P5, 11 Nov 2026: ci.yml `visual` runs 42964829598, 42984171949, 43010354828 (SwiftShader), bit-identical.
      rubble: {
        debris: { px: 9993, mean: 0.4669 },
      },
      // GH-1223 slice 1, 11 Nov 2026: ci.yml `visual-backends (webgl2)` runs 42924511919, 42965034375, 43017132029 (the smaller; SwiftShader read 3309 / 0.1699).
      ragdoll: {
        ragdolls: { px: 3254, mean: 0.1654 },
      },
      // GH-1226 S7: PR 1943's ci.yml `visual-backends` webgl2 and webgpu arms, linux-x64-swiftshader: the SMALLEST of the node readings (webgpu: relief 23581 / 1.1200 is
      // beaten by webgl2's 23572 px; webgl2 aftermath 153879 / 8.4454 by webgpu's 8.4311 / 153643). The legacy and node ZERO checks have no floor to derive.
    };
    /** Below this many pixels a count is not a measurement you can take a
     *  third of, and `LayerCheckSpec` says so: `minDiffPixels` "is
     *  deliberately 0 for a layer whose contribution is entirely
     *  sub-threshold". Two entries are there since the relight -- quiet and
     *  relief's `ground-albedo`, at 51 px and 8 px -- because the albedo is a
     *  ratio field and one sun spreads its removal under pixelmatch's 0.1
     *  threshold almost everywhere while moving the MAGNITUDE by 1.03 and
     *  1.90. Those two checks are carried by the magnitude floor alone, which
     *  is still asserted non-zero below, and total erasure still fails them
     *  (the last assertion in this loop). */
    const SUB_THRESHOLD_PX = 100;
    /** Checks that ship before any CI reading exists (GH-1197 P5's `rubble` and GH-1223's `ragdoll` scenarios): their
     *  floors are INFINITE, so they fail until the first three CI readings are written into `MEASURED` and the floors
     *  are derived from them --
     *  never a check that passes on nothing. Listed by hand: leaving this list is a deliberate edit. */
    const PENDING = new Set<string>([
      // GH-2667: 'halam-backdrop/backdrop' left this list when its three CI readings went into `MEASURED`.
    ]);
    for (const [id, spec] of Object.entries(BASELINES)) {
      for (const check of spec.layerChecks ?? []) {
        // GH-943 P1 (T5): a `zero` check has no floor to derive from a signal; it has its own test below.
        if (check.kind === 'zero') continue;
        if (PENDING.has(`${id}/${check.layer}`)) {
          expect(MEASURED[id]?.[check.layer], `${id}/${check.layer} is measured: derive its floors and leave PENDING`).toBeUndefined();
          expect(check.minDiffPixels).toBe(Number.POSITIVE_INFINITY);
          expect(check.minMeanAbsChannelDelta).toBe(Number.POSITIVE_INFINITY);
          expect(evaluateLayerCheck(summary({ diffPixels: 1e9, meanAbsChannelDelta: 255 }), check).ok).toBe(false);
          continue;
        }
        const m = MEASURED[id]?.[check.layer];
        expect(m, `no measurement recorded for ${id}/${check.layer}`).toBeDefined();
        if (!m) continue;
        // A third of the signal, with the rounding always downward.
        expect(check.minDiffPixels).toBeLessThanOrEqual(m.px / 3);
        expect(check.minMeanAbsChannelDelta).toBeLessThanOrEqual(m.mean / 3);
        // And not zero: a floor of 0 is a check that cannot fail, which is the
        // failure mode this whole file is a reaction to. The magnitude floor is
        // the primary metric and is never allowed to be 0; the pixel floor may
        // be, and only for a layer whose measured pixel footprint is itself
        // sub-threshold -- see `SUB_THRESHOLD_PX`.
        expect(check.minMeanAbsChannelDelta).toBeGreaterThan(0);
        if (m.px >= SUB_THRESHOLD_PX) expect(check.minDiffPixels).toBeGreaterThan(0);
        else expect(check.minDiffPixels).toBe(0);
        // The clean-tree signal passes, and a total erasure does not.
        expect(evaluateLayerCheck(summary({ diffPixels: m.px, meanAbsChannelDelta: m.mean }), check).ok).toBe(true);
        expect(evaluateLayerCheck(summary({ diffPixels: 0, meanAbsChannelDelta: 0 }), check).ok).toBe(false);
      }
    }
  });
});

describe('the `quiet` scatter self-check under the never-seen floor (GH-2053)', () => {
  const spec = BASELINES.quiet.layerChecks?.find((c) => c.layer === 'scatter');
  // Literals: the three CI readings of 7 Dec 2026 (bit-identical), and the floors a third of them gives. The oracle imports nothing it checks.
  it('passes the reading under the floor and fails when the scatter layer is gone', () => {
    expect(spec).toBeDefined();
    if (spec === undefined) return;
    expect(spec.minDiffPixels).toBe(162);
    expect(spec.minMeanAbsChannelDelta).toBe(0.0439);
    expect(evaluateLayerCheck(summary({ diffPixels: 486, meanAbsChannelDelta: 0.1319 }), spec).ok).toBe(true);
    // The layer removed (or its draw erased): hiding it moves nothing. This is the red the check exists for.
    const gone = evaluateLayerCheck(summary({ diffPixels: 0, meanAbsChannelDelta: 0 }), spec);
    expect(gone.ok).toBe(false);
    expect(gone.failures.join(' ')).toMatch(/hiding "scatter" moved meanAbsChannelDelta 0\.0000 < 0\.0439/);
    // Just under either floor is red too: the floor is not a rounding of nothing.
    expect(evaluateLayerCheck(summary({ diffPixels: 161, meanAbsChannelDelta: 0.1319 }), spec).ok).toBe(false);
    expect(evaluateLayerCheck(summary({ diffPixels: 486, meanAbsChannelDelta: 0.0438 }), spec).ok).toBe(false);
  });
});

describe('the `fogged` scenario (look uplift L1, GH-943)', () => {
  it('sees a double-counted environment: doubling every envMapIntensity moves it past BOTH ceilings', () => {
    // Measured 2 Nov 2026, `tools/src/perf/env-doublecount.ts`: the gate's own capture, 3 fresh loads, bit-identical.
    // A literal, not a recomputation: the oracle must not import what it checks.
    const doubled = { px: 87, mean: 0.3183 };
    const spec = BASELINES.fogged;
    expect(spec).toBeDefined();
    expect(doubled.px).toBeGreaterThan(spec.maxDiffPixels);
    expect(doubled.mean).toBeGreaterThan(spec.maxMeanAbsChannelDelta);
  });

  it('sees the haze fed the UNSCALED lights (review N2): under pixelmatch\'s threshold everywhere, so the magnitude ceiling carries it', () => {
    // Measured 2 Nov 2026, `env-doublecount.ts --mode=haze`: 3 fresh loads, bit-identical. Literal, not recomputed.
    const hazeMismatch = summary({ diffPixels: 0, meanAbsChannelDelta: 0.0681 });
    const spec = BASELINES.fogged;
    expect(hazeMismatch.diffPixels).toBeLessThanOrEqual(spec.maxDiffPixels);
    expect(hazeMismatch.meanAbsChannelDelta).toBeGreaterThan(spec.maxMeanAbsChannelDelta);
    // The gate's own verdict fails it, on the magnitude alone; and the doubled intensity (87 px / 0.3183) fails it too.
    expect(evaluateBaseline(hazeMismatch, spec).ok).toBe(false);
    expect(evaluateBaseline(summary({ diffPixels: 87, meanAbsChannelDelta: 0.3183 }), spec).ok).toBe(false);
    // And a frame that did not move passes: the verdict is not "always red".
    expect(evaluateBaseline(summary({ diffPixels: 0, meanAbsChannelDelta: 0 }), spec).ok).toBe(true);
  });

  it('holds the shroud, the haze and the vehicles it is named for, and the environment on them', () => {
    const layers = (BASELINES.fogged.layerChecks ?? []).filter((c) => c.kind !== 'zero').map((c) => c.layer).sort();
    // GH-943 P3 (T5) Step A: `outline` left this scenario (144 px < 200 on all three CI readings).
    expect(layers).toEqual(['environment', 'fog', 'haze', 'units']);
  });

  it('every gated scenario that holds a unit, building or prop votes the environment', () => {
    for (const id of ['quiet', 'open-ground', 'vehicle', 'kitted', 'fogged', 'relief', 'aftermath']) {
      expect((BASELINES[id].layerChecks ?? []).some((c) => c.layer === 'environment'), id).toBe(true);
    }
  });
});

describe('the `graded` scenario (look uplift L2, GH-943)', () => {
  it('carries the grade layer check, and the vehicles and environment the frame is named for', () => {
    const layers = (BASELINES.graded.layerChecks ?? []).filter((c) => c.kind !== 'zero').map((c) => c.layer).sort();
    // GH-943 P3 (T5) Step A: `outline` while its readings are pending (it stays only if this frame shows an outline).
    expect(layers).toEqual(['environment', 'grade', 'outline', 'units']);
  });

  it('is gated, and under the dusk preset with the grade on by default (no flag names it)', () => {
    expect(BASELINES.graded.gated).not.toBe(false);
    const sc = SCENARIOS.find((s) => s.id === 'graded');
    expect(sc?.sandboxFlags).toEqual(['tod=dusk']);
    expect(sc?.targetTick).toBe(140); // ABSOLUTE
  });

  it('its grade check fails a frame the grade did not move (a disabled grade), and passes the measured signal', () => {
    const check = (BASELINES.graded.layerChecks ?? []).find((c) => c.layer === 'grade');
    expect(check).toBeDefined();
    if (!check) return;
    // Literals, measured 2 Nov 2026 (3 of 3 bit-identical): the signal with the grade on, and the 0 a disabled grade reads.
    expect(evaluateLayerCheck(summary({ diffPixels: 186, meanAbsChannelDelta: 5.0668 }), check).ok).toBe(true);
    // GH-3098: the same frame without the old blue tunnel corridor, which carried 180 of the 188 pixels CI read before it (24 Dec 2026).
    expect(evaluateLayerCheck(summary({ diffPixels: 8, meanAbsChannelDelta: 4.9717 }), check).ok).toBe(true);
    expect(evaluateLayerCheck(summary({ diffPixels: 0, meanAbsChannelDelta: 0 }), check).ok).toBe(false);
  });
});

describe('the repaint control', () => {
  it('is zero on both metrics, because a zero-time repaint was measured bit-identical', () => {
    // Not a band. `quiet`, `open-ground` and `relief` each read a literal 0 px
    // / 0.0000 on 5 consecutive full-gate runs, so there is nothing to leave
    // room for -- and widening it would loosen every layer floor at once, since
    // the toggle diffs attribute their whole delta to the layer on the strength
    // of this number.
    expect(REPAINT_CONTROL_MAX_DIFF_PIXELS).toBe(0);
    expect(REPAINT_CONTROL_MAX_MEAN_DELTA).toBe(0);
  });
});

describe('layerToggleScript', () => {
  it('hides the named layer and repaints with ZERO elapsed presentation time', () => {
    // The `0` is the whole reason the A/B measures the layer and not one frame
    // of animation on top of it. `frame(1, lastFrameMs)` -- what `__lions.step`
    // does -- would advance every particle, mixer and smoke clock between the
    // two photographs.
    const s = layerToggleScript('scatter', false);
    expect(s).toContain("setDebugLayerVisible(\"scatter\", false)");
    expect(s).toContain('frame(1, 0)');
    expect(layerToggleScript('decor', true)).toContain("setDebugLayerVisible(\"decor\", true)");
  });

  it('quotes the layer name, so a name with a quote in it cannot inject script', () => {
    expect(layerToggleScript('a"b', false)).toContain('setDebugLayerVisible("a\\"b", false)');
  });
});

describe('evaluateToneCheck', () => {
  const check = { over: ['ground-albedo', 'macro'], minFootprintRatio: 0.8, rationale: 'test' };

  it('fails the measured scatter no-op on every scenario that declares it', () => {
    // The defect, re-injected into this tree and captured with an EMPTY
    // baseline directory. These are the real readings, and each is the pair of
    // footprints the gate printed: over textured ground, and over the flat
    // palette tone the ground wears when its texture 404s.
    for (const [tex, flat] of [
      [8794, 5212], // quiet
      [8912, 6183], // open-ground
      [23731, 15090], // relief
    ]) {
      const v = evaluateToneCheck(tex, flat, check, 'scatter');
      expect(v.ok, `${tex}/${flat}`).toBe(false);
      expect(v.failures[0]).toMatch(/drawing in its own ground's colour/);
    }
  });

  it('passes the measured clean tree on every scenario that declares it', () => {
    for (const [tex, flat] of [
      [8938, 8318], // quiet
      [8967, 8558], // open-ground
      [23915, 22426], // relief
    ]) {
      expect(evaluateToneCheck(tex, flat, check, 'scatter').ok, `${tex}/${flat}`).toBe(true);
    }
  });

  it('puts its floor in the GAP between the two populations, not on a fitted line', () => {
    // The same standard `tools/building_facing.py`'s FRONT_MARGIN is held to.
    // Clean readings bottom out at 0.9302 (measured on ANGLE/Metal); defective
    // ones top out at 0.6938. A floor anywhere in between is defensible; one
    // outside that range is either blind to the defect or red on a clean tree,
    // and this asserts which side of each the shipped number is on.
    const floors = new Set<number>();
    for (const spec of Object.values(BASELINES)) {
      for (const c of spec.layerChecks ?? []) if (c.toneCheck) floors.add(c.toneCheck.minFootprintRatio);
    }
    expect(floors.size).toBe(1);
    const floor = [...floors][0];
    expect(floor).toBeGreaterThan(0.6938);
    expect(floor).toBeLessThan(0.9302);
  });

  it('refuses to score a layer with no footprint at all, and says which check to read', () => {
    // 0/0 is the plain floor's finding (the layer draws nothing). Reporting it
    // as a ratio of 0 would fail the scenario twice and bury the message that
    // says what actually happened.
    const v = evaluateToneCheck(0, 0, check, 'scatter');
    expect(v.ok).toBe(false);
    expect(v.failures[0]).toMatch(/no footprint over textured ground at all/);
  });

  it('is declared only where the ground is proven textured by its own scenario', () => {
    // The ratio is vacuously 1.0 on ground that carries no texture, so every
    // tone check depends on the same scenario also gating `ground-albedo`. If
    // that pairing is ever broken the tone check silently stops meaning
    // anything -- which is precisely how the check it replaced died.
    for (const [id, spec] of Object.entries(BASELINES)) {
      for (const c of spec.layerChecks ?? []) {
        if (!c.toneCheck) continue;
        const declared = (spec.layerChecks ?? []).map((x) => x.layer);
        expect(c.toneCheck.over, `scenario "${id}"`).toContain('ground-albedo');
        expect(declared, `scenario "${id}"`).toContain('ground-albedo');
      }
    }
  });

  it('flattens to the macro-free palette tone: hides ground-albedo AND macro, and only renderer layers', () => {
    // Scatter marks carry no macro field, so over macro-shaded ground a mark
    // whose colour has collapsed into its tile's tone still differs by the
    // macro factor -- measured: the 671acdb no-op PASSED at 0.9328 / 0.9675
    // on quiet / open-ground with `ground-albedo` alone hidden. And
    // `ground-albedo` must stay macro-free itself (a 404 leaves the macro
    // on), so the backdrop names the two layers rather than one hiding both.
    const known = debugLayersFromRendererSourceForTone();
    for (const [id, spec] of Object.entries(BASELINES)) {
      for (const c of spec.layerChecks ?? []) {
        if (!c.toneCheck) continue;
        expect(c.toneCheck.over, `scenario "${id}"`).toEqual(['ground-albedo', 'macro']);
        for (const layer of c.toneCheck.over) expect(known, `scenario "${id}" over "${layer}"`).toContain(layer);
      }
    }
  });
});

/** `DEBUG_LAYERS` read as TEXT from the renderer source, for the tone-check
 *  backdrop test above -- the same technique `BASELINES layerChecks` uses. */
function debugLayersFromRendererSourceForTone(): string[] {
  const src = readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../packages/render/src/three/debug-layers.ts'),
    'utf8'
  );
  const m = /export const DEBUG_LAYERS = \[([^\]]*)\] as const;/.exec(src);
  if (!m) throw new Error('could not find DEBUG_LAYERS in packages/render/src/three/debug-layers.ts');
  return [...m[1].replace(/\/\/.*$/gm, '').matchAll(/'([^']+)'/g)].map((x) => x[1]); // comments stripped: an apostrophe in one shifts the quote pairing
}


describe('capture precondition: no selection, no hover (GH-186)', () => {
  const run = (r: Record<string, unknown>): void => {
    new Function('window', CAPTURE_PRECONDITION_STATEMENTS)({ __lions: { renderer: r } });
  };
  const clean = { selection: [], hoverEntity: -1, rangeRingPreview: -1, cutawayCount: () => 0 };

  it('passes on a clean renderer, and when rangeRingPreview is absent', () => {
    expect(() => run(clean)).not.toThrow();
    expect(() => run({ selection: [], hoverEntity: -1, cutawayCount: () => 0 })).not.toThrow();
  });
  it('throws a named error for a selection, a hostile hover and a range-ring preview', () => {
    expect(() => run({ ...clean, selection: [3] })).toThrow(/capture precondition violated: renderer.selection/);
    expect(() => run({ ...clean, hoverEntity: 7 })).toThrow(/capture precondition violated: renderer.hoverEntity/);
    expect(() => run({ ...clean, rangeRingPreview: 2 })).toThrow(
      /capture precondition violated: renderer.rangeRingPreview/
    );
  });
  // GH-1225: a building cut by the roof cutaway at capture time is a picture difference, named like the others.
  // Falsify: drop the `cutawayCount` check from CAPTURE_PRECONDITION_STATEMENTS and this goes red.
  it('throws a named error for a building the roof cutaway has cut', () => {
    expect(() => run({ ...clean, cutawayCount: () => 1 })).toThrow(/capture precondition violated: renderer.cutawayCount\(\) is 1/);
  });
  // GH-1225 slice 2: a mission's own visible garrison is cut, so the report-only mission scenario drops ONLY that clause; every
  // sandbox scenario (all the gated ones) keeps it. Falsify: return the full statements for a mission and the first goes red.
  it('a mission scenario tolerates a garrison cut and nothing else; a sandbox scenario tolerates none', () => {
    const runWith = (src: string, r: Record<string, unknown>): void => new Function('window', src)({ __lions: { renderer: r } });
    const mission = capturePreconditionFor({ mission: 'm' });
    expect(() => runWith(mission, { ...clean, cutawayCount: () => 2 })).not.toThrow();
    expect(() => runWith(mission, { ...clean, selection: [3] })).toThrow(/renderer.selection/);
    // The other clauses stay armed for a mission too (PR 1238 review): only the cutaway one is dropped.
    expect(() => runWith(mission, { ...clean, hoverEntity: 7 })).toThrow(/renderer.hoverEntity/);
    expect(() => runWith(mission, { ...clean, rangeRingPreview: 2 })).toThrow(/renderer.rangeRingPreview/);
    expect(() => runWith(capturePreconditionFor({}), { ...clean, cutawayCount: () => 1 })).toThrow(/cutawayCount\(\) is 1/);
    for (const sc of SCENARIOS) if (sc.mission === undefined) expect(captureScript(sc)).toContain(CAPTURE_PRECONDITION_STATEMENTS);
  });
  it('parks the pointer before the final step, for mission scenarios only', () => {
    let missions = 0;
    for (const sc of SCENARIOS) {
      const script = captureScript(sc);
      if (sc.mission !== undefined) {
        missions++;
        const at = script.indexOf(PARK_POINTER_STATEMENTS);
        expect(at).toBeGreaterThan(-1);
        expect(at).toBeLessThan(script.lastIndexOf('.step('));
        expect(at).toBeLessThan(script.indexOf(capturePreconditionFor(sc)));
      } else {
        expect(script).not.toContain(PARK_POINTER_STATEMENTS);
      }
    }
    expect(missions).toBeGreaterThan(0);
  });
  it('is part of every scenario capture script, after the final step', () => {
    for (const sc of SCENARIOS) {
      const script = captureScript(sc);
      const at = script.indexOf(capturePreconditionFor(sc));
      expect(at).toBeGreaterThan(script.lastIndexOf('.step('));
    }
  });
});

describe('capture keeps the alert feed out of shot (repaint drift since #488)', () => {
  /** A just-enough `document`: the statements query one selector, read one id
   *  and append one style. Records what they did rather than faking a DOM. */
  const fakeDocument = (hasFeed: boolean) => {
    const appended: { id: string; textContent: string }[] = [];
    const doc = {
      querySelector: (sel: string) => (hasFeed && sel === '.rl-feed' ? {} : null),
      getElementById: (id: string) => appended.find((s) => s.id === id) ?? null,
      createElement: () => ({ id: '', textContent: '' }),
      head: { appendChild: (el: { id: string; textContent: string }) => void appended.push(el) },
    };
    return { doc, appended };
  };
  const run = (doc: unknown): void => {
    new Function('document', HIDE_ALERT_FEED_STATEMENTS)(doc);
  };

  it('is part of every scenario capture script, before the final step', () => {
    for (const sc of SCENARIOS) {
      const script = captureScript(sc);
      const at = script.indexOf(HIDE_ALERT_FEED_STATEMENTS);
      expect(at, `scenario "${sc.id}"`).toBeGreaterThan(-1);
      expect(at, `scenario "${sc.id}"`).toBeLessThan(script.lastIndexOf('.step('));
    }
  });

  it('hides .rl-feed with a display:none stylesheet, once', () => {
    const { doc, appended } = fakeDocument(true);
    run(doc);
    run(doc);
    expect(appended).toHaveLength(1);
    expect(appended[0].textContent).toMatch(/^\.rl-feed \{ display: none !important; \}$/);
  });

  it('throws by name when the page has no .rl-feed, rather than hiding nothing', () => {
    expect(() => run(fakeDocument(false).doc)).toThrow(/no \.rl-feed in the page/);
  });

  it('names the class the HUD actually gives its feed', () => {
    // Read as TEXT, like `debugLayersFromRendererSourceForTone`: a rename in
    // `ui/hud.ts` must turn this red, not leave the capture hiding nothing.
    const hud = readFileSync(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../packages/app/src/ui/hud.ts'),
      'utf8'
    );
    expect(hud).toMatch(/this\.feed\.className = 'rl-feed';/);
    expect(HIDE_ALERT_FEED_STATEMENTS).toContain(".rl-feed { display: none !important; }");
  });
});

describe('the `bloom` zero check (GH-943 P1 T5)', () => {
  const declared = ['quiet', 'open-ground', 'vehicle', 'kitted', 'fogged', 'graded'];
  it('is declared, once and as a ZERO check, on every gated quiet scenario, and on no other', () => {
    for (const id of Object.keys(BASELINES)) {
      const all = (BASELINES[id].layerChecks ?? []).filter((c) => c.layer === 'bloom');
      // GH-1361: `vehicle` also carries a POSITIVE bloom floor (a dead bloom pass passes every zero check).
      const hits = all.filter((c) => c.kind === 'zero');
      if (declared.includes(id)) {
        expect(hits.length, id).toBe(1);
        // The sun glint is a deliberate HDR point: the zero question is asked with it held hidden.
        expect(hits[0].holdHidden, id).toEqual(['glint']);
        // GH-2170: `kitted` carries a report-only positive one too.
        expect(all.length, id).toBe(id === 'vehicle' || id === 'kitted' ? 2 : 1);
      } else {
        expect(all.length, id).toBe(0);
        // aftermath fires muzzle-flash lights past 1.0 on purpose; combat and dusk are not gated.
        expect(hits.length, id).toBe(0);
      }
    }
  });
  it('fails a frame the bloom moved by one pixel, and passes an unmoved one', () => {
    const check = (BASELINES.quiet.layerChecks ?? []).find((c) => c.layer === 'bloom');
    if (!check) throw new Error('quiet has no bloom check');
    expect(evaluateLayerCheck(summary({}), check).ok).toBe(true);
    expect(evaluateLayerCheck(summary({ changedPixels: 1 }), check).ok).toBe(false);
  });
});

// GH-1226 S7 (design 2026-11-12 sections 6 and 7, gate G7): the height-blend layer checks, one question per arm. Every case is a literal.
describe('the height-blend layer checks (GH-1226 S7)', () => {
  const on = (id: string, arm: GpuArm) => checksForArm(BASELINES[id], arm).filter((c) => c.layer === 'height-blend');
  const rock = ['relief', 'aftermath'];

  it('LEGACY: relief and aftermath each carry exactly one height-blend check, a ZERO check; quiet carries none', () => {
    for (const id of rock) {
      const hits = on(id, 'legacy');
      expect(hits.length, id).toBe(1);
      expect(hits[0].kind, id).toBe('zero');
    }
    expect(on('quiet', 'legacy')).toEqual([]);
  });

  it('NODE arms (webgl2 and webgpu): relief and aftermath carry one FLOOR check each; quiet carries one ZERO check', () => {
    for (const arm of ['webgl2', 'webgpu'] as const) {
      for (const id of rock) {
        const hits = on(id, arm);
        expect(hits.length, `${id} ${arm}`).toBe(1);
        expect(hits[0].kind ?? 'floor', `${id} ${arm}`).toBe('floor');
      }
      const flat = on('quiet', arm);
      expect(flat.length, `quiet ${arm}`).toBe(1);
      expect(flat[0].kind, `quiet ${arm}`).toBe('zero');
    }
  });

  it('no other scenario carries a height-blend check, and a check with no `arms` field runs on every arm (every pre-existing check)', () => {
    for (const id of Object.keys(BASELINES)) {
      if (rock.includes(id) || id === 'quiet') continue;
      expect((BASELINES[id].layerChecks ?? []).filter((c) => c.layer === 'height-blend'), id).toEqual([]);
    }
    const bloom = (BASELINES.quiet.layerChecks ?? []).find((c) => c.layer === 'bloom');
    expect(bloom?.arms).toBeUndefined();
    for (const arm of ['legacy', 'webgl2', 'webgpu'] as const) expect(checksForArm(BASELINES.quiet, arm).some((c) => c.layer === 'bloom'), arm).toBe(true);
  });

  it('checksForArm drops a check whose `arms` does not name the arm, and keeps the rest in order', () => {
    const mk = (layer: string, arms?: readonly GpuArm[]) => ({ layer, minMeanAbsChannelDelta: 1, minDiffPixels: 1, rationale: 't', ...(arms === undefined ? {} : { arms }) });
    const spec = { ...BASELINES.quiet, layerChecks: [mk('a'), mk('b', ['legacy']), mk('c', ['webgl2', 'webgpu']), mk('d', ['webgpu'])] };
    expect(checksForArm(spec, 'legacy').map((c) => c.layer)).toEqual(['a', 'b']);
    expect(checksForArm(spec, 'webgl2').map((c) => c.layer)).toEqual(['a', 'c']);
    expect(checksForArm(spec, 'webgpu').map((c) => c.layer)).toEqual(['a', 'c', 'd']);
  });

  it('the legacy ZERO check fails on a single moved pixel and passes on none (G7, legacy arm)', () => {
    const check = on('relief', 'legacy')[0];
    expect(evaluateLayerCheck(summary({}), check).ok).toBe(true);
    expect(evaluateLayerCheck(summary({ changedPixels: 1 }), check).ok).toBe(false);
    expect(evaluateLayerCheck(summary({ meanAbsChannelDelta: 0.0001 }), check).ok).toBe(false);
  });

  it('the node FLOOR checks fail a layer that moves nothing and pass the CI readings (G7, node floor: tones equal to the base moves 0)', () => {
    // Literals: the smaller CI reading per scenario (see `MEASURED`) and the floors a third below it.
    const read = { relief: { diffPixels: 23572, meanAbsChannelDelta: 1.12 }, aftermath: { diffPixels: 153643, meanAbsChannelDelta: 8.4311 } };
    const floor = { relief: { px: 7857, mean: 0.37 }, aftermath: { px: 51214, mean: 2.81 } };
    for (const id of rock) {
      for (const arm of ['webgl2', 'webgpu'] as const) {
        const check = on(id, arm)[0];
        expect(check.minDiffPixels, `${id} ${arm}`).toBe(floor[id as 'relief' | 'aftermath'].px);
        expect(check.minMeanAbsChannelDelta, `${id} ${arm}`).toBe(floor[id as 'relief' | 'aftermath'].mean);
        expect(evaluateLayerCheck(summary({}), check).ok, `${id} ${arm}: nothing moved`).toBe(false);
        expect(evaluateLayerCheck(summary(read[id as 'relief' | 'aftermath']), check).ok, `${id} ${arm}: the CI reading`).toBe(true);
        // Just under a floor on either metric fails it: it cannot be satisfied by one metric alone.
        expect(evaluateLayerCheck(summary({ diffPixels: floor[id as 'relief' | 'aftermath'].px - 1, meanAbsChannelDelta: 255 }), check).ok, `${id} ${arm}: pixels under`).toBe(false);
        expect(evaluateLayerCheck(summary({ diffPixels: 1e9, meanAbsChannelDelta: floor[id as 'relief' | 'aftermath'].mean - 0.01 }), check).ok, `${id} ${arm}: mean under`).toBe(false);
      }
    }
  });

  it('the node ZERO check on quiet fails a layer that moves a pixel (G7, node zero: the texture edge without its eRaw factor)', () => {
    const check = on('quiet', 'webgl2')[0];
    expect(evaluateLayerCheck(summary({}), check).ok).toBe(true);
    expect(evaluateLayerCheck(summary({ changedPixels: 3 }), check).ok).toBe(false);
  });
});


// GH-2170: a REPORT-ONLY layer check is measured and printed on every run and votes on nothing, so a floor can wait for three CI
// readings without a gated scenario going red on a guess. Leaving this list is a deliberate edit: the check then gates.
describe('report-only layer checks (GH-2170)', () => {
  const REPORT_ONLY = new Set<string>(['kitted/bloom', 'halam-backdrop/backdrop']);
  const positiveKittedBloom = () => (BASELINES.kitted.layerChecks ?? []).find((c) => c.layer === 'bloom' && c.kind !== 'zero');
  it('only the checks listed here are report-only, and each says what ends it', () => {
    const found: string[] = [];
    for (const [id, spec] of Object.entries(BASELINES)) {
      for (const c of spec.layerChecks ?? []) if (c.reportOnly !== undefined) found.push(`${id}/${c.layer}`);
    }
    expect(new Set(found)).toEqual(REPORT_ONLY);
    for (const [id, spec] of Object.entries(BASELINES)) {
      for (const c of spec.layerChecks ?? []) if (c.reportOnly !== undefined) expect(c.reportOnly, `${id}/${c.layer}`).toMatch(/three CI readings/);
    }
  });
  it('`kitted` asks the positive bloom question with the glint ON, at a provisional floor a third of RL Old Mac\'s 127 px / 0.0267', () => {
    const c = positiveKittedBloom();
    expect(c).toBeDefined();
    expect(c?.holdHidden).toBeUndefined();
    expect([c?.minDiffPixels, c?.minMeanAbsChannelDelta]).toEqual([42, 0.0089]);
  });
  it('a report-only verdict carries its failures but none of them vote; a gated one votes them all', () => {
    const c = positiveKittedBloom();
    if (!c) throw new Error('kitted has no positive bloom check');
    const dead = evaluateLayerCheck(summary({ diffPixels: 0, meanAbsChannelDelta: 0 }), c);
    expect(dead.gated).toBe(false);
    expect(dead.ok).toBe(false);
    expect(dead.failures.length).toBeGreaterThan(0);
    expect(votingFailures(dead)).toEqual([]);
    expect(layerVerdictWord(dead)).toBe('REPORT-ONLY (would FAIL; votes on nothing)');
    const live = evaluateLayerCheck(summary({ diffPixels: 127, meanAbsChannelDelta: 0.0267 }), c);
    expect(layerVerdictWord(live)).toBe('REPORT-ONLY (would PASS; votes on nothing)');
    const gated = { ...c, reportOnly: undefined };
    const voted = evaluateLayerCheck(summary({ diffPixels: 0, meanAbsChannelDelta: 0 }), gated);
    expect(voted.gated).toBe(true);
    expect(votingFailures(voted)).toEqual(voted.failures);
    expect(votingFailures(voted).length).toBeGreaterThan(0);
    expect(layerVerdictWord(voted)).toBe('FAIL');
  });
  it('the gate script votes a layer check only through `votingFailures` (read as text: the script runs a browser)', () => {
    const gate = readFileSync(fileURLToPath(new URL('../ci/three-baseline-gate.ts', import.meta.url)), 'utf8');
    expect(gate).toContain('for (const f of votingFailures(verdict)) failures.push(f);');
    expect(gate).toContain('-> ${layerVerdictWord(verdict)} ');
    // The one other verdict PUSHED into the run's failures is the fog floor's own, which has no report-only form.
    expect(gate.match(/for \(const f of verdict\.failures\) failures\.push\(f\);/g)).toHaveLength(1);
    expect(gate).toContain('const verdict = evaluateFogFloor(reading, spec.fogFloor);');
    expect(gate).toContain('checks.length - reportOnly + toneChecks');
  });
  it('the `vehicle` bloom rationale no longer says `kitted` carries none', () => {
    const v = (BASELINES.vehicle.layerChecks ?? []).find((c) => c.layer === 'bloom' && c.kind !== 'zero');
    expect(v?.rationale).not.toMatch(/carries none/);
    expect(v?.rationale).toMatch(/GH-2170/);
  });
});
