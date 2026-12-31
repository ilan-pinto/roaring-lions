// GH-3293 (GH-1360 S5c): the foot types' bodies. Each is a circle whose radius is the team's measured idle half-diagonal, rounded up
// to 0.05 tile and held to 0.25-0.45 (the lead's decision D3, 15 Nov 2026; design section 3.1). The measurements and the radii are
// LITERALS here: an oracle imported from the code under test cannot fail (CLAUDE.md). A re-exported mesh that changes a team's
// measured size turns the fresh-measurement test red, and the person re-reads the table; the radius never follows it by itself.
import { describe, expect, it } from 'vitest';
import { units } from '@lions/data';
import { unitFootprintTable } from './perf/unit-footprints';
import { INFANTRY_SPACING } from '../../packages/sim/src/formation';
import { fx, type Fx } from '../../packages/sim/src/fixed';
import { Sim, unitTypeFromJson, type UnitTypeJson } from '../../packages/sim/src/sim';

/** [measured idle half-diagonal in tiles, the radius declared]. Measured with `unitFootprintTable()` on 2026-12-28. */
const FOOT: Record<string, readonly [number, number]> = {
  civilians: [0.151, 0.25], // one figure an entity: 0.20 by the rule, held up to the floor
  ugv_recon_dog: [0.241, 0.25],
  breach_team: [0.289, 0.3], // 0.275 until its two men were moved apart (GH-3141)
  manpad_team: [0.311, 0.35],
  charge_squad: [0.334, 0.35],
  at_team: [0.343, 0.35], // the design's table said 0.45, the rule on November's mesh; the team was re-made since (GH-1706, GH-1847)
  digger_crew: [0.349, 0.35],
  rpg_team: [0.352, 0.4],
  wounded_kdf: [0.357, 0.4],
  militia_cell: [0.36, 0.4],
  wounded_sarim: [0.361, 0.4],
  demo_squad: [0.366, 0.4],
  yahalom_squad: [0.379, 0.4], // the design's table said 0.45; the figure was re-made since (GH-826)
  recoilless_team: [0.399, 0.4],
  moto_rpg: [0.401, 0.45], // a motorcycle drawn as a rigged team: a circle, where GH-421 named it exempt (V-R4, retired)
  inf_medic_squad: [0.426, 0.45],
  mortar_team: [0.43, 0.45],
  // From here the rule's own number is above the ceiling (0.50 to 0.65): held down to 0.45, so two teams on neighbouring
  // formation slots, one tile apart, are not in contact.
  recon_zikit: [0.454, 0.45],
  atgm_cell: [0.479, 0.45], // 0.449 until its two men were moved apart (GH-3133)
  sniper_team: [0.566, 0.45], // 0.532 until its two men were moved apart (GH-3141)
  mortar_crew: [0.552, 0.45],
  inf_squad: [0.553, 0.45],
  inf_grenadier: [0.586, 0.45],
  sarim_rifles: [0.605, 0.45],
  at_nlos_team: [0.624, 0.45],
};
const byId = units as Record<string, UnitTypeJson>;
const all = Object.values(byId);
const circleOf = (u: UnitTypeJson): number | null => {
  const f = u.mobility.footprint;
  return f !== undefined && f.half_length_tiles === f.half_width_tiles && (f.centre_along_tiles ?? 0) === 0 ? f.half_width_tiles : null;
};
/** D3, in twentieths of a tile so nothing rounds: up to the next 0.05, then into 0.25-0.45. */
const ruled = (measured: number): number => Math.min(9, Math.max(5, Math.ceil(measured * 20 - 1e-9))) / 20;

describe('foot footprints (GH-3293, GH-1360 S5c)', () => {
  it('exactly the measured teams declare a circle, each of its literal radius', () => {
    const declared = Object.fromEntries(all.flatMap((u) => (circleOf(u) === null ? [] : [[u.id, circleOf(u)]])));
    expect(declared).toEqual(Object.fromEntries(Object.entries(FOOT).map(([id, [, r]]) => [id, r])));
  });
  it('every ground type has a body: a circle here, or a measured hull (vehicle_footprint.test.ts)', () => {
    for (const u of all) {
      if (u.mobility.domain === 'air') continue;
      expect(u.mobility.footprint, `${u.id} is a ground unit with no footprint`).toBeDefined();
    }
  });
  it('each radius is the ruled rule applied to its measurement', () => {
    for (const [id, [measured, r]] of Object.entries(FOOT)) expect(ruled(measured), id).toBe(r);
    // The rule itself, on literals: up to the next 0.05, the floor, the ceiling, and an exact multiple stays put.
    expect([0.151, 0.25, 0.2501, 0.3, 0.349, 0.4, 0.401, 0.45, 0.454, 0.624].map(ruled)).toEqual([0.25, 0.25, 0.3, 0.3, 0.35, 0.4, 0.45, 0.45, 0.45, 0.45]);
  });
  it('the measurements are today\'s: a fresh unitFootprintTable() agrees to a thousandth of a tile', () => {
    const fresh = new Map(unitFootprintTable().map((r) => [r.unit, r.halfDiagonalTiles]));
    for (const [id, [measured]] of Object.entries(FOOT)) {
      const now = fresh.get(id);
      if (now === null || now === undefined) throw new Error(`${id}: no measurement`);
      const r = ruled(now);
      const what =
        r === FOOT[id][1]
          ? `The rule still gives ${r}: write ${now.toFixed(3)} in FOOT here and nothing else changes`
          : `The rule now gives ${r}, not ${FOOT[id][1]}: write [${now.toFixed(3)}, ${r}] in FOOT here, set ${r} in the unit's "mobility.footprint", ` +
            `then run \`pnpm spacing:census -- --play\` and report the reading on GH-1360`;
      expect(Math.abs(now - measured), `${id} measures ${now.toFixed(3)} tile today and the table here says ${measured}: its mesh changed. ${what}`).toBeLessThan(0.001);
    }
  });
  it('no radius is above half the infantry spacing, so neighbouring formation slots are never in contact', () => {
    for (const u of all) {
      const r = circleOf(u);
      if (r !== null) expect(2 * r, u.id).toBeLessThanOrEqual(INFANTRY_SPACING);
    }
  });
  it('the sim type carries the circle as Q16.16', () => {
    const t = unitTypeFromJson(byId.inf_squad);
    // By hand: 0.45 * 65536 = 29491.2, so 29491; a circle is its own bound.
    expect([t.sepHalfLen, t.sepHalfWid, t.sepCentre, t.sepBound]).toEqual([29491, 29491, 0, 29491]);
    const c = unitTypeFromJson(byId.civilians);
    expect([c.sepHalfLen, c.sepHalfWid]).toEqual([16384, 16384]); // 0.25 * 65536
  });
});

// The shipped types under the GH-421 rules (design section 3.3): no push, stop at contact, and the pairs that must still meet.
// Every expected number is a literal with its arithmetic beside it; raw Q16.16, 65536 a tile.
describe('shipped foot types keep their distance (GH-3293)', () => {
  const f = fx.from;
  const EAST = 0;
  interface Internals {
    sepWait: Uint8Array;
    sepLast: Uint8Array;
    medState: Uint8Array;
    carriedBy: Int32Array;
    applyDamage(t: number, d: Fx, by: number): void;
  }
  const raw = (sim: Sim): Internals => sim as unknown as Internals;
  /** Centre distance in tiles, the test's own measure. */
  const dist = (sim: Sim, a: number, b: number): number =>
    Math.hypot((sim.state.posX[a] - sim.state.posX[b]) / 65536, (sim.state.posY[a] - sim.state.posY[b]) / 65536);
  const world = (seed: number, ...ids: string[]): { sim: Sim; t: Record<string, number> } => {
    const sim = new Sim({ seed, width: 40, height: 20, capacity: 16 });
    const t: Record<string, number> = {};
    for (const id of ids) t[id] = sim.addUnitType(byId[id]);
    return { sim, t };
  };

  it('a rifle squad sent onto a parked rifle squad stops at contact, 0.9 tile off, and the parked one never moves', () => {
    const { sim, t } = world(1, 'inf_squad');
    const parked = sim.spawn(t.inf_squad, 0, f(14.5), f(10.5), EAST);
    const mover = sim.spawn(t.inf_squad, 0, f(8.5), f(10.5), EAST);
    sim.queueCommand({ kind: 'move', ids: [mover], x: f(14.5), y: f(10.5), exact: true });
    let nearest = Infinity;
    for (let tick = 1; tick <= 400; tick++) {
      sim.tick();
      nearest = Math.min(nearest, dist(sim, mover, parked));
      expect([sim.state.posX[parked], sim.state.posY[parked]], `tick ${tick}`).toEqual([f(14.5), f(10.5)]);
    }
    // Two circles of r 0.45 touch at 0.9. A step is 0.045 tile (0.9 tiles/s at 20 Hz), so he ends within one step of contact.
    expect(nearest).toBeGreaterThanOrEqual(0.9 - 1e-3);
    expect(nearest).toBeLessThan(0.9 + 0.045);
    expect(sim.state.moving[mover]).toBe(0); // the leg ended there; it did not wait for the valve
    expect(dist(sim, mover, parked)).toBe(nearest);
  });

  it('a rifle squad boards a parked Namer from its tail with no valve: the boarder and its carrier are exempt', () => {
    const { sim, t } = world(3, 'ifv_namer', 'inf_squad');
    const namer = sim.spawn(t.ifv_namer, 0, f(14.5), f(10.5), EAST); // facing east: the squad comes at its tail
    const squad = sim.spawn(t.inf_squad, 0, f(8.5), f(10.5), EAST);
    sim.queueCommand({ kind: 'load', ids: [squad], carrier: namer });
    let aboard = -1;
    for (let tick = 1; tick <= 300 && aboard < 0; tick++) {
      sim.tick();
      if (raw(sim).carriedBy[squad] === namer) aboard = tick;
      else expect([raw(sim).sepWait[squad], raw(sim).sepLast[squad]], `tick ${tick}`).toEqual([0, 0]);
    }
    // 6 - 1.5 (LOAD_RANGE) = 4.5 tiles at 0.045 a tick: tick 100. Contact at the tail would be 1.67 tiles out, short of it.
    expect(aboard).toBe(100);
  });

  it('a medic squad hands its casualty to a parked ambulance from the tail with no valve (the note on GH-1360)', () => {
    // The ambulance has the Namer's body (half length 1.22, half width 0.69): a medic of r 0.45 meets its tail at
    // 0.53 + 0.69 + 0.45 = 1.67 tiles from its centre, and the hand-over is at 1.5.
    const { sim, t } = world(0x3293, 'inf_squad', 'wounded_kdf', 'sarim_rifles', 'veh_ambulance', 'inf_medic_squad');
    const enemy = sim.spawn(t.sarim_rifles, 1, f(38.5), f(18.5), EAST);
    const squad = sim.spawn(t.inf_squad, 0, f(12.5), f(10.5), EAST);
    // 400 hp over 3 figures: each 134 hp costs a man, who is wounded 6 times in 10. Hit until one is.
    let w = -1;
    for (let hit = 0; hit < 2 && w < 0; hit++) {
      const before = sim.entityCount;
      raw(sim).applyDamage(squad, fx.fromInt(134), enemy);
      if (sim.entityCount > before) w = before;
    }
    expect(w).toBeGreaterThan(0);
    expect(sim.state.typeIdx[w]).toBe(t.wounded_kdf);
    sim.debugKill(squad);
    sim.debugKill(enemy);
    const ambulance = sim.spawn(t.veh_ambulance, 0, f(24.5), f(10.5), EAST);
    const medic = sim.spawn(t.inf_medic_squad, 0, f(8.5), f(10.5), EAST);
    let seated = -1;
    let carrying = 0;
    let nearest = Infinity;
    for (let tick = 1; tick <= 1200 && seated < 0; tick++) {
      sim.tick();
      if (raw(sim).carriedBy[w] === ambulance) seated = tick;
      if (raw(sim).carriedBy[w] !== medic) continue;
      carrying++;
      nearest = Math.min(nearest, dist(sim, medic, ambulance));
      expect([raw(sim).sepWait[medic], raw(sim).sepLast[medic]], `tick ${tick}`).toEqual([0, 0]);
      expect(sim.state.posY[medic], `tick ${tick}`).toBe(f(10.5)); // straight up the axis: never steered off it
    }
    expect(seated).toBeGreaterThan(0);
    expect(carrying).toBeGreaterThan(100);
    expect(nearest).toBeLessThanOrEqual(1.5); // inside contact (1.67), which only the exemption allows with the valve shut
    expect(nearest).toBeGreaterThan(1.4);
  });

  // The jobs whose reach is INSIDE contact, or whose goal another body stands on, are tools/src/foot_jobs.test.ts (GH-3322).
  it('three medic squads hand three casualties to one ambulance: the two behind the first are not left standing', () => {
    // The first medic stands where he handed over. With no rule for it the leg of each one behind him ended at contact with
    // him every tick, the valve's count restarted each time, and they stood loaded for good.
    const big = new Sim({ seed: 0x3293, width: 60, height: 20, capacity: 32 });
    const tb: Record<string, number> = {};
    for (const id of ['inf_squad', 'wounded_kdf', 'sarim_rifles', 'veh_ambulance', 'inf_medic_squad']) tb[id] = big.addUnitType(byId[id]);
    const enemy = big.spawn(tb.sarim_rifles, 1, f(58.5), f(18.5), EAST);
    const wounded: number[] = [];
    for (let k = 0; k < 3; k++) {
      const squad = big.spawn(tb.inf_squad, 0, f(10.5 + 3 * k), f(10.5), EAST);
      for (let hit = 0; hit < 3 && wounded.length === k; hit++) {
        const before = big.entityCount;
        raw(big).applyDamage(squad, fx.fromInt(134), enemy);
        if (big.entityCount > before) wounded.push(before);
      }
      big.debugKill(squad);
    }
    expect(wounded).toHaveLength(3);
    big.debugKill(enemy);
    const ambulance = big.spawn(tb.veh_ambulance, 0, f(34.5), f(10.5), EAST);
    for (let k = 0; k < 3; k++) big.spawn(tb.inf_medic_squad, 0, f(8.5 + 3 * k), f(12.5), EAST);
    const seated = wounded.map(() => -1);
    for (let tick = 1; tick <= 1500; tick++) {
      big.tick();
      wounded.forEach((w, k) => {
        if (seated[k] < 0 && raw(big).carriedBy[w] === ambulance) seated[k] = tick;
      });
    }
    // With no bodies (dev): 830 / 746 / 662. The first to arrive is not held at all; each of the others waits about a
    // second for the valve at the one before him.
    expect(seated).toEqual([852, 762, 662]);
  });
});
