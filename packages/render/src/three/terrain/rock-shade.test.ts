import { describe, expect, it } from 'vitest';
import { rockShadeShare, shadeRock, type RockShade } from './rock-shade';

// Typed, not imported: the day's sun, `limestone.6` and `dust.0` as unit RGB.
const SUN = [-0.406, 0.819, 0.406] as const;
const FACE = [140 / 255, 118 / 255, 89 / 255] as const;
const TONE = [224 / 255, 184 / 255, 122 / 255] as const;
const shade: RockShade = { sun: SUN, tone: TONE };

describe('GH-3390: a bank\'s side takes the lighter tone where it is turned from the sun', () => {
  it('whole on the east and the north side, none on the south side or on a top', () => {
    // Falsify: `Math.max(0, nx * ...)` -> `Math.max(0, -nx * ...)`: the east side reads 0.
    expect(rockShadeShare(shade, FACE, 1, 0, 0)).toBe(1);
    expect(rockShadeShare(shade, FACE, 0, 0, -1)).toBe(1);
    expect(rockShadeShare(shade, FACE, 0, 0, 1)).toBe(0);
    expect(rockShadeShare(shade, FACE, 0, 1, 0)).toBe(0);
  });

  it('follows the sun it is given: a south-east side is in shade by day and in the light at dusk', () => {
    const dusk: RockShade = { tone: TONE, sun: [-0.0989, 0.309, 0.9459] };
    expect(rockShadeShare(shade, FACE, Math.SQRT1_2, 0, Math.SQRT1_2)).toBe(1);
    expect(rockShadeShare(dusk, FACE, Math.SQRT1_2, 0, Math.SQRT1_2)).toBe(0);
  });

  it('turning into the light, the share only falls, and a side is neither a pale patch nor a dark band on the way', () => {
    // The light on a side, by numbers written here: the sky's 1, and 6.6 times that from the sun it faces (the day's lights).
    // Falsify: `ROCK_SHADE_SUN` 18 -> 3: a side half in the light outshines both its neighbours. 18 -> 200: a dark band.
    const L = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const lum = (c: readonly [number, number, number]): number => 0.2126 * L(c[0]) + 0.7152 * L(c[1]) + 0.0722 * L(c[2]);
    let last = 1;
    let mixed = 0;
    for (let q = 0; q <= 900; q++) {
      const a = (q * Math.PI) / 1800;
      const [nx, nz] = [Math.cos(a), Math.sin(a)];
      const share = rockShadeShare(shade, FACE, nx, 0, nz);
      expect(share).toBeLessThanOrEqual(last + 1e-12);
      if (share > 0 && share < 1) mixed++;
      last = share;
      const light = 1 + 6.6 * Math.max(0, nx * SUN[0] + nz * SUN[2]);
      const seen = (lum(FACE) * (1 - share) + lum(TONE) * share) * light;
      expect(seen, `${q / 10} degrees`).toBeGreaterThan(0.58 * lum(TONE));
      expect(seen, `${q / 10} degrees`).toBeLessThanOrEqual(Math.max(lum(TONE), lum(FACE) * light) * 1.02);
    }
    expect(last).toBe(0);
    expect(mixed).toBeGreaterThan(50);
  });

  it('touches the rock wall\'s own faces alone: not a top, not another stone, not a vertex before the first', () => {
    // Falsify: drop the `wall[v] !== rockWall` test: the top (second vertex) is lifted.
    const other = [0.2, 0.2, 0.2];
    const colors = [...FACE, ...FACE, ...other, ...FACE];
    const before = [...colors];
    shadeRock({ colors, normals: [1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0], wallAlbedo: [1, -1, 1, 1] }, 1, shade, FACE, 1);
    expect(colors.slice(0, 9)).toEqual(before.slice(0, 9));
    for (let i = 0; i < 3; i++) expect(colors[9 + i]).toBeCloseTo(TONE[i] as number, 9);
  });

  it('a tone no lighter than the rock does nothing', () => {
    expect(rockShadeShare({ sun: SUN, tone: FACE }, FACE, 1, 0, 0)).toBe(0);
  });
});
