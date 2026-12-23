/**
 * GH-3064: a man in a building lifts the fog from the window he looks from, on every shipped map.
 *
 * The oracle is the sim's own public answer, `Sim.canObserve`, never a second copy of the rule. One scout is ordered into every building
 * that can be garrisoned; the fog he alone lifts (`computeFog`, fed by `fogReliefOf` and `fogWindowOf`, as the renderer and the versus
 * computer feed it) must be, tile by tile over the whole map, what `canObserve` says of each tile's centre. Left out, as in
 * `fog_height.test.ts`: tiles inside a building, and smoke (none stands here).
 */
import { describe, expect, it } from 'vitest';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import { applyTerrain, parseMap, structures } from '@lions/data';
import { maps } from '@lions/data/content';
import { FogTracker } from '../../packages/app/src/net/computer/fog-tracker';
import { computeFog } from '../../packages/render/src/three/fog';
import { fogReliefOf, fogWindowOf } from '../../packages/render/src/three/fog-relief';

const SIGHTS = [5, 8, 10, 12, 16];
const scoutType = (sight: number): UnitTypeJson => ({
  id: `t_scout_${sight}`, name: 't', faction: 'kdf', role: 'infantry', hull: { hp: 100, armor: { front: 1, side: 1, rear: 1 } },
  mobility: { speed_tiles_s: 4 }, sensors: { optics: 1, sight_tiles: sight }, weapons: [], abilities: ['garrison'],
} as unknown as UnitTypeJson);
type MapId = keyof typeof maps;

/** A shipped map with a scout ordered into each building men can garrison; the ones who got in. `over` goes on top of every building type. */
function manned(id: MapId, over: Record<string, unknown> = {}, opts?: { owner: number }): { sim: Sim; inside: { unit: number; sight: number }[]; ordered: number } {
  const map = parseMap(maps[id]);
  const sim = new Sim({ seed: 1, width: map.width, height: map.height, capacity: 512 });
  applyTerrain(map, sim);
  const typeOf = new Map<string, number>();
  for (const [k, s] of Object.entries(structures)) typeOf.set(k, sim.addStructureType({ ...s, ...over } as Parameters<typeof sim.addStructureType>[0]));
  const placed = map.structures.map((b) => sim.addStructure(typeOf.get(b.type)!, b.tiles, opts));
  const scouts = SIGHTS.map((s) => sim.addUnitType(scoutType(s)));
  const w = sim.width;
  const sent: { unit: number; sight: number }[] = [];
  map.structures.forEach((b, k) => {
    if (sim.garrisonFree(placed[k]) === 0) return;
    const door = b.tiles.flatMap((t) => [t - w, t + w, t - 1, t + 1]).find((t) => t >= 0 && t < w * sim.height && sim.blocked[t] === 0);
    if (door === undefined) return;
    const n = sent.length % SIGHTS.length;
    const unit = sim.spawn(scouts[n], 0, fx.from((door % w) + 0.5), fx.from(Math.floor(door / w) + 0.5));
    sim.queueCommand({ kind: 'garrison', ids: [unit], structure: placed[k] });
    sent.push({ unit, sight: SIGHTS[n] });
  });
  for (let t = 0; t < 60; t++) sim.tick();
  return { sim, inside: sent.filter((s) => sim.state.garrisonedIn[s.unit] >= 0), ordered: sent.length };
}

/** The fog one unit lifts alone. `window: false` looks from the middle of the house, as the fog did before. */
function fogOf(sim: Sim, unit: number, window = true): Uint8Array {
  const st = sim.state;
  const alive = new Uint8Array(sim.entityCount);
  alive[unit] = 1;
  return computeFog(new Uint8Array(sim.width * sim.height), {
    width: sim.width, height: sim.height, entityCount: sim.entityCount, alive, side: st.side, typeIdx: st.typeIdx, posX: st.posX, posY: st.posY,
    sightByType: Float64Array.from(sim.unitTypes, (t) => fx.toNumber(t.sight)), blocked: sim.blocked,
    isLowProfile: (x, y) => {
      const s = sim.structureAt(x, y);
      return s >= 0 && sim.structureTypes[sim.structures.typeIdx[s]].lowProfile;
    },
    relief: fogReliefOf(sim), windowOf: window ? fogWindowOf(sim) : () => null, viewerSide: 0,
  });
}

function read(sim: Sim, inside: readonly { unit: number; sight: number }[]): { compared: number; fromMiddle: number; wrong: string[] } {
  const out = { compared: 0, fromMiddle: 0, wrong: [] as string[] };
  for (const { unit, sight } of inside) {
    const fog = fogOf(sim, unit);
    const middle = fogOf(sim, unit, false);
    const cx = sim.state.posX[unit] >> 16;
    const cy = sim.state.posY[unit] >> 16;
    const reach = sight + 8;
    for (let y = 0; y < sim.height; y++) for (let x = 0; x < sim.width; x++) {
      const t = y * sim.width + x;
      const far = Math.abs(x - cx) > reach || Math.abs(y - cy) > reach;
      if (sim.structureAt(x, y) >= 0) continue;
      // Out of any window's reach nothing may be lit, and the sim need not be asked.
      const sees = !far && sim.canObserve(unit, fx.from(x + 0.5), fx.from(y + 0.5));
      out.compared++;
      if (sees !== (middle[t] === 2)) out.fromMiddle++;
      if (sees !== (fog[t] === 2)) out.wrong.push(`building ${sim.state.garrisonedIn[unit]} at (${cx},${cy}) sight ${sight} -> (${x},${y}): fog ${fog[t] === 2}, sim ${sees}`);
    }
  }
  return out;
}

const ids = Object.keys(maps) as MapId[];

describe('GH-3064: the fog of a man in a building is what he sees from his window', () => {
  let total = 0;
  let fromMiddle = 0;
  it.each(ids)('%s', (id) => {
    const { sim, inside, ordered } = manned(id);
    total += inside.length;
    // Everybody sent in got in: agreement about nobody would be agreement about nothing.
    expect(inside.length).toBe(ordered);
    const r = read(sim, inside);
    expect(r.wrong.slice(0, 5)).toEqual([]);
    if (ordered > 0) expect(r.compared).toBeGreaterThan(1000);
    fromMiddle += r.fromMiddle;
  });
  it('that was more than a thousand buildings, and the middle of the house really is a different place to look from', () => {
    expect(total).toBeGreaterThan(1000);
    expect(fromMiddle).toBeGreaterThan(100_000);
  });
});

describe('GH-3064: the parts no shipped building shows on its own', () => {
  it.each([[1], [2], [4]])('%i floors, on hilly ground', (floors) => {
    const { sim, inside } = manned('umm_zeitoun', { floors });
    expect(inside.length).toBeGreaterThan(3);
    expect(read(sim, inside).wrong.slice(0, 5)).toEqual([]);
  });
  it.each([[0, 2], [1, 0]])('a building of side %i with 2 tiles more sight for its owner\'s men gives ours %i more', (owner, more) => {
    const { sim, inside } = manned('umm_zeitoun', { aura: { garrison: { range_bonus: 0, sight_bonus: 2 } } }, { owner });
    expect(inside.length).toBeGreaterThan(3);
    for (const { unit, sight } of inside) expect(sim.lookoutOf(unit)?.sight).toBe(fx.from(sight + more));
    expect(read(sim, inside).wrong.slice(0, 5)).toEqual([]);
  });
  it('nobody has no window: an id that is no unit, and a man in the open', () => {
    const { sim } = manned('umm_zeitoun');
    const outside = sim.spawn(0, 0, fx.from(1.5), fx.from(1.5));
    for (const id of [-1, sim.entityCount, 512, 9999, outside]) expect(sim.lookoutOf(id)).toBeNull();
    expect(sim.lookoutTile(outside, fx.from(9.5), fx.from(9.5))).toBe(sim.width + 1);
  });
  it('a pinned man still lights the ground, as he does in the open', () => {
    const { sim, inside } = manned('umm_zeitoun');
    const { unit } = inside[0];
    const before = fogOf(sim, unit);
    sim.state.pinned[unit] = 1;
    expect(sim.canObserve(unit, sim.state.posX[unit], sim.state.posY[unit])).toBe(false);
    expect(fogOf(sim, unit)).toEqual(before);
  });
});

describe('GH-3064: the versus computer looks from the same window', () => {
  it('its view is what its men in the houses see', () => {
    const { sim, inside } = manned('khan_rafid_2');
    const fog = new FogTracker(sim, 0);
    fog.step();
    const wrong: string[] = [];
    let lit = 0;
    for (let y = 0; y < sim.height; y++) for (let x = 0; x < sim.width; x++) {
      if (sim.structureAt(x, y) >= 0) continue;
      const sees = Array.from({ length: sim.entityCount }, (_, u) => u).some((u) => sim.canObserve(u, fx.from(x + 0.5), fx.from(y + 0.5)));
      if (sees) lit++;
      if (fog.visibleTile(x + 0.5, y + 0.5) !== sees) wrong.push(`(${x},${y}): sim ${sees}`);
    }
    expect(inside.length).toBeGreaterThan(3);
    expect(lit).toBeGreaterThan(300);
    expect(wrong.slice(0, 5)).toEqual([]);
  });
});
