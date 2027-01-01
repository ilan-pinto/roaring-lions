// GH-3294: the shipped camps of a versus room set down ten different units side by side, and the two ends do it as exact
// half-turn twins. The bodies are read from the unit files and the overlap measured here, in floating point.
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { sidesOfFactions, validateConfig, type MatchConfig } from '@lions/net';
import { buildMatchWorld, matchTick, type MatchWorld } from './match-world';

type Faction = 'kdf' | 'sarim';
function config(map: string, factions: [Faction, Faction]): MatchConfig {
  const sides = sidesOfFactions(factions);
  const seat = (s: 0 | 1) => ({ seat: s, side: sides[s], faction: factions[s], kit: 'matched', tiers: {}, unlocks: [], player: `p${s}`, callsign: `c${s}`, kind: 'human' });
  const c = validateConfig({ matchId: 'M', code: 'ABCDEF', seed: 7, map, mode: 'versus', seats: [seat(0), seat(1)], pace: { kind: 'realtime' }, hashEveryTicks: 20, bufferTicks: 2, build: 'b', dataDigest: 0 });
  if (c === null) throw new Error('bad fixture');
  return c;
}

const file = units as unknown as Record<string, { mobility: { domain?: string; footprint?: { half_length_tiles: number; half_width_tiles: number; centre_along_tiles?: number } } }>;
/** The first ten ground units on `faction`'s menu in this room. */
function ten(w: MatchWorld, faction: Faction): string[] {
  const menu = w.doctrineBySide[w.factions[0] === faction ? 0 : 1]?.menu ?? [];
  const list = menu.filter((u) => file[u].mobility.domain !== 'air' && file[u].mobility.footprint !== undefined).slice(0, 10);
  expect(list).toHaveLength(10);
  return list;
}

/** Builds `list` on `faction`'s camp, one a tick, with no rally point; returns their ids. */
function build(w: MatchWorld, faction: Faction, list: readonly string[]): number[] {
  const side = w.factions[0] === faction ? 0 : 1;
  const rt = w.runtime as unknown as { lines: { current: unknown; ticksLeft: number }[][] };
  const ids: number[] = [];
  for (const unit of list) {
    // The item in progress, one tick from done: the queue, the purse and the clock are production-runtime.test.ts's.
    rt.lines[side][0].current = { unit, logistics: 0, buildTicks: 1, population: 0 };
    rt.lines[side][0].ticksLeft = 1;
    ids.push(w.sim.entityCount);
    matchTick(w);
    expect(w.sim.entityCount, unit).toBe(ids[ids.length - 1] + 1);
  }
  return ids;
}
const at = (w: MatchWorld, id: number): [number, number] => [w.sim.state.posX[id], w.sim.state.posY[id]];

/** Tiles between two bodies, below 0 inside each other. */
function gap(w: MatchWorld, a: number, b: number): number {
  const seg = (id: number): { x: number; y: number; r: number }[] => {
    const fp = file[w.sim.unitTypes[w.sim.state.typeIdx[id]].id].mobility.footprint;
    if (fp === undefined) return [];
    const f = (w.sim.state.facing[id] / 65536) * 2 * Math.PI;
    const [x, y] = at(w, id);
    return Array.from({ length: 61 }, (_, k) => {
      const s = (fp.centre_along_tiles ?? 0) + ((k - 30) / 30) * (fp.half_length_tiles - fp.half_width_tiles);
      return { x: x / 65536 + Math.cos(f) * s, y: y / 65536 + Math.sin(f) * s, r: fp.half_width_tiles };
    });
  };
  let best = Infinity;
  for (const p of seg(a)) for (const q of seg(b)) best = Math.min(best, Math.hypot(p.x - q.x, p.y - q.y) - p.r - q.r);
  return best;
}

const MAPS = ['tel_marum', 'wadi_tarfan', 'wadi_tarfan_l'] as const; // the maps a Kingdom against Sarim room opens on
const SEATS = [['kdf', 'sarim'], ['sarim', 'kdf']] as const;

describe('ten units from one shipped camp, no rally point (GH-3294)', () => {
  it.each(MAPS.flatMap((m) => SEATS.flatMap((s) => (['kdf', 'sarim'] as const).map((f) => [m, s, f] as const))))(
    '%s %j, the %s camp: no two are inside each other, and none is inside a unit that stood there', (map, seats, faction) => {
      const w = buildMatchWorld(config(map, [...seats]));
      const before = w.sim.entityCount;
      const ids = build(w, faction, ten(w, faction));
      const bad: string[] = [];
      for (const a of ids) {
        for (let b = 0; b < w.sim.entityCount; b++) {
          if (b === a || (b >= before && b < a) || w.sim.state.alive[b] === 0) continue;
          if (gap(w, a, b) < -0.02) bad.push(`${a}/${b}`);
        }
      }
      expect(bad).toEqual([]);
    }, 60_000);

  // Tel Marum is not point-symmetric, so it has no twin to compare.
  it.each((['wadi_tarfan', 'wadi_tarfan_l'] as const).flatMap((m) => (['kdf', 'sarim'] as const).map((f) => [m, f] as const)))(
    '%s: the %s camp at one end and at the other are exact half-turn twins', (map, faction) => {
      const spots = SEATS.map((s) => {
        const w = buildMatchWorld(config(map, [...s]));
        for (let i = 0; i < w.sim.entityCount; i++) w.sim.debugKill(i); // the camps alone: the two ends' forces are not twins
        const size = w.sim.width * 65536;
        return { size, at: build(w, faction, ten(w, faction)).map((id) => at(w, id)) };
      });
      expect(spots[1].at).toEqual(spots[0].at.map(([x, y]) => [spots[0].size - x, spots[0].size - y]));
      expect(new Set(spots[0].at.map(String)).size).toBe(10);
    }, 60_000);
});
