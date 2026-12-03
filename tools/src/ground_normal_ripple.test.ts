// GH-2007: the ground-normal ripple probe, held. A diagonal elevation staircase must not light as a row of dimples at dawn and dusk, and the real
// bands (ridge faces, wadi banks) must still be there. The probe (`ground_normal_ripple.ts`) reads the vertices `buildGround` really emits.
//
// Every assertion here has an input that makes it fail, run and watched (the commit message names them): the "today" control below IS today's drawn
// normal (the light field replaced by the unsmoothed one), and it must read the defect, or the probe could not tell the fix from nothing.
import { describe, expect, it } from 'vitest';
import { buildGround } from '../../packages/render/src/three/terrain/ground';
import { smoothLevel, smoothLightNormal, smoothNormal, smoothWorldY, type TerrainSurface } from '../../packages/render/src/three/terrain/surface';
import { SUNS, contourRippleDrawn, groundOf, mapEnergy, rippleOf, staircaseLine } from './ground_normal_ripple';

describe('rippleOf: the pure part, on literals', () => {
  const at = (f: (t: number) => number) => Array.from({ length: 81 }, (_, i) => ({ t: i * 0.25, lit: f(i * 0.25) }));
  it('a flat line has no ripple, no extrema and no band', () => {
    const r = rippleOf(at(() => 0.4));
    expect(r.hpRms).toBeCloseTo(0, 9);
    expect(r.extrema).toBe(0);
    expect(r.bandP2p).toBeCloseTo(0, 9);
  });
  it('a straight ramp is all band: its high-pass is (nearly) nothing and it has no alternations', () => {
    const r = rippleOf(at((t) => 0.3 + 0.01 * t));
    expect(r.extrema).toBe(0);
    expect(r.hpRms).toBeLessThan(0.01); // not 0: the window is one-sided at the two ends (0.03 at t = 0 on a 0.01-a-tile ramp), which is ripple no contour has
    expect(r.bandP2p).toBeGreaterThan(0.5 * 0.01 * 20);
  });
  it('a one-tile-period alternation of +-0.1 reads as ripple: RMS about 0.07 and one extremum per half period', () => {
    const r = rippleOf(at((t) => 0.4 + 0.1 * Math.sin(2 * Math.PI * t)));
    expect(r.hpRms).toBeGreaterThan(0.06);
    expect(r.hpRms).toBeLessThan(0.075);
    // 20 tiles, one maximum and one minimum a tile: about 40 (ends excluded)
    expect(r.extrema).toBeGreaterThanOrEqual(36);
    expect(r.extrema).toBeLessThanOrEqual(40);
  });
  it('a ripple under the threshold is not counted (EXTREMUM_MIN), however regular', () => {
    expect(rippleOf(at((t) => 0.4 + 0.005 * Math.sin(2 * Math.PI * t))).extrema).toBe(0);
  });
});

describe('wadi_tarfan: the 3|2 staircase contour, from the vertices buildGround emits', () => {
  const { input, surface, sim, tones, background } = groundOf('wadi_tarfan');
  const line = staircaseLine(sim, input.width, 10, 31, 2);
  const today: TerrainSurface = { ...surface, lightField: surface.field };
  it('finds the staircase: 22 rows, running one tile in x for each row in y (the line has slope about -0.95)', () => {
    expect(line.points).toBe(22);
    expect(line.b).toBeGreaterThan(-1.0);
    expect(line.b).toBeLessThan(-0.9);
  });
  for (const [name, sun] of Object.entries(SUNS)) {
    it(`${name}: TODAY's drawn normal ripples along it (the control: the probe reads the defect)`, () => {
      const r = contourRippleDrawn(input, line, 10, 31, sun, tones, background, today);
      expect(r.hpRms, `${name} hp`).toBeGreaterThan(0.08);
      expect(r.extrema, `${name} extrema`).toBeGreaterThanOrEqual(20);
    });
    it(`${name}: the drawn normal does not: ripple at most 0.03 RMS, at most 10 alternations, and the band is still there`, () => {
      const r = contourRippleDrawn(input, line, 10, 31, sun, tones, background, surface);
      expect(r.hpRms, `${name} hp`).toBeLessThan(0.03);
      expect(r.extrema, `${name} extrema`).toBeLessThanOrEqual(10);
      expect(r.bandP2p, `${name} band`).toBeGreaterThan(0.02);
    });
  }
});

describe('the whole map: ripple against band, for the drawn normal and for the unsmoothed one', () => {
  for (const id of ['wadi_tarfan', 'milh_flats', 'qarn_hadid']) {
    const { surface } = groundOf(id);
    for (const [name, sun] of Object.entries(SUNS)) {
      it(`${id} ${name}: the unsmoothed shade has scallops at least 1.8x the band; the drawn one under the band, and it keeps at least 75% of the band`, () => {
        const old = mapEnergy(surface, (x, z) => smoothNormal(surface, x, z), sun);
        const now = mapEnergy(surface, (x, z) => smoothLightNormal(surface, x, z), sun);
        expect(old.ratio, 'unsmoothed ratio').toBeGreaterThan(1.8);
        expect(now.ratio, 'drawn ratio').toBeLessThan(0.9);
        expect(now.band / old.band, 'band kept').toBeGreaterThan(0.75);
      });
    }
  }
});

describe('the fix is lighting only, and it is what ground.ts draws', () => {
  const { input, surface, tones, background } = groundOf('wadi_tarfan');
  const mesh = buildGround(input, tones, background);
  const normals = mesh.normals ?? new Float32Array(0);
  it('every smooth vertex carries smoothLightNormal at its own position, and sits at smoothWorldY of the UNSMOOTHED field', () => {
    let smooth = 0;
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const x = mesh.positions[i];
      const y = mesh.positions[i + 1];
      const z = mesh.positions[i + 2];
      const n: [number, number, number] = [normals[i], normals[i + 1], normals[i + 2]];
      if (n[0] === 0 && n[1] === 1 && n[2] === 0) continue; // terrace tops and walls carry up by design
      smooth++;
      const want = smoothLightNormal(surface, x, z);
      expect(Math.abs(n[0] - want[0]) < 1e-5 && Math.abs(n[1] - want[1]) < 1e-5 && Math.abs(n[2] - want[2]) < 1e-5, `normal at ${x},${z}`).toBe(true);
      expect(Math.abs(y - smoothWorldY(surface, x, z)) < 1e-4, `height at ${x},${z}`).toBe(true);
    }
    expect(smooth).toBeGreaterThan(10_000);
  });
  it('heights never read the light field: zeroing it moves no height, no physical normal; only the light normal', () => {
    const blank: TerrainSurface = { ...surface, lightField: new Float32Array(surface.lightField.length) };
    for (const [x, z] of [[12.3, 14.7], [20.5, 22.5], [30.1, 11.9], [17.25, 25.75]] as const) {
      expect(smoothLevel(blank, x, z)).toBe(smoothLevel(surface, x, z));
      expect(smoothNormal(blank, x, z)).toEqual(smoothNormal(surface, x, z));
    }
    expect(smoothLightNormal(blank, 20.5, 22.5)).not.toEqual(smoothLightNormal(surface, 20.5, 22.5));
  });
});
