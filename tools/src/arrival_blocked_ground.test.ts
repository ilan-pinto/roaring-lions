// GH-3310: a wave, a `spawn` trigger or a `reinforce` trigger arrives at a marker, and the placement rules let a player
// build over a marker. `assertGroundClear` then stopped the whole mission when the arrival came due. The arriving body
// now takes the nearest tile it can stand on (GH-3309's rule, which covered the production deploy alone). Every
// expected tile is a literal read off the map file, never off the code under test.
import { describe, expect, it } from 'vitest';
import { missions } from '@lions/data/content';
import { MissionRuntime, type Command, type MissionJson, type Sim } from '@lions/sim';
import { missionStage } from './mission-harness';

interface World {
  sim: Sim;
  rt: MissionRuntime;
  /** Entities alive at mission start: enemies among them are removed, so only the arrival is read. */
  atStart: number;
  step(n: number): void;
}

function stage(id: string, mission?: MissionJson): World {
  const s = missionStage(id);
  const rt = new MissionRuntime(s.sim, mission ?? s.mission, s.context({}));
  const w: World = {
    sim: s.sim,
    rt,
    atStart: 0,
    step(n) {
      for (let i = 0; i < n; i++) {
        for (let e = 0; e < w.atStart; e++) if (w.sim.state.side[e] === 1 && w.sim.state.alive[e] === 1) w.sim.debugKill(e);
        rt.step(w.sim.tick());
      }
    },
  };
  return w;
}

function world(id: string, mission?: MissionJson): World {
  const w = stage(id, mission);
  w.rt.start();
  w.atStart = w.sim.entityCount;
  return w;
}

const tileOf = (w: World, id: number): [number, number] => [w.sim.state.posX[id] >> 16, w.sim.state.posY[id] >> 16];

/** Step until something arrives after mission start, at most `limit` ticks, and return the arrivals by unit id. */
function arrivals(w: World, limit: number): { id: number; unit: string; tile: [number, number] }[] {
  const before = w.sim.entityCount;
  for (let t = 0; t < limit && w.sim.entityCount === before; t++) w.step(1);
  return Array.from({ length: w.sim.entityCount - before }, (_, i) => before + i).map((id) => ({
    id,
    unit: w.sim.unitTypes[w.sim.state.typeIdx[id]].id,
    tile: tileOf(w, id),
  }));
}

describe('GH-3310: a closed arrival point no longer stops the mission', () => {
  it('a wave: an outpost over west_n on mina_sahil_1', () => {
    // west_n is (20,0); a 2x2 outpost at (19,0) covers it. The first wave is two militia cells and one RPG team there.
    // A count of 2 spreads 1.25 tiles east, so the second cell's (21,0) is clear and stays. The first cell takes the
    // next nearest tile nobody of its own placement stands on, (21,1). The RPG team is its own placement: (21,0).
    const w = world('mina_sahil_1_buildup');
    expect(w.rt.requestConstruct('kdf_outpost', 19, 0)).toBe(true);
    w.step(119 * 20);
    expect(w.sim.blocked[20], 'the outpost stands on the marker before the wave is due').toBe(1);
    const orders: Command[] = [];
    const queue = w.sim.queueCommand.bind(w.sim);
    w.sim.queueCommand = (c) => {
      orders.push(c);
      queue(c);
    };
    const got = arrivals(w, 200);
    expect(got.map((a) => [a.unit, a.tile])).toEqual([
      ['militia_cell', [21, 1]],
      ['militia_cell', [21, 0]],
      ['rpg_team', [21, 0]],
    ]);
    // the wave's `to` order still applies: all three attack-move on east_rally, (34,8). They stop to shoot the outpost on
    // the way, as they would any building of the player's in range, so the order is read rather than the distance walked.
    expect(orders).toEqual([{ kind: 'attackMove', ids: got.map((a) => a.id), x: 34 * 65536 + 32768, y: 8 * 65536 + 32768, sweep: true }]);
    expect(w.rt.result).toBe('ongoing');
  }, 60_000);

  it('a moved wave is still the wave: in its group, and it walks to its goal', () => {
    const w = world('mina_sahil_1_buildup');
    expect(w.rt.requestConstruct('kdf_outpost', 19, 0)).toBe(true);
    w.step(119 * 20);
    const got = arrivals(w, 200);
    // the builders stand beside the marker: take them away once the wave is down, so it is not killed on the spot
    for (let e = 0; e < w.atStart; e++) if (w.sim.state.side[e] === 0 && w.sim.state.alive[e] === 1) w.sim.debugKill(e);
    // objectives and triggers count by group and tag; the move changes neither
    const groups = (w.rt as unknown as { groups: Map<string, number[]> }).groups;
    expect(groups.get('w1')).toEqual(got.map((a) => a.id));
    // east_rally is (34,8). The wave stops to fight the outpost, then goes on.
    const far = (): number => Math.max(...got.map((a) => Math.hypot(tileOf(w, a.id)[0] - 34, tileOf(w, a.id)[1] - 8)));
    for (let t = 0; t < 4000 && far() > 2; t++) w.step(1);
    expect(far()).toBeLessThanOrEqual(2);
    expect(got.map((a) => w.sim.state.alive[a.id])).toEqual([1, 1, 1]);
  }, 60_000);

  it('a twelve-tile barrier run over a wave body: that body arrives beside the line', () => {
    // khan_rafid_2's 120 s wave is two bodies at north_road (24,1), the second at (25,1). The siting rules keep a run off
    // the marker's own tile (it is an anchor no run may cut), but not off the tile beside it: 12 tiles from (25,1) east.
    const w = world('khan_rafid_2_foothold');
    expect(w.rt.requestConstruct('sandbag_wall', 24, 1, undefined, 0, 0, 12), 'not over the marker').toBe(false);
    expect(w.rt.requestConstruct('sandbag_wall', 25, 1, undefined, 0, 0, 12)).toBe(true);
    w.step(119 * 20);
    // the builders walk over and raise it a tile at a time: most of the twelve are up, the body's own tile first
    expect(w.sim.blocked[w.sim.width + 25], 'the tile under the second body is closed when the wave is due').toBe(1);
    // earlier waves are not what is read here
    for (let e = 0; e < w.sim.entityCount; e++) if (w.sim.state.side[e] === 1 && w.sim.state.alive[e] === 1) w.sim.debugKill(e);
    expect(arrivals(w, 200).map((a) => [a.unit, a.tile])).toEqual([
      ['militia_cell', [24, 1]],
      ['militia_cell', [25, 0]],
    ]);
  }, 60_000);

  it('a spawn trigger: the east vent on mina_sahil_1', () => {
    const w = world('mina_sahil_1_buildup');
    // Both bodies' points, (38,13) and (39,13), and the tiles round the first: (39,12) is then the nearest open tile to
    // each of them. The first takes it; the second takes its next nearest, (40,13).
    for (const [x, y] of [[38, 13], [39, 13], [38, 12], [37, 13], [38, 14], [37, 12]]) w.sim.setBlocked(x, y, true);
    // any friendly unit entering held_east (x 34..46, y 4..14) opens the vent
    w.sim.queueCommand({ kind: 'move', ids: [0], x: 35 * 65536 + 32768, y: 9 * 65536 + 32768 });
    const got = arrivals(w, 2400);
    expect(got.map((a) => [a.unit, a.tile])).toEqual([
      ['militia_cell', [39, 12]],
      ['militia_cell', [40, 13]],
    ]);
  }, 60_000);

  it('a reinforce trigger with a loaded carrier: the carrier moves, and so does a rider whose spread tile is closed', () => {
    // No shipped field-works mission reinforces, so the trigger is added to umm_zeitoun_4. (24,45) and (25,44) closed:
    // the carrier takes (24,44), and the second squad's spread tile beside it, (25,44), is shut.
    const base = missionStage('umm_zeitoun_4_clearance').mission;
    const mission = structuredClone(base) as MissionJson;
    const added = {
      id: 'test_reinforce',
      on: { kind: 'timer_s', value: 2 },
      do: { kind: 'reinforce', units: [{ unit: 'apc_eitan', count: 1, at: [24, 45], passengers: [{ unit: 'inf_squad', count: 2 }] }] },
    };
    (mission as { triggers?: unknown[] }).triggers = [...(mission.triggers ?? []), added];
    const w = world('umm_zeitoun_4_clearance', mission);
    w.sim.setBlocked(24, 45, true);
    w.sim.setBlocked(25, 44, true);
    const got = arrivals(w, 200);
    expect(got.map((a) => a.unit)).toEqual(['apc_eitan', 'inf_squad', 'inf_squad']);
    expect(got[0].tile).toEqual([24, 44]);
    expect(got.slice(1).map((a) => w.sim.state.carriedBy[a.id])).toEqual([got[0].id, got[0].id]);
  }, 60_000);

  it('a carrier moved to the map edge: its riders are seated, wherever their spread would have put them', () => {
    // umm_zeitoun_4 is 48 wide. The carrier's tile (46,44) and the two nearer tiles of lower index are closed, so it
    // takes (47,44), the last column. A second squad's spread tile is then (48,44), off the map.
    const base = missionStage('umm_zeitoun_4_clearance').mission;
    const mission = structuredClone(base) as MissionJson;
    const added = {
      id: 'test_reinforce_edge',
      on: { kind: 'timer_s', value: 2 },
      do: { kind: 'reinforce', units: [{ unit: 'apc_eitan', count: 1, at: [46, 44], passengers: [{ unit: 'inf_squad', count: 2 }] }] },
    };
    (mission as { triggers?: unknown[] }).triggers = [...(mission.triggers ?? []), added];
    const w = world('umm_zeitoun_4_clearance', mission);
    for (const [x, y] of [[46, 44], [46, 43], [45, 44]]) w.sim.setBlocked(x, y, true);
    const got = arrivals(w, 200);
    expect(got.map((a) => a.unit)).toEqual(['apc_eitan', 'inf_squad', 'inf_squad']);
    expect(got.map((a) => a.tile)).toEqual([[47, 44], [47, 44], [47, 44]]);
    expect(got.slice(1).map((a) => w.sim.state.carriedBy[a.id])).toEqual([got[0].id, got[0].id]);
  }, 60_000);

  it('a starting carrier with a rider on closed ground still stops the load', () => {
    const base = missionStage('umm_zeitoun_4_clearance').mission;
    const mission = structuredClone(base) as MissionJson;
    const force = (mission as unknown as { starting_force: unknown[] }).starting_force;
    force.push({ unit: 'apc_eitan', count: 1, at: [46, 44], passengers: [{ unit: 'inf_squad', count: 2 }] });
    const w = stage('umm_zeitoun_4_clearance', mission);
    w.sim.setBlocked(47, 44, true);
    expect(() => w.rt.start()).toThrow(/inf_squad body 2 of 2 spawns at \(47,44\), which is blocked/);
  });

  it('a wave marker closed before mission start still stops the load', () => {
    const w = stage('mina_sahil_1_buildup');
    w.sim.setBlocked(20, 0, true);
    expect(() => w.rt.start()).toThrow(/militia_cell body 1 of 2 spawns at \(20,0\), which is blocked/);
  });
});

// A `spawn` or `reinforce` point has no check at load (a wave's `from` has one), so a point authored on closed ground
// now moves the body instead of failing when the trigger fires. This walk keeps a shipped mistake loud.
describe('GH-3310: every shipped spawn and reinforce point is open at mission start', () => {
  interface Placed {
    unit: string;
    count: number;
    marker?: string;
    at?: [number, number];
    stance?: { kind?: string };
    in_tunnel?: string;
  }
  const bodiesOf = (m: MissionJson): Placed[] =>
    (m.triggers ?? []).flatMap((t) => (t.do.kind === 'spawn' || t.do.kind === 'reinforce' ? ((t.do.units ?? []) as unknown as Placed[]) : []));
  const withArrivals = Object.values(missions as Record<string, MissionJson>)
    .filter((m) => bodiesOf(m).length > 0)
    .map((m) => m.id)
    .sort();

  it('finds the missions (the loop below is not vacuous)', () => {
    expect(withArrivals.length).toBeGreaterThanOrEqual(10);
  });

  for (const id of withArrivals) {
    it(id, () => {
      const s = missionStage(id);
      const ctx = s.context({});
      // after start(), so a structure the mission itself places counts as closed ground
      new MissionRuntime(s.sim, s.mission, ctx).start();
      const closed: string[] = [];
      for (const p of bodiesOf(s.mission)) {
        if (p.stance?.kind === 'garrison' || p.in_tunnel !== undefined) continue;
        const marker = p.marker === undefined ? undefined : ctx.markers[p.marker];
        const at = marker !== undefined ? [marker[0] + 0.5, marker[1] + 0.5] : p.at;
        expect(at, `${id}: ${p.unit} has a position`).toBeDefined();
        const mask = s.sim.unitTypes[ctx.typeIdOf(p.unit)].moveDomain === 1 ? s.sim.blockedVehicle : s.sim.blocked;
        for (let k = 0; k < p.count; k++) {
          const x = Math.floor((at?.[0] ?? 0) + (k % 3) * 1.25);
          const y = Math.floor((at?.[1] ?? 0) + Math.floor(k / 3) * 1.25);
          if (mask[y * s.sim.width + x] !== 0) closed.push(`${p.unit} body ${k + 1} at (${x},${y})`);
        }
      }
      expect(closed).toEqual([]);
    });
  }
});
