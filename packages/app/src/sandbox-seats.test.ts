// GH-3196: the Free Play opposition on the wetland maps stands on ground it can stand on. The contact-range rule in `sandbox-anchors.ts` knows distances and
// marker names, not the ground: on `ein_qasab` it put the enemy on the middle of the north causeway, five bodies in the marsh. Built with the real spawners.
import { describe, expect, it } from 'vitest';
import { applyTerrain, parseMap, units, versusRules } from '@lions/data';
import { maps } from '@lions/data/content';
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

/** What `FlowField.costAt` reads on a tile with no route to the goal. `@lions/sim` does not export the constant, so it is written out here; the first case below
 *  reads it back off a field that cannot reach, which is what keeps the route check able to fail. */
const UNREACHABLE = 2_147_483_647;

/** Stand the opposition of `play` at `hostile` on map `id`, and read where its bodies are. */
function opposition(id: WetMap, play: Play, hostile: readonly [number, number]) {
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

  const [sx, sy] = anchors.friendly;
  const toStart = new FlowField(sim.width, sim.height);
  toStart.compute(sim.blockedVehicle, sim.elevation, sx, sy);
  const out = { bodies: 0, onMarsh: 0, onBlocked: [] as string[], vehicles: 0, noRoute: [] as string[] };
  for (let i = first; i < sim.entityCount; i++) {
    if (sim.state.side[i] !== 1 || sim.state.alive[i] !== 1) continue;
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
      if (toStart.costAt(tile) === UNREACHABLE) out.noRoute.push(`${type.id}@${x},${y}`);
    }
  }
  return out;
}

describe('the Free Play opposition on ein_qasab (GH-3196)', () => {
  const seat = sandboxAnchors(maps.ein_qasab).hostile;

  it('the route check reads a tile with no route as unreachable', () => {
    // A wall the height of the map: the east side cannot reach a goal in the west.
    const wall = new Sim({ seed: 1, width: 8, height: 8, capacity: 4 });
    for (let y = 0; y < 8; y++) wall.setBlocked(4, y, true);
    const field = new FlowField(8, 8);
    field.compute(wall.blockedVehicle, wall.elevation, 1, 1);
    expect(field.costAt(1 * 8 + 6)).toBe(UNREACHABLE);
    expect(field.costAt(1 * 8 + 2)).toBeLessThan(UNREACHABLE);
  });

  it('takes an open tile by the hamlet, east of the valley', () => {
    const [x, y] = seat;
    const hamlet = (maps.ein_qasab.markers as unknown as Record<string, number[]>).hamlet;
    expect((maps.ein_qasab as unknown as { rows: string[] }).rows[y][x]).toBe('.');
    expect(Math.sqrt((x - hamlet[0]) ** 2 + (y - hamlet[1]) ** 2)).toBeLessThanOrEqual(5);
    expect(x).toBeGreaterThanOrEqual(34);
  });

  for (const play of ['kdf', 'sarim'] as const) {
    it(`${play} Free Play: every unit is placed, none on marsh or a tile it cannot leave, vehicles can reach the player`, () => {
      const got = opposition('ein_qasab', play, seat);
      expect(got.bodies).toBe(BODIES[play]);
      expect(got.onMarsh).toBe(0);
      expect(got.onBlocked).toEqual([]);
      expect(got.vehicles).toBeGreaterThan(0);
      expect(got.noRoute).toEqual([]);
    });
  }
});

// The same reading of the other two wetland maps. Both have the fault in a smaller form and neither is changed here (the issue's ruling): what is wrong today is
// written down as it is, and each proposed seat is held to clear all of it. When a seat lands, move the map to the block above. `ein_qasab_3` also strands a
// vehicle today: its `rocket_battery` falls in a pocket of the valley with no way to the player.
describe.each([
  { id: 'ein_qasab_3' as const, marsh: { kdf: 4, sarim: 1 }, unrouted: { kdf: ['rocket_battery@32,26'], sarim: [] }, proposed: [31, 8] as const },
  { id: 'jebel_matar' as const, marsh: { kdf: 1, sarim: 0 }, unrouted: { kdf: [], sarim: [] }, proposed: [22, 15] as const },
])('the Free Play opposition on $id: reported, not changed (GH-3196)', ({ id, marsh, unrouted, proposed }) => {
  for (const play of ['kdf', 'sarim'] as const) {
    it(`${play}: placed and not walled in; today's marsh and route faults are as written, and the proposed seat has none`, () => {
      for (const [hostile, onMarsh, noRoute] of [
        [sandboxAnchors(maps[id]).hostile, marsh[play], unrouted[play]],
        [proposed, 0, []],
      ] as const) {
        const got = opposition(id, play, hostile);
        expect(got.bodies).toBe(BODIES[play]);
        expect(got.onMarsh).toBe(onMarsh);
        expect(got.onBlocked).toEqual([]);
        expect(got.vehicles).toBeGreaterThan(0);
        expect(got.noRoute).toEqual(noRoute);
      }
    });
  }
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
