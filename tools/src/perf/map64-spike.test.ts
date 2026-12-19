// GH-2766: the bigger-maps spike's scratch map and its refusal. The measurement itself is report-only; what is pinned
// here is that the spike measures a 64x64 world built from the base, and that it refuses to report on anything else.
import { describe, expect, it } from 'vitest';
import { parseMap, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { MAP_ID, buildWorld, computeAnchors, createSpawner, spawnUpTo } from './three-units';
import { refuseUnlessSpikeSize, scratchMap64, SPIKE_SIZE } from './map64-spike-map';
import { measureSpike, orderGroups, orderScatter } from './map64-spike';

const base = maps[MAP_ID] as MapJson;

describe('the 64x64 scratch map (GH-2766)', () => {
  it('is 64x64 and parses', () => {
    const m = scratchMap64(base);
    expect([m.width, m.height, m.rows.length, m.rows[0].length]).toEqual([64, 64, 64, 64]);
    const parsed = parseMap(m);
    expect([parsed.width, parsed.height]).toEqual([64, 64]);
  });

  it('keeps the base whole at (0,0) and mirrors it about its edges', () => {
    const m = scratchMap64(base);
    for (let y = 0; y < 48; y++) expect(m.rows[y].slice(0, 48)).toBe(base.rows[y]);
    // Row 48 is row 47 and row 63 is row 32; the same for columns.
    expect(m.rows[48].slice(0, 48)).toBe(base.rows[47]);
    expect(m.rows[63].slice(0, 48)).toBe(base.rows[32]);
    for (let y = 0; y < 48; y++) {
      expect(m.rows[y][48]).toBe(base.rows[y][47]);
      expect(m.rows[y][63]).toBe(base.rows[y][32]);
    }
    expect(m.markers).toEqual(base.markers);
    expect(m.tunnels).toEqual(base.tunnels);
    expect(m.id).not.toBe(base.id);
  });

  it('keeps the base terrain mix, so a cost that grows reads as size and not as a different mix', () => {
    const blockedShare = (j: MapJson): number => {
      const p = parseMap(j);
      let n = 0;
      for (const b of p.blocked) if (b !== 0) n++;
      return n / (p.width * p.height);
    };
    const a = blockedShare(base);
    const b = blockedShare(scratchMap64(base));
    expect(a).toBeGreaterThan(0);
    expect(Math.abs(b - a) / a).toBeLessThan(0.15);
  });

  it('refuses a size it cannot mirror', () => {
    expect(() => scratchMap64(base, 97)).toThrow(/cannot mirror/);
    expect(() => scratchMap64(base, 40)).toThrow(/cannot mirror/);
  });
});

describe('the refusal (GH-2766 red-first)', () => {
  it('SPIKE_SIZE is the issue\'s 64', () => {
    expect(SPIKE_SIZE).toBe(64);
  });

  it('refuses a 48x48 world and accepts the 64x64 one', () => {
    expect(() => refuseUnlessSpikeSize(parseMap(base))).toThrow(/refusing to report.*48x48, not 64x64/);
    expect(() => refuseUnlessSpikeSize(parseMap(scratchMap64(base)))).not.toThrow();
  });

  it('the measuring script refuses to report on a scratch map still 48x48, and prints nothing', () => {
    const lines: string[] = [];
    const args = { target: 20, runs: 1, ticks: 1, warmup: 0 };
    expect(() => measureSpike(base, scratchMap64(base, 48), args, (l) => lines.push(l))).toThrow(/refusing to report/);
    expect(lines).toEqual([]);
  });

  it('reports on the 64x64 map: both arms, every scene', () => {
    const lines: string[] = [];
    const arms = measureSpike(base, scratchMap64(base), { target: 20, runs: 1, ticks: 1, warmup: 0 }, (l) => lines.push(l));
    expect(arms.map((a) => [a.width, a.height])).toEqual([
      [48, 48],
      [64, 64],
    ]);
    expect(lines.filter((l) => /^\| (48x48|64x64) \| (parked|converge|group|scatter) \|/.test(l))).toHaveLength(8);
  });
});

describe('orderScatter (GH-2766)', () => {
  it('gives every living ground unit a goal of its own, spread over the map', () => {
    const { sim, map, typeOf } = buildWorld(200, MAP_ID, scratchMap64(base));
    const a = computeAnchors(map);
    spawnUpTo(sim, createSpawner(sim, typeOf, a.friendly, a.hostile), 60);
    let ground = 0;
    for (let i = 0; i < sim.entityCount; i++) if (sim.state.alive[i] === 1 && !sim.unitTypes[sim.state.typeIdx[i]].isAir) ground++;
    const goals = orderScatter(sim);
    expect(goals).toHaveLength(ground);
    expect(new Set(goals).size).toBe(ground);
    // Spread: goals reach both the base's quarter of the map and the mirrored strip.
    expect(goals.some((t) => t % sim.width >= 48 || Math.floor(t / sim.width) >= 48)).toBe(true);
    expect(goals.some((t) => t % sim.width < 24 && Math.floor(t / sim.width) < 24)).toBe(true);
    sim.tick();
    expect(sim.flowFieldCount).toBe(ground);
  });
});

describe('orderGroups (GH-2766)', () => {
  it('orders every living ground unit of each side, and the order asks for about a field a unit', () => {
    const { sim, map, typeOf } = buildWorld(200, MAP_ID, scratchMap64(base));
    const a = computeAnchors(map);
    spawnUpTo(sim, createSpawner(sim, typeOf, a.friendly, a.hostile), 60);
    let ground = 0;
    for (let i = 0; i < sim.entityCount; i++) if (sim.state.alive[i] === 1 && !sim.unitTypes[sim.state.typeIdx[i]].isAir) ground++;
    expect(orderGroups(sim)).toBe(ground);
    sim.tick();
    // Slots give each unit its own goal; a few slots can share a tile, so "about" a unit each, and far more than one a side.
    expect(sim.flowFieldCount).toBeGreaterThan(ground / 2);
  });
});
