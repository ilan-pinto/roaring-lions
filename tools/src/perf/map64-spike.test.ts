// GH-2766: the bigger-maps spike's scratch map and its refusal. The measurement itself is report-only; what is pinned
// here is that the spike measures a 64x64 world built from the base, and that it refuses to report on anything else.
import { describe, expect, it } from 'vitest';
import { parseMap, type MapJson } from '@lions/data';
import { FlowField } from '@lions/sim';
import { maps } from '@lions/data/content';
import { MAP_ID, buildWorld, computeAnchors, createSpawner, spawnUpTo } from './three-units';
import { refuseUnlessBaseline, refuseUnlessSpikeSize, scratchMap64, SPIKE_SIZE } from './map64-spike-map';
import { FIELD_BYTES_PER_TILE, measureSpike, orderGroups, orderScatter, parseArgs, poolKiB } from './map64-spike';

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
    expect(() => scratchMap64(base, 129)).toThrow(/cannot mirror/);
    expect(() => scratchMap64(base, 40)).toThrow(/cannot mirror/);
    expect(() => scratchMap64(base, 96.5)).toThrow(/cannot mirror/);
  });
  it('GH-3348: folds the base out to 124x124, every seam a reflection, and still parses', () => {
    const m = scratchMap64(base, 124);
    expect([m.width, m.height, m.rows.length, m.rows[0].length]).toEqual([124, 124, 124, 124]);
    expect(() => parseMap(m)).not.toThrow();
    // rows 0..47 the base, 48..95 its reflection, 96..123 the base again from its first row; the same for columns
    for (const [y, by] of [[0, 0], [47, 47], [48, 47], [95, 0], [96, 0], [100, 4], [123, 27]] as const) {
      expect(m.rows[y].slice(0, 48), `row ${y}`).toBe(base.rows[by]);
      expect(m.rows[y].slice(96, 124), `row ${y}, third fold`).toBe(base.rows[by].slice(0, 28));
      expect(m.rows[y][48], `row ${y}, the seam`).toBe(base.rows[by][47]);
    }
    // and at 64 the fold is the mirror extension it always was
    expect(scratchMap64(base).rows[63]).toBe(scratchMap64(base, 64).rows[63]);
    expect(scratchMap64(base).rows[63].slice(48)).toBe([...base.rows[32].slice(32, 48)].reverse().join(''));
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

  it('refuses a world 64 on one side only', () => {
    expect(() => refuseUnlessSpikeSize({ id: 'wide', width: 64, height: 48 })).toThrow(/64x48, not 64x64/);
    expect(() => refuseUnlessSpikeSize({ id: 'tall', width: 48, height: 64 })).toThrow(/48x64, not 64x64/);
  });

  it('the baseline guard wants 48x48, on both sides', () => {
    expect(() => refuseUnlessBaseline(parseMap(base))).not.toThrow();
    expect(() => refuseUnlessBaseline({ id: 'b', width: 64, height: 64 })).toThrow(/baseline map b is 64x64/);
    expect(() => refuseUnlessBaseline({ id: 'b', width: 48, height: 64 })).toThrow(/48x64/);
    expect(() => refuseUnlessBaseline({ id: 'b', width: 64, height: 48 })).toThrow(/64x48/);
  });

  it('the measuring script refuses a baseline that is not 48x48, and prints nothing', () => {
    const lines: string[] = [];
    const spike = scratchMap64(base);
    expect(() => measureSpike(spike, spike, { target: 20, runs: 1, ticks: 1, warmup: 0 }, (l) => lines.push(l))).toThrow(/baseline map/);
    expect(lines).toEqual([]);
  });

  it('the measuring script refuses to report on a scratch map still 48x48, and prints nothing', () => {
    const lines: string[] = [];
    const args = { target: 20, runs: 1, ticks: 1, warmup: 0 };
    expect(() => measureSpike(base, scratchMap64(base, 48), args, (l) => lines.push(l))).toThrow(/refusing to report/);
    expect(lines).toEqual([]);
  });

  it('reports on the 64x64 map: both arms, every scene, and its build counts mean what the columns say', () => {
    const lines: string[] = [];
    const compute = FlowField.prototype.compute;
    const arms = measureSpike(base, scratchMap64(base), { target: 20, runs: 1, ticks: 1, warmup: 0 }, (l) => lines.push(l));
    // The wrapper is taken off again: a later caller times the real compute.
    expect(FlowField.prototype.compute).toBe(compute);
    expect(arms.map((a) => [a.width, a.height])).toEqual([
      [48, 48],
      [64, 64],
    ]);
    expect(lines.filter((l) => /^\| (48x48|64x64) \| (parked|converge|group|scatter) \|/.test(l))).toHaveLength(8);
    for (const a of arms) {
      for (const r of [...a.scenes.parked, ...a.scenes.converge, ...a.scenes.group, ...a.scenes.scatter]) {
        expect(r.orderComputeCalls).toBeLessThanOrEqual(r.computeCalls);
      }
      // Scatter's order tick builds one field per unit ordered, give or take a stray order: counted once each, and
      // counted from zero in each world.
      for (const r of a.scenes.scatter) {
        expect(r.ordered).toBeGreaterThan(10);
        expect(r.orderComputeCalls).toBeGreaterThanOrEqual(r.ordered);
        expect(r.orderComputeCalls).toBeLessThanOrEqual(r.ordered + 5);
      }
    }
  });

  it('a field holds FIELD_BYTES_PER_TILE bytes a tile, and the pool KiB is fields x tiles x that', () => {
    const f = new FlowField(10, 10);
    const cost = (f as unknown as { cost: Int32Array }).cost;
    expect((f.dirs.byteLength + cost.byteLength) / 100).toBe(FIELD_BYTES_PER_TILE);
    expect(poolKiB(1, 64, 64)).toBe(20);
    expect(poolKiB(128, 48, 48)).toBe(1440);
  });

  it('GH-3348: --side picks the scratch side, 64 by default, and the report refuses any other size than the one asked', () => {
    expect(parseArgs([]).side).toBe(64);
    expect(parseArgs(['--side=124']).side).toBe(124);
    expect(() => parseArgs(['--side=129'])).toThrow(/at most 128/);
    expect(() => parseArgs(['--side=48'])).toThrow(/must be an integer >= 49/);
    const args = { target: 20, runs: 1, ticks: 1, warmup: 0, side: 124 };
    const lines: string[] = [];
    // asked for 124 and handed the 64x64 scratch: nothing is printed
    expect(() => measureSpike(base, scratchMap64(base), args, (l) => lines.push(l))).toThrow(/refusing to report.*64x64, not 124x124/);
    expect(lines).toEqual([]);
    const arms = measureSpike(base, scratchMap64(base, 124), args, (l) => lines.push(l));
    expect([arms[1].width, arms[1].height]).toEqual([124, 124]);
    expect(lines.some((l) => l.startsWith('| 124x124 | scatter |'))).toBe(true);
  });
  it('refuses a flag it does not know (a typo would otherwise run the defaults)', () => {
    expect(parseArgs(['--runs=5']).runs).toBe(5);
    expect(() => parseArgs(['--run=5'])).toThrow(/unknown flag --run/);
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
