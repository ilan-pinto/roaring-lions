/**
 * GH-3054: the fog of war lights what the sim says a unit sees, on every shipped map.
 *
 * The oracle is the sim's own public answer, `Sim.canObserve`, never a second copy of the rule. One scout, of five sight ranges in turn, stands on a spread of
 * open tiles, off their centres too; the fog it lifts (`computeFog`, fed by `fogReliefOf`, as the renderer and the versus computer feed it) must be, tile by tile,
 * what `canObserve` says of each tile's centre. Left out, because the fog does not model them: a tile inside a building (the sim sees
 * a whole building when it sees any of it) and smoke (none stands here). A man at a window: `fog_window.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import { applyTerrain, parseMap, structures } from '@lions/data';
import { maps } from '@lions/data/content';
import { buildMatchWorld } from '../../packages/app/src/net/match-world';
import { FogTracker } from '../../packages/app/src/net/computer/fog-tracker';
import { versusConfig } from './net/test-config';
import { computeFog } from '../../packages/render/src/three/fog';
import { fogReliefOf } from '../../packages/render/src/three/fog-relief';

const SIGHTS = [5, 8, 10, 12, 16];
/** Where in its tile the scout stands, in turn. */
const OFFSETS = [[0.5, 0.5], [0.125, 0.75], [0.875, 0.25], [0.25, 0.125], [0.625, 0.875], [0.375, 0.5], [0.75, 0.625]];
const scoutType = (sight: number): UnitTypeJson => ({
  id: `t_scout_${sight}`, name: 't', faction: 'kdf', role: 'infantry', hull: { hp: 100, armor: { front: 1, side: 1, rear: 1 } },
  mobility: { speed_tiles_s: 1 }, sensors: { optics: 1, sight_tiles: sight }, weapons: [],
} as unknown as UnitTypeJson);
/** Tiles between two stands, each way. */
const STRIDE = 9;

function read(id: keyof typeof maps): { compared: number; hiddenByGround: number; wrong: string[] } {
  const map = parseMap(maps[id]);
  const sim = new Sim({ seed: 1, width: map.width, height: map.height, capacity: 512 });
  applyTerrain(map, sim);
  const typeOf = new Map<string, number>();
  for (const [k, s] of Object.entries(structures)) typeOf.set(k, sim.addStructureType(s as Parameters<typeof sim.addStructureType>[0]));
  for (const b of map.structures) sim.addStructure(typeOf.get(b.type)!, b.tiles);
  const scouts = SIGHTS.map((s) => sim.addUnitType(scoutType(s)));
  let stand = 0;
  const w = map.width;
  const out = { compared: 0, hiddenByGround: 0, wrong: [] as string[] };
  const relief = fogReliefOf(sim);
  const level = { ...relief, elevation: new Uint8Array(w * map.height) };
  for (let uy = 4; uy < map.height; uy += STRIDE) for (let ux = 4; ux < w; ux += STRIDE) {
    if (sim.blocked[uy * w + ux] !== 0) continue;
    const sight = SIGHTS[stand % SIGHTS.length];
    const [ox, oy] = OFFSETS[stand % OFFSETS.length];
    const u = sim.spawn(scouts[stand % SIGHTS.length], 0, fx.from(ux + ox), fx.from(uy + oy));
    stand++;
    const st = sim.state;
    const input = {
      width: w, height: map.height, entityCount: 1, alive: Uint8Array.of(1), side: Uint8Array.of(0), typeIdx: Uint16Array.of(0),
      posX: Int32Array.of(st.posX[u]), posY: Int32Array.of(st.posY[u]), sightByType: Float64Array.of(sight), blocked: sim.blocked,
      isLowProfile: (x: number, y: number) => {
        const s = sim.structureAt(x, y);
        return s >= 0 && sim.structureTypes[sim.structures.typeIdx[s]].lowProfile;
      },
      windowOf: () => null, viewerSide: 0,
    };
    const fog = computeFog(new Uint8Array(w * map.height), { ...input, relief });
    const flat = computeFog(new Uint8Array(w * map.height), { ...input, relief: level });
    for (let y = Math.max(0, uy - sight - 1); y <= Math.min(map.height - 1, uy + sight + 1); y++) {
      for (let x = Math.max(0, ux - sight - 1); x <= Math.min(w - 1, ux + sight + 1); x++) {
        if (sim.structureAt(x, y) >= 0) continue;
        const sees = sim.canObserve(u, fx.from(x + 0.5), fx.from(y + 0.5));
        const lit = fog[y * w + x] === 2;
        out.compared++;
        if (flat[y * w + x] === 2 && !sees) out.hiddenByGround++;
        if (lit !== sees) out.wrong.push(`(${ux + ox},${uy + oy}) sight ${sight} -> (${x},${y}): fog ${lit}, sim ${sees}`);
      }
    }
  }
  return out;
}

const ids = Object.keys(maps) as (keyof typeof maps)[];
const hilly = ids.filter((id) => /[1-9]/.test(((maps[id] as { elevation?: string[] }).elevation ?? []).join('')));

describe('GH-3054: the fog lights exactly what the sim sees', () => {
  it('there are hilly maps to read', () => {
    expect(hilly.length).toBeGreaterThanOrEqual(31);
  });
  it.each(ids)('%s', (id) => {
    const r = read(id);
    expect(r.compared).toBeGreaterThan(2000);
    expect(r.wrong.slice(0, 5)).toEqual([]);
    // The ground really hides something on the maps the fault was worst on, so agreement there is not agreement about nothing.
    if (['umm_zeitoun', 'wadi_halam_2', 'khan_rafid_2', 'wadi_halam_basin'].includes(id)) expect(r.hiddenByGround).toBeGreaterThan(200);
  });
});

describe('GH-3054: the versus computer sees by the same rule as the player', () => {
  // Tile by tile, for a whole force of both sides: lit when some living unit of that side can observe the tile's centre.
  it.each(['wadi_tarfan', 'tel_marum', 'milh_flats'] as const)('%s: its view is what its units see', (id) => {
    const w = buildMatchWorld(versusConfig(id));
    const { sim } = w;
    const wrong: string[] = [];
    let lit = 0;
    for (const side of [0, 1] as const) {
      const fog = new FogTracker(sim, side);
      fog.step();
      for (let y = 0; y < sim.height; y++) for (let x = 0; x < sim.width; x++) {
        if (sim.structureAt(x, y) >= 0) continue;
        const sees = w.bySide[side].some((u) => sim.canObserve(u, fx.from(x + 0.5), fx.from(y + 0.5)));
        if (sees) lit++;
        if (fog.visibleTile(x + 0.5, y + 0.5) !== sees) wrong.push(`side ${side} (${x},${y}): sim ${sees}`);
      }
    }
    expect(lit).toBeGreaterThan(300);
    expect(wrong.slice(0, 5)).toEqual([]);
  });
  it('a ridge raised in front of its force darkens the ground behind it', () => {
    const lit = (raise: boolean): number => {
      const w = buildMatchWorld(versusConfig('tel_marum'));
      const st = w.sim.state;
      const own = new Set(w.bySide[0].map((id) => (st.posY[id] >> 16) * w.sim.width + (st.posX[id] >> 16)));
      if (raise) for (let t = 0; t < w.sim.elevation.length; t++) if (!own.has(t)) w.sim.setElevation(t % w.sim.width, Math.floor(t / w.sim.width), (t % 2) * 9);
      const fog = new FogTracker(w.sim, 0);
      fog.step();
      let n = 0;
      for (let y = 0; y < w.sim.height; y++) for (let x = 0; x < w.sim.width; x++) if (fog.visibleTile(x + 0.5, y + 0.5)) n++;
      return n;
    };
    expect(lit(true)).toBeLessThan(lit(false) / 2);
  });
});
