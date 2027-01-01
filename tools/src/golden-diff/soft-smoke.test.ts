// GH-1400: the `soft-smoke` scenario, the soft-particle G-visual witness. The pure, Node-only half (no browser, no capture),
// in the shape of `ragdoll.test.ts`: the framing is `aftermath`'s own, the URL is what the app parses with nothing it would
// warn about, the orders refuse a frame with nothing to fade, and the BASELINES entry votes the `soft-depth` layer on the
// world view only.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { unknownParams } from '../../../packages/app/src/sandbox-help';
import { QARN_CLEAR, AFTERMATH_SCENARIO, SCENARIOS, SOFT_SMOKE_HOT_FRAMES, SOFT_SMOKE_HOT_TILE, SOFT_SMOKE_SCENARIO, threeUrl } from './capture-protocol';
import { BASELINES, isGated } from './baseline';
import { munitionRow, withClassColumn } from '../../../packages/render/src/three/munitions';
import type { FlipbookLayerSpec } from '../../../packages/render/src/vfx/emitters';

/** The blessed grenade (GH-1962): a column of 1.6 t, which is a top rise speed of 1.17 t/s at 3 s (flipbook-fx's smoke model), and a
 *  sideways speed of half of that. Literals, not read from the module under test. */
const WITNESS_MAX_COLUMN_TILES = 1.6;
const WITNESS_MAX_SPREAD = 0.5;
const WITNESS_MAX_RISE = 1.17;
const WITNESS_MAX_RADIAL = 0.59;

describe('the soft-smoke scenario', () => {
  it("is aftermath's own map, camera, zoom and tick, without &decals", () => {
    expect(SOFT_SMOKE_SCENARIO.sandboxMap).toBe(AFTERMATH_SCENARIO.sandboxMap);
    expect(SOFT_SMOKE_SCENARIO.cameraTile).toEqual(AFTERMATH_SCENARIO.cameraTile);
    expect(SOFT_SMOKE_SCENARIO.zoom).toBe(AFTERMATH_SCENARIO.zoom);
    expect(SOFT_SMOKE_SCENARIO.targetTick).toBe(AFTERMATH_SCENARIO.targetTick);
    const url = new URL(threeUrl(5195, SOFT_SMOKE_SCENARIO));
    expect(url.searchParams.get('sandbox')).toBe('qarn_hadid');
    expect(url.searchParams.has('decals')).toBe(false);
    expect(unknownParams(url.searchParams)).toEqual([]);
  });

  it('lands six grenades at the capture tick, ages them on a fixed frame, waits for the GPU, and refuses a frame with nothing to fade', () => {
    const o = SOFT_SMOKE_SCENARIO.orders;
    // GH-3054: the fog is lifted first, then the scene steps to the capture tick, then the grenades land.
    expect(o?.atTick).toBe(QARN_CLEAR.atTick);
    expect(o?.commands.slice(0, QARN_CLEAR.commands.length)).toEqual(QARN_CLEAR.commands);
    expect(o?.commands[3]).toBe(`window.__lions.step(${SOFT_SMOKE_SCENARIO.targetTick} - window.__lions.sim.tickCount);`);
    expect(o?.commands).toHaveLength(5);
    const js = o?.commands[4] ?? '';
    expect(js).toContain("spawnShellLandingAt('grenade'");
    // GH-1873: six, not twelve (twelve cost CI's SwiftShader about 150 s a capture).
    expect(js).toContain('i < 6');
    expect(js).toContain('r.frame(1, 16)');
    // GH-1873: the setup waits for the GPU itself (a 1x1 readback after the frames), so its cost can never land on the screenshot.
    expect(js.indexOf('gl.readPixels(0, 0, 1, 1')).toBeGreaterThan(js.indexOf('r.frame(1, 16)'));
    expect(js).toMatch(/liveCount > 0\)\) throw/);
    expect(js).toMatch(/!r\.softDepth\) throw/);
    // Every landing inside the zoom-2.2 frame: the lattice stays within 4.25 tiles of the camera.
    const [cx, cy] = SOFT_SMOKE_SCENARIO.cameraTile ?? [0, 0];
    for (let i = 0; i < 6; i++) {
      expect(Math.abs(32 + (i % 3) * 2.5 - cx)).toBeLessThanOrEqual(4.25);
      expect(Math.abs(30.75 + Math.floor(i / 3) * 2.5 - cy)).toBeLessThanOrEqual(4.25);
    }
  });

  /** The landing command run against a page that records what it is asked. */
  function run(): { log: string[]; draws: number[]; restored: boolean } {
    const log: string[] = [];
    const draws: number[] = [];
    const real = Math.random;
    const renderer = {
      flipbook: { liveCount: 1, reseed: (n: number) => log.push(`seed ${n}`) },
      softDepth: {},
      spawnShellLandingAt: (kind: string, x: number, y: number) => log.push(`land ${kind} ${x} ${y}`),
      frame: (a: number, ms: number) => {
        log.push(`frame ${a} ${ms}`);
        if (Math.random !== real) draws.push(Math.random());
      },
    };
    try {
      new Function('window', SOFT_SMOKE_SCENARIO.orders?.commands[4] ?? '')({ __lions: { renderer } });
      return { log, draws, restored: Math.random === real };
    } finally {
      Math.random = real;
    }
  }

  it('GH-3507: seeds its own smoke first, then lands the six, and a seventh two frames before the picture, 45 frames in all', () => {
    const { log, draws, restored } = run();
    const frames = (n: number): string[] => Array.from({ length: n }, () => 'frame 1 16');
    expect(log).toEqual([
      'seed 3507',
      'land grenade 32 30.75', 'land grenade 34.5 30.75', 'land grenade 37 30.75', 'land grenade 32 33.25', 'land grenade 34.5 33.25', 'land grenade 37 33.25',
      ...frames(43), 'land grenade 34 38', ...frames(2),
    ]);
    // The dust of the seventh is the same on every load, and the page's own Math.random comes back.
    expect(draws).toEqual(run().draws);
    expect(draws).toHaveLength(2);
    expect(restored).toBe(true);
  });

  it('GH-3507: the seventh is still hot in the picture, and its light reaches none of the six', () => {
    // The flash is the first 16% of a fire instance's life (`flipbook-fx.ts`, `heat`); `step(0)` adds one 1000/60 ms frame.
    const emitter = JSON.parse(readFileSync(new URL('../../../data/vfx/shell_impact.json', import.meta.url), 'utf8')) as {
      flipbook: { type: string; duration_ms: [number, number] }[];
    };
    const shortest = Math.min(...emitter.flipbook.filter((l) => l.type === 'fire').map((l) => l.duration_ms[0]));
    expect(SOFT_SMOKE_HOT_FRAMES * 16 + 1000 / 60).toBeLessThan(0.16 * shortest * 0.6);
    const grenade = munitionRow('grenade') as unknown as { reference_splash_tiles: number; light: { radius_per_splash: number } };
    const reach = grenade.reference_splash_tiles * grenade.light.radius_per_splash;
    expect(reach).toBeGreaterThan(0);
    for (const x of [32, 34.5, 37]) for (const y of [30.75, 33.25]) {
      expect(Math.hypot(x - SOFT_SMOKE_HOT_TILE[0], y - SOFT_SMOKE_HOT_TILE[1]), `${x},${y}`).toBeGreaterThan(reach + 1);
    }
  });

  it('is gated, under aftermath\'s ceilings, and votes the soft-depth layer on the world view (no HUD, no minimap)', () => {
    expect(SCENARIOS).toContain(SOFT_SMOKE_SCENARIO);
    const spec = BASELINES['soft-smoke'];
    expect(spec).toBeDefined();
    expect(isGated(spec!)).toBe(true);
    expect(spec!.maxDiffPixels).toBe(40);
    expect(spec!.maxMeanAbsChannelDelta).toBe(0.004);
    expect((spec!.layerChecks ?? []).map((c) => c.layer)).toEqual(['soft-depth', 'bloom']);
    const region = spec!.layerChecks?.[0]?.region;
    expect(region).toEqual({ x: 0, y: 48, w: 1170, h: 852 });
  });

  it('lands a class that throws no ejecta jets, so its smoke fields stand on the ground for the fade to meet (GH-1918 follow-up)', () => {
    // A class with `jets` thins and delays its round smoke (`jetsBody`) and fills the frame with jets in the air: the
    // `rocket` this scenario used to land (heavy_artillery) took the soft-depth witness from 0.1955 to 0.0615 on Metal,
    // under its own floor. The landing kind's crater class is `SHELL_KIND_CRATER_CLASS` in ThreeRenderer: grenade -> grenade.
    const js = (SOFT_SMOKE_SCENARIO.orders?.commands ?? []).join('\n');
    const kind = /spawnShellLandingAt\('([a-z]+)'/.exec(js)?.[1];
    expect(kind).toBe('grenade');
    const munitions = JSON.parse(readFileSync(new URL('../../../data/vfx/munitions.json', import.meta.url), 'utf8')) as {
      classes: Record<string, { jets?: unknown }>;
    };
    expect(munitions.classes.grenade, 'the grenade class exists').toBeDefined();
    expect(munitions.classes.grenade!.jets, 'the witness landing must not throw jets').toBeUndefined();
  });

  it('the witness class\'s dust stays no taller and no broader than the baseline it was blessed at (GH-1962: a raise that masked the soft-depth check)', () => {
    // GH-1962 raised every emitter class's dust column and the grenade's went 0.8 to 1.6 t; the soft-depth witness read 2641 px / 0.2290
    // before and 1234 px / 0.1433 after, against a floor of 880 px / 0.0763 (CI, soft-smoke). The baseline is blessed at THESE values: a later
    // raise on the witness class takes the check toward its floor, so it must fail here, in the PR, and not on dev after the merge (the
    // way the jets did after GH-1918). The ceiling is the blessed grenade: 1.6 t of column (a top rise speed of 1.17 t/s at 3 s), and a
    // sideways spread of 0.5. Lower is always allowed (a thinner column only helps the fade meet the smoke fields).
    const js = (SOFT_SMOKE_SCENARIO.orders?.commands ?? []).join('\n');
    const kind = /spawnShellLandingAt\('([a-z]+)'/.exec(js)?.[1];
    expect(kind).toBe('grenade');
    const row = munitionRow('grenade');
    expect(row.blast_from, 'the witness class draws from an emitter, so its smoke rise is withClassColumn\'s').toBe('emitter');
    expect(row.dust, 'the witness class has a dust row').toBeDefined();
    expect(row.dust!.column_tiles).toBeLessThanOrEqual(WITNESS_MAX_COLUMN_TILES);
    expect(row.dust!.spread ?? 0).toBeLessThanOrEqual(WITNESS_MAX_SPREAD);
    // The drawn rise: the landing's emitter (`shell_impact`) after the class's column rule, every smoke column layer.
    const emitter = JSON.parse(readFileSync(new URL('../../../data/vfx/shell_impact.json', import.meta.url), 'utf8')) as { flipbook: FlipbookLayerSpec[] };
    const drawn = withClassColumn(emitter.flipbook, row).filter((l) => l.type === 'smoke' && l.at_ground !== true);
    expect(drawn.length, 'the landing draws a smoke column').toBeGreaterThan(0);
    for (const l of drawn) {
      expect(l.velocity.up[1], 'the top billow\'s rise').toBeLessThanOrEqual(WITNESS_MAX_RISE);
      expect(l.velocity.radial[1], 'the sideways speed').toBeLessThanOrEqual(WITNESS_MAX_RADIAL);
    }
  });

  it('every soft-depth check, here or on the dust frames (GH-1837), covers the world view only: no HUD strip, no minimap', () => {
    for (const [id, s] of Object.entries(BASELINES)) {
      for (const c of (s.layerChecks ?? []).filter((x) => x.layer === 'soft-depth')) {
        expect(c.region, id).toEqual({ x: 0, y: 48, w: 1170, h: 852 });
      }
    }
  });
});
