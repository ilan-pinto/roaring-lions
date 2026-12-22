import { describe, expect, it } from 'vitest';
import { buildTerrainSurface } from './terrain/surface';
import { DECOR_ROAD } from './terrain/shared';
import type { TerrainInput } from './terrain/types';
import { isFadingKind } from './decal-maths';
import { decalShowcase, SHOWCASE_CLEAR_TILES, SHOWCASE_POWERS, showcaseAnchor, showcaseSites } from './decal-showcase';

function world(): TerrainInput {
  const w = 30;
  const h = 30;
  const decor = new Uint8Array(w * h);
  for (let x = 0; x < w; x++) decor[8 * w + x] = DECOR_ROAD; // a road along y = 8
  const elevation = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 20; x < w; x++) elevation[y * w + x] = Math.min(4, x - 19); // a slope in the east
  return { width: w, height: h, decor, elevation, blocked: new Uint8Array(w * h), cover: new Uint8Array(w * h) };
}
const anchor = { x: 15, y: 15 };

describe('showcaseSites', () => {
  const input = world();
  const sites = showcaseSites(input, buildTerrainSurface(input), anchor);
  it('finds a flat, a relief and a road site', () => {
    expect(sites.map((s) => s.kind).sort()).toEqual(['flat', 'relief', 'road']);
  });
  it('keeps every site in the ring and the sites apart', () => {
    for (const s of sites) {
      const d = Math.hypot(s.x + 0.5 - (anchor.x + 0.5), s.y + 0.5 - (anchor.y + 0.5));
      expect(d).toBeGreaterThanOrEqual(4);
      expect(d).toBeLessThanOrEqual(9);
    }
    for (const a of sites) for (const b of sites) if (a !== b) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(4);
  });
  it('puts the road site on the road', () => {
    expect(sites.find((s) => s.kind === 'road')?.y).toBe(8);
  });
  it('omits the relief site on a flat map', () => {
    const flat = { ...world(), elevation: null };
    expect(showcaseSites(flat, buildTerrainSurface(flat), anchor).map((s) => s.kind)).not.toContain('relief');
  });
  it('is deterministic', () => {
    expect(showcaseSites(input, buildTerrainSurface(input), anchor)).toEqual(sites);
  });
});

// Fix wave I-2: the showcase sits clear of the force the sandbox anchor
// spawns, as close to it as that allows, with every kind the map offers.
describe('showcaseAnchor', () => {
  const input = world();
  const surface = buildTerrainSurface(input);
  const force = { x: 15, y: 15 };
  const at = showcaseAnchor(input, surface, force);
  const sites = showcaseSites(input, surface, at);
  it('keeps every site clear of the force, and still finds all three kinds', () => {
    expect(SHOWCASE_CLEAR_TILES).toBe(10);
    expect(sites.map((s) => s.kind).sort()).toEqual(['flat', 'relief', 'road']);
    for (const s of sites) expect(Math.hypot(s.x - force.x, s.y - force.y)).toBeGreaterThanOrEqual(SHOWCASE_CLEAR_TILES);
  });
  it('is the nearest such spot: no clear anchor with as many kinds has a nearer centroid', () => {
    const centroid = (ss: ReturnType<typeof showcaseSites>): number =>
      Math.hypot(
        ss.reduce((a, s) => a + s.x + 0.5, 0) / ss.length - (force.x + 0.5),
        ss.reduce((a, s) => a + s.y + 0.5, 0) / ss.length - (force.y + 0.5)
      );
    const best = centroid(sites);
    for (let y = 0; y < input.height; y++)
      for (let x = 0; x < input.width; x++) {
        const ss = showcaseSites(input, surface, { x, y });
        if (ss.length < sites.length) continue;
        if (ss.some((s) => Math.hypot(s.x - force.x, s.y - force.y) < SHOWCASE_CLEAR_TILES)) continue;
        expect(centroid(ss), `${x},${y}`).toBeGreaterThanOrEqual(best - 1e-9);
      }
  });
  it('falls back to the force itself when nothing is clear of it', () => {
    const tiny: TerrainInput = { ...world(), width: 6, height: 6, decor: null, elevation: null, blocked: new Uint8Array(36), cover: new Uint8Array(36) };
    expect(showcaseAnchor(tiny, buildTerrainSurface(tiny), { x: 3, y: 3 })).toEqual({ x: 3, y: 3 });
  });
});

describe('decalShowcase', () => {
  const stamps = decalShowcase([{ kind: 'flat', x: 5, y: 5 }, { kind: 'road', x: 12, y: 8 }, { kind: 'relief', x: 22, y: 12 }]);
  it('stamps every kind at every site, three sizes each', () => {
    expect(stamps).toHaveLength(3 * (12 + 12 + 3 + 6));
    for (const kind of ['crater', 'scorch', 'oil', 'rubble'] as const) expect(stamps.filter((s) => s.kind === kind)).toHaveLength(9);
    expect(stamps.filter((s) => s.kind === 'tread')).toHaveLength(18);
    expect(stamps.filter((s) => s.kind === 'tyre')).toHaveLength(18);
    expect(SHOWCASE_POWERS).toEqual([0.3, 0.45, 1]);
  });
  it('stamps churn (GH-984 N2): three sizes a site, in the fading pool, outside the lattice, so the aftermath frame witnesses it', () => {
    const churn = stamps.filter((s) => s.kind === 'churn');
    expect(churn).toHaveLength(9);
    // The first site's three, a column one tile west of the lattice's west edge (x = 5.5 - 2), 0.3 / 0.45 / 0.6 tiles.
    expect(churn.slice(0, 3).map((s) => s.halfLength)).toEqual([0.3, 0.45, 0.6]);
    expect(new Set(churn.slice(0, 3).map((s) => s.x))).toEqual(new Set([3.5]));
    expect(churn.slice(0, 3).map((s) => s.z)).toEqual([4.5, 5.5, 6.5]);
    expect(isFadingKind('churn')).toBe(true);
    // And no earlier mark moved: the churn is appended after the runs.
    expect(stamps.slice(0, 24).every((s) => s.kind !== 'churn')).toBe(true);
  });
  it('stamps wear (GH-2056): one, two and three stacked layers a site, a column east of the lattice, appended last', () => {
    const wear = stamps.filter((s) => s.kind === 'wear');
    expect(wear).toHaveLength(18);
    // The first site's six: rows of 1, 2 and 3 layers on x = 5.5 + 2, z = 4.5 / 5.5 / 6.5.
    expect(new Set(wear.slice(0, 6).map((s) => s.x))).toEqual(new Set([7.5]));
    expect(wear.slice(0, 6).map((s) => s.z)).toEqual([4.5, 5.5, 5.5, 6.5, 6.5, 6.5]);
    expect(isFadingKind('wear')).toBe(false);
    expect(stamps.slice(0, 27).every((s) => s.kind !== 'wear')).toBe(true);
  });
  it('dates every stamp at 0 ms, so a capture at a pinned tick repeats (R-14)', () => {
    expect(new Set(stamps.map((s) => s.simMs))).toEqual(new Set([0]));
  });
});
