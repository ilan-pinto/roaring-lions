// GH-2358: the spawn-order arm. The order really is swapped, nothing else moves, and with the flag off nothing moves at all.
// Each test names the one-line mutation that turns it red (the commit message lists the runs).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { parseMap, versusModes, versusRules } from '@lions/data';
import { maps } from '@lions/data/content';
import { versusAnchors } from '../../../packages/app/src/net/versus-seats';
import { versusSpawns } from '../../../packages/app/src/net/versus-force';
import { roomReserved } from '../../../packages/app/src/net/versus-reserved';
import { spawnForce, versusSpawnsHostileFirst } from './spawn-order';
import { registerStaged, STAGED } from './staged-map';
import { humanHeldOf, layoutOf, world, type Arrangement } from './versus-probe';

const arr: Arrangement = ['kdf', 'kdf'];
const MAP = 'rujm_sawda' as const;

/** Every per-entity typed column of `sim.state`, per body, for the ids of one force. */
function rowsOf(sim: ReturnType<typeof world>['sim'], ids: readonly number[]): string[] {
  const st = sim.state as unknown as Record<string, unknown>;
  const cols = Object.keys(st).filter((k) => ArrayBuffer.isView(st[k]) && (st[k] as unknown as ArrayLike<number>).length >= sim.capacity);
  return ids.map((i) => cols.map((c) => `${c}=${(st[c] as ArrayLike<number>)[i]}`).join(','));
}

function spawned(mapId: string, order: 'normal' | 'swapped' | 'raw', seed = 7) {
  const { sim, typeOf, map } = world(mapId as typeof MAP, seed, humanHeldOf('room', mapId as typeof MAP, arr, seed));
  const { factions, ends } = layoutOf(arr);
  const anchors = versusAnchors(map);
  const args = [sim, typeOf, anchors, factions, ends, [undefined, undefined], roomReserved(map, factions)] as const;
  const force = order === 'raw' ? versusSpawns(...args) : spawnForce(order, ...args);
  return { force, west: rowsOf(sim, force.bySide[0]), east: rowsOf(sim, force.bySide[1]), sim, typeOf, map, anchors, factions, ends };
}

const restores: Array<() => void> = [];
afterEach(() => {
  while (restores.length > 0) (restores.pop() as () => void)();
});
const stage = (id: string): string => {
  const r = registerStaged(id);
  restores.push(r.restore);
  return r.id;
};

describe('spawn order arm', () => {
  it('normal is the versusSpawns call: same ids, same bodies', () => {
    // mutation: in `spawnForce`, `order === 'swapped'` -> `order !== 'swapped'` turns this and the next red
    const raw = spawned(MAP, 'raw');
    const normal = spawned(MAP, 'normal');
    expect(normal.force).toEqual(raw.force);
    expect(normal.west).toEqual(raw.west);
    expect(normal.east).toEqual(raw.east);
  });
  it('normal gives the west force the low ids', () => {
    // mutation: same as above
    const n = spawned(MAP, 'normal').force.bySide;
    expect(n[0][0]).toBe(0);
    expect(n[1][0]).toBe(n[0].length);
  });
  it('swapped gives the east force the low ids and the west force the ones after, in the same order within each', () => {
    // mutation: in `versusSpawnsHostileFirst`, swap the two placement loops back (friendly first)
    const n = spawned(MAP, 'normal').force.bySide;
    const s = spawned(MAP, 'swapped').force.bySide;
    expect(s[1][0]).toBe(0);
    expect(s[0][0]).toBe(n[1].length);
    expect(s[0].length).toBe(n[0].length);
    expect(s[1].length).toBe(n[1].length);
    expect(s[1]).toEqual(n[1].map((_, k) => k));
    expect(s[0]).toEqual(n[0].map((_, k) => n[1].length + k));
  });
  it('a direct call agrees with the dispatch', () => {
    // mutation: the loop swap above turns this red too
    const w = world(MAP, 7, humanHeldOf('room', MAP, arr, 7));
    const { factions, ends } = layoutOf(arr);
    const f = versusSpawnsHostileFirst(w.sim, w.typeOf, versusAnchors(w.map), factions, ends, [undefined, undefined], roomReserved(w.map, factions));
    expect(f).toEqual(spawned(MAP, 'swapped').force);
  });

  // Every column of sim.state, body for body, on every versus map and both staged ones, tick 0, two seeds. Body k of a side is the
  // same body in both orders; only its id differs.
  const cases: Array<[string | null, string]> = [
    ...[...new Set([...Object.keys(versusRules), ...Object.keys(versusModes)])].sort().map((m): [string | null, string] => [null, m]),
    ['milh_flats_l_redo', 'milh_flats_l'],
    ['rujm_sawda_redo', 'rujm_sawda'],
  ];
  it.each(cases)('every per-entity column of every body is identical in both orders (staged %s, map %s)', (staged, mapId) => {
    // mutations (each red on at least one map): `placeH(id, atHostile, ...)` -> `placeH(id, atFriendly, ...)` (the side column);
    // the two `layOutForce` calls swapped (positions); the friendly `layOutForce` given `undefined` for `reserved`
    if (staged !== null) stage(staged);
    for (const seed of [7, 1234]) {
      const n = spawned(mapId, 'normal', seed);
      const s = spawned(mapId, 'swapped', seed);
      expect(n.west.length).toBeGreaterThan(10);
      expect(s.west).toEqual(n.west);
      expect(s.east).toEqual(n.east);
    }
  });
});

describe('staged map registration', () => {
  const root = join(fileURLToPath(new URL('../../..', import.meta.url)), 'docs', 'campaign', 'staged_maps');
  const file = (dir: string, f: string): unknown => JSON.parse(readFileSync(join(root, dir, f), 'utf8'));
  const shipped = (id: string) => ({ map: JSON.stringify((maps as Record<string, unknown>)[id]), rules: JSON.stringify(versusRules[id]), modes: JSON.stringify(versusModes[id]) });

  it('replaces the shipped map in memory under its own id and adds the two lane markers as an exact half-turn pair', () => {
    // mutation: drop the `tables[0][map.id] = map` line
    const before = shipped('milh_flats_l');
    expect(stage('milh_flats_l_redo')).toBe('milh_flats_l');
    expect(JSON.stringify((maps as Record<string, unknown>).milh_flats_l)).not.toBe(before.map);
    const m = parseMap(maps.milh_flats_l);
    const { lane_nw: a, lane_se: b } = STAGED.milh_flats_l_redo.lanes;
    expect([m.markers.lane_nw, m.markers.lane_se]).toEqual([[...a], [...b]]);
    expect([a[0] + b[0], a[1] + b[1]]).toEqual([m.width - 1, m.height - 1]);
    expect(() => registerStaged('nope')).toThrow(/no staged map/);
  });
  it('the staged Milh versus rules and modes replace the shipped ones (they feed roomReserved)', () => {
    // mutations: drop `tables[1][map.id] = ...` (rules red); drop `tables[2][map.id] = ...` (modes red)
    const before = shipped('milh_flats_l');
    stage('milh_flats_l_redo');
    expect(versusRules.milh_flats_l).toEqual(file('milh_flats_l_redo', 'versus.json'));
    expect(JSON.stringify(versusRules.milh_flats_l)).not.toBe(before.rules);
    expect(versusModes.milh_flats_l).toEqual(file('milh_flats_l_redo', 'modes.json'));
    expect(JSON.stringify(versusModes.milh_flats_l)).not.toBe(before.modes);
  });
  it('the staged Rujm redo registers under rujm_sawda, adds no marker, keeps both fords, and replaces the modes (its rules file equals the shipped one)', () => {
    // mutations: in STAGED, `dir: 'rujm_sawda_redo'` -> `dir: 'milh_flats_l_redo'` (id assert red); drop `tables[2][map.id] = ...` (modes red)
    const before = shipped('rujm_sawda');
    expect(stage('rujm_sawda_redo')).toBe('rujm_sawda');
    expect(JSON.stringify((maps as Record<string, unknown>).rujm_sawda)).not.toBe(before.map);
    const m = parseMap(maps.rujm_sawda);
    expect([m.markers.ford_ne, m.markers.ford_sw]).toEqual([[54, 27], [25, 52]]);
    expect(Object.keys(STAGED.rujm_sawda_redo.lanes)).toEqual([]);
    expect(versusModes.rujm_sawda).toEqual(file('rujm_sawda_redo', 'modes.json'));
    expect(JSON.stringify(versusModes.rujm_sawda)).not.toBe(before.modes);
    expect(versusRules.rujm_sawda).toEqual(file('rujm_sawda_redo', 'versus.json'));
  });
  it('restore puts all three shipped entries back', () => {
    // mutation: make `restore` a no-op
    const before = shipped('milh_flats_l');
    const r = registerStaged('milh_flats_l_redo');
    expect(shipped('milh_flats_l')).not.toEqual(before);
    r.restore();
    expect(shipped('milh_flats_l')).toEqual(before);
  });
});
