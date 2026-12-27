// GH-3196: the Free Play opposition on the wetland maps stands on ground it can stand on. The contact-range rule in `sandbox-anchors.ts` knows distances and
// marker names, not the ground: on `ein_qasab` it put the enemy on the middle of the north causeway, five bodies in the marsh. Built with the real spawners.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyTerrain, parseMap, units, versusRules } from '@lions/data';
import { maps } from '@lions/data/content';
import { loadMap } from '@lions/data/content-lazy';
import { DOMAIN_VEHICLE, FlowField, Sim } from '@lions/sim';
import { standMapStructures } from './map-sim';
import { versusAnchors } from './net/versus-seats';
import { SANDBOX_SEATS, sandboxAnchors, type SandboxAnchors } from './sandbox-anchors';
import { sandboxUnitTypes } from './sandbox-force';
import { sarimSandboxSpawns, sarimSandboxUnitTypes } from './sandbox-sarim';
import { sandboxSpawns } from './sandbox-spawn';

type WetMap = 'ein_qasab' | 'ein_qasab_3' | 'jebel_matar';
type Play = 'kdf' | 'sarim';

/** The opposition each Free Play fields with `&sur` and `&tunnel` on: literals, so a unit that is not placed is a unit short. */
const BODIES: Record<Play, number> = { kdf: 20, sarim: 15 };
/** The player's own force under the same flags, as literals too. */
const OWN_BODIES: Record<Play, number> = { kdf: 16, sarim: 26 };

/** What `FlowField.costAt` reads on a tile with no route to the goal. `@lions/sim` does not export the constant, so it is written out here; the first case below
 *  reads it back off a field that cannot reach, which is what keeps the route check able to fail. */
const UNREACHABLE = 2_147_483_647;

/** Shots fired in the first 30 s with no order given by anyone. */
function shots(sim: Sim): number {
  let fired = 0;
  for (let tick = 0; tick < 600; tick++) for (const event of sim.tick()) if (event.kind === 'fire') fired++;
  return fired;
}

/** Stand both forces of `play` on map `id`, the enemy at `hostile`, and read where the bodies of `side` are. Side 0 is the player's, at the map's friendly seat;
 *  side 1 is the opposition. A vehicle's route is read to the OTHER side's seat. */
function force(id: WetMap, play: Play, hostile: readonly [number, number], side: 0 | 1) {
  const parsed = parseMap(maps[id]);
  const rows = (maps[id] as unknown as { rows: string[] }).rows;
  const sim = new Sim({ seed: 20260727, width: parsed.width, height: parsed.height, capacity: 256 });
  applyTerrain(parsed, sim);
  standMapStructures(sim, parsed);
  const extras = { tunnel: true, sur: true, civ: false, works: false };
  const typeOf = new Map<string, number>();
  for (const unit of play === 'kdf' ? sandboxUnitTypes(extras) : sarimSandboxUnitTypes({ civ: false })) {
    typeOf.set(unit, sim.addUnitType((units as Record<string, unknown>)[unit] as never));
  }
  const anchors: SandboxAnchors = { friendly: sandboxAnchors(maps[id]).friendly, hostile };
  const first = sim.entityCount;
  if (play === 'kdf') sandboxSpawns(sim, typeOf, anchors, extras);
  else sarimSandboxSpawns(sim, typeOf, anchors, { civ: false });

  const [gx, gy] = side === 1 ? anchors.friendly : anchors.hostile;
  const toOther = new FlowField(sim.width, sim.height);
  toOther.compute(sim.blockedVehicle, sim.elevation, gx, gy);
  const out = { bodies: 0, onMarsh: 0, onBlocked: [] as string[], vehicles: 0, noRoute: [] as string[], shots: () => shots(sim) };
  for (let i = first; i < sim.entityCount; i++) {
    if (sim.state.side[i] !== side || sim.state.alive[i] !== 1) continue;
    const x = sim.state.posX[i] >> 16;
    const y = sim.state.posY[i] >> 16;
    const tile = y * sim.width + x;
    const type = sim.unitTypes[sim.state.typeIdx[i]];
    const vehicle = type.moveDomain === DOMAIN_VEHICLE;
    out.bodies++;
    if (rows[y][x] === '~') out.onMarsh++;
    if ((vehicle ? sim.blockedVehicle : sim.blocked)[tile] !== 0) out.onBlocked.push(`${type.id}@${x},${y}`);
    if (vehicle) {
      out.vehicles++;
      if (toOther.costAt(tile) === UNREACHABLE) out.noRoute.push(`${type.id}@${x},${y}`);
    }
  }
  return out;
}

describe('the route check can fail', () => {
  it('reads a tile with no route as unreachable', () => {
    // A wall the height of the map: the east side cannot reach a goal in the west.
    const wall = new Sim({ seed: 1, width: 8, height: 8, capacity: 4 });
    for (let y = 0; y < 8; y++) wall.setBlocked(4, y, true);
    const field = new FlowField(8, 8);
    field.compute(wall.blockedVehicle, wall.elevation, 1, 1);
    expect(field.costAt(1 * 8 + 6)).toBe(UNREACHABLE);
    expect(field.costAt(1 * 8 + 2)).toBeLessThan(UNREACHABLE);
  });
});

// The seats themselves, as literals, and the landmark each one stands by (`SANDBOX_SEATS` says why each map is there).
describe.each([
  { id: 'ein_qasab' as const, seat: [38, 23] as const, landmark: 'hamlet' },
  { id: 'ein_qasab_3' as const, seat: [31, 8] as const, landmark: 'hamlet' },
  { id: 'jebel_matar' as const, seat: [22, 15] as const, landmark: 'shoulder' },
])('the Free Play opposition on $id (GH-3196)', ({ id, seat, landmark }) => {
  it(`takes an open tile by the ${landmark}`, () => {
    expect(sandboxAnchors(maps[id]).hostile).toEqual(seat);
    const mark = (maps[id].markers as unknown as Record<string, number[]>)[landmark];
    expect((maps[id] as unknown as { rows: string[] }).rows[seat[1]][seat[0]]).toBe('.');
    expect(Math.sqrt((seat[0] - mark[0]) ** 2 + (seat[1] - mark[1]) ** 2)).toBeLessThanOrEqual(5);
  });

  for (const play of ['kdf', 'sarim'] as const) {
    it(`${play} Free Play: every unit is placed, none on marsh or a tile it cannot leave, vehicles can reach the player`, () => {
      const got = force(id, play, sandboxAnchors(maps[id]).hostile, 1);
      expect(got.bodies).toBe(BODIES[play]);
      expect(got.onMarsh).toBe(0);
      expect(got.onBlocked).toEqual([]);
      expect(got.vehicles).toBeGreaterThan(0);
      expect(got.noRoute).toEqual([]);
    });

    // The player's own force too (second read, finding 1): a seat at the marsh's edge puts it in the reeds with the enemy clean.
    it(`${play} Free Play: the player's own force is placed, none on marsh or a tile it cannot leave, vehicles can reach the enemy`, () => {
      const got = force(id, play, sandboxAnchors(maps[id]).hostile, 0);
      expect(got.bodies).toBe(OWN_BODIES[play]);
      expect(got.onMarsh).toBe(0);
      expect(got.onBlocked).toEqual([]);
      expect(got.vehicles).toBeGreaterThan(0);
      expect(got.noRoute).toEqual([]);
    });

    it(`${play} Free Play opens quiet: nobody fires before an order`, () => {
      expect(force(id, play, sandboxAnchors(maps[id]).hostile, 1).shots()).toBe(0);
    });
  }
});

// Everything above calls `sandboxAnchors` itself. This holds that Free Play does too, with a map that carries its id: the table is read by id, and a call
// without one falls through to the distance rule. `main.ts` cannot be booted by a unit test, so its two calls are held by what they say (second read, finding 3).
describe('Free Play reads the seat table by the map\'s id (main.ts bootBattlefield)', () => {
  const main = readFileSync(join(__dirname, 'main.ts'), 'utf8');

  it('hands the loaded map itself, id and all, to both calls', () => {
    expect(main).toMatch(/const baseMapJson: MapJson = mapLoaded;/);
    expect(main).toMatch(/\? \{ \.\.\.baseMapJson, rows: sandboxDitchRows\(baseMapJson, sandboxAnchors\(baseMapJson\)\) \}\s*: baseMapJson;/);
    expect(main).toMatch(/const anchors = versusWorld\?\.anchors \?\? sandboxAnchors\(mapJson\);/);
    expect(main.match(/sandboxAnchors\(/g)).toHaveLength(2);
  });

  it.each(['ein_qasab', 'ein_qasab_3', 'jebel_matar'] as const)('%s, as the loader returns it, takes its named seat', async (id) => {
    const loaded = await loadMap(id);
    expect(sandboxAnchors(loaded)).toBe(SANDBOX_SEATS[id]);
  });
});

describe('versus rooms do not read the new seat', () => {
  it('every versus map seats as it did before GH-3196', () => {
    const ids = Object.keys(versusRules).sort();
    const seats = Object.fromEntries(
      ids.map((id) => {
        const map = maps[id as keyof typeof maps] as unknown as Parameters<typeof versusAnchors>[0];
        const a = versusAnchors(map);
        return [id, [...a.friendly, ...a.hostile].join(',')];
      }),
    );
    // Literals, read on dev before the seat was added: a room seats from `VERSUS_SEATS` or the map's own `versus_0`/`versus_1`.
    expect(seats).toEqual({
      long_crest: '20,20,75,75',
      milh_flats_l: '20,75,75,20',
      rujm_sawda: '12,12,67,67',
      tel_marum: '26,45,29,17',
      wadi_tarfan: '10,10,37,37',
      wadi_tarfan_l: '20,20,75,75',
    });
    expect(ids.filter((id) => id in SANDBOX_SEATS)).toEqual([]);
  });
});
