// GH-3271: the concertina wire outside First Light's compound (`beit_sahwan_breach`, `structures[]`).
//
//        x  8 10    14  17 20         31   36
//   y12     . ##### .   .  .          .    .        north-west
//   y13     . .     .   ####          .    .        north
//   y14     . .     .   .  .          ######        north-east
//   y16-30            [ the wall, x17-31; the fence one tile outside it ]
//   y33     ##### (x8-12)                           south-west
//   y35                    ##### (x21-25)  ##### (x29-33)   south, south-east
//
// Six short runs, 30 tiles, on the sides the attackers come from. They leave open the road through both gates, all the ground
// between the four families and the gates, and the two assault points on the south face. Wire stops a vehicle and slows a man on
// foot to a quarter of his pace, so what this file holds is that no rescue drive changes by a tile.
import { describe, expect, it } from 'vitest';
import { maps, missions } from '@lions/data/content';
import { fx } from '@lions/sim';
import { DIR_DX, DIR_DY, DIR_NONE, FlowField } from '../../packages/sim/src/flowfield';
import { missionStage, missionWorld } from './mission-harness';

type Pt = readonly [number, number];
type Placed = { type: string; at: Pt; size: Pt };
type Shape = {
  structures: readonly Placed[];
  civilians: { groups: readonly { at: Pt }[] };
};

const MISSION = missions.beit_sahwan_breach as unknown as Shape;
const MAP = maps.marj_perimeter as unknown as { rows: string[]; markers: Record<string, Pt>; zones: Record<string, readonly number[]> };
const W = 48;
const WIRE = MISSION.structures.filter((s) => s.type === 'concertina_wire');
const tilesOf = (s: Placed): Pt[] =>
  Array.from({ length: s.size[0] * s.size[1] }, (_, k) => [s.at[0] + (k % s.size[0]), s.at[1] + Math.floor(k / s.size[0])] as const);
const WIRE_TILES = WIRE.flatMap(tilesOf);
const key = ([x, y]: Pt): string => `${x},${y}`;

/** The yard: where the scripted plan's vehicles start and where a family is safe. */
const YARD: Pt = [24, 23];
/** The tile each family's first body stands on, as literals; the case below holds them to the mission. */
const PICKUPS: readonly Pt[] = [[10, 18], [37, 18], [9, 27], [37, 27]];

/** The mission's world with `extra` wire tiles, and without its own wire when `own` is false. */
function world(own: boolean, extra: readonly Pt[] = []) {
  const { sim } = missionStage('beit_sahwan_breach');
  const raise = (type: string, tiles: readonly Pt[]): void => {
    const t = sim.structureTypes.findIndex((s) => s.id === type);
    for (const [x, y] of tiles) sim.addStructure(t, [y * W + x]);
  };
  for (const s of MISSION.structures) if (own || s.type !== 'concertina_wire') raise(s.type, tilesOf(s));
  raise('concertina_wire', extra);
  return sim;
}

/** Tiles a vehicle drives from `from` to `to`, or null when there is no way. */
function drive(sim: ReturnType<typeof world>, from: Pt, to: Pt): number | null {
  const field = new FlowField(W, W);
  field.compute(sim.blockedVehicle, sim.elevation, to[0], to[1]);
  let [x, y] = from;
  for (let n = 0; n <= W * W; n++) {
    if (x === to[0] && y === to[1]) return n;
    const d = field.dirs[y * W + x];
    if (d === undefined || d === DIR_NONE) return null;
    x += DIR_DX[d] ?? 0;
    y += DIR_DY[d] ?? 0;
  }
  return null;
}
const drives = (sim: ReturnType<typeof world>) => PICKUPS.map((p) => [drive(sim, YARD, p), drive(sim, p, YARD)]);

describe('First Light: the wire outside the wall (GH-3271)', () => {
  it('is these six runs, 30 tiles', () => {
    expect(WIRE.map((s) => [...s.at, ...s.size])).toEqual([
      [10, 12, 5, 1], [17, 13, 4, 1], [31, 14, 6, 1], [8, 33, 5, 1], [21, 35, 5, 1], [29, 35, 5, 1],
    ]);
    expect(WIRE_TILES).toHaveLength(30);
  });

  it('stands on open ground, outside the compound, off every marker and every body', () => {
    const { sim } = missionWorld('beit_sahwan_breach', {});
    const bodies = new Set<string>();
    for (let i = 0; i < sim.entityCount; i++) bodies.add(key([sim.state.posX[i] >> 16, sim.state.posY[i] >> 16]));
    expect(bodies.size).toBeGreaterThan(20);
    const markers = new Set(Object.values(MAP.markers).map((m) => key([m[0], m[1]])));
    const [zx, zy, zw, zh] = MAP.zones.compound;
    for (const t of WIRE_TILES) {
      expect(MAP.rows[t[1]][t[0]], `${key(t)} is open ground, not the road`).toBe('.');
      expect(t[0] >= zx && t[0] < zx + zw && t[1] >= zy && t[1] < zy + zh, `${key(t)} is inside the compound`).toBe(false);
      expect(markers.has(key(t)), `${key(t)} is on a marker`).toBe(false);
      expect(bodies.has(key(t)), `${key(t)} is under a body`).toBe(false);
    }
  });

  it('the four pickups are the four families', () => {
    expect(MISSION.civilians.groups.map((g) => key([Math.floor(g.at[0]), Math.floor(g.at[1])]))).toEqual(PICKUPS.map(key));
  });

  it('a vehicle drives from the yard to each family and back exactly as far as with no wire', () => {
    const today = drives(world(false));
    expect(today).toEqual([[14, 14], [14, 14], [15, 15], [13, 13]]);
    expect(drives(world(true))).toEqual(today);
  });

  it('wire across one gate costs the drives on that side, and across both strands every family', () => {
    const west: Pt[] = [[16, 21], [16, 22], [16, 23]];
    const east: Pt[] = [[32, 23], [32, 24], [32, 25]];
    const plain = drives(world(true));
    const oneShut = drives(world(true, west));
    for (const i of [0, 2]) expect(oneShut[i][1] as number).toBeGreaterThan(plain[i][1] as number);
    expect(drives(world(true, [...west, ...east]))).toEqual([[null, null], [null, null], [null, null], [null, null]]);
  });

  it('a man sent straight across a run is held on it, and a jeep has to go round', () => {
    // Across the middle of the south run, from three tiles outside it to three inside.
    const cross = (own: boolean, unit: string): { ticks: number; onWire: number } => {
      const sim = world(own);
      const id = sim.spawn(sim.unitTypes.findIndex((t) => t.id === unit), 1, fx.from(23.5), fx.from(37.5));
      sim.queueCommand({ kind: 'move', ids: [id], x: fx.from(23.5), y: fx.from(33.5) });
      let onWire = 0;
      for (let t = 1; t < 2000; t++) {
        sim.tick();
        const x = sim.state.posX[id] >> 16;
        const y = sim.state.posY[id] >> 16;
        if (y === 35 && x >= 21 && x <= 25) onWire++;
        if (y === 33 && x === 23) return { ticks: t, onWire };
      }
      throw new Error(`${unit} never arrived`);
    };
    const today = cross(false, 'militia_cell');
    const wired = cross(true, 'militia_cell');
    expect(wired.onWire).toBeGreaterThan(2 * today.onWire);
    expect(wired.ticks).toBeGreaterThan(today.ticks + 20);
    const jeep = cross(true, 'jeep_shoded');
    expect(jeep.onWire).toBe(0);
    expect(jeep.ticks).toBeGreaterThan(cross(false, 'jeep_shoded').ticks);
  });
});
