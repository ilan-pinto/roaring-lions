// GH-1400: the `soft-smoke` scenario, the soft-particle G-visual witness. The pure, Node-only half (no browser, no capture),
// in the shape of `ragdoll.test.ts`: the framing is `aftermath`'s own, the URL is what the app parses with nothing it would
// warn about, the orders refuse a frame with nothing to fade, and the BASELINES entry votes the `soft-depth` layer on the
// world view only.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { unknownParams } from '../../../packages/app/src/sandbox-help';
import { AFTERMATH_SCENARIO, SCENARIOS, SOFT_SMOKE_SCENARIO, threeUrl } from './capture-protocol';
import { BASELINES, isGated } from './baseline';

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
    expect(o?.atTick).toBe(SOFT_SMOKE_SCENARIO.targetTick);
    const js = (o?.commands ?? []).join('\n');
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

  it('is gated, under aftermath\'s ceilings, and votes the soft-depth layer on the world view (no HUD, no minimap)', () => {
    expect(SCENARIOS).toContain(SOFT_SMOKE_SCENARIO);
    const spec = BASELINES['soft-smoke'];
    expect(spec).toBeDefined();
    expect(isGated(spec!)).toBe(true);
    expect(spec!.maxDiffPixels).toBe(40);
    expect(spec!.maxMeanAbsChannelDelta).toBe(0.004);
    expect((spec!.layerChecks ?? []).map((c) => c.layer)).toEqual(['soft-depth']);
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

  it('every soft-depth check, here or on the dust frames (GH-1837), covers the world view only: no HUD strip, no minimap', () => {
    for (const [id, s] of Object.entries(BASELINES)) {
      for (const c of (s.layerChecks ?? []).filter((x) => x.layer === 'soft-depth')) {
        expect(c.region, id).toEqual({ x: 0, y: 48, w: 1170, h: 852 });
      }
    }
  });
});
