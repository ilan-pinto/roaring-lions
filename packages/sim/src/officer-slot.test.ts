import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import type { LedgerRosterEntry, MissionEvent, MissionRuntime } from './mission';
import { MAYA, OR_AMBULANCE_ID, OR_LEDGER, OR_OFFICER_ID, OR_SQUAD_ID, OR_TANK_0, RONEN, officerRuntimeWorld, type OfficerRuntimeWorld } from './officer-runtime-world.test-helper';
import { RUNTIME_SNAPSHOT_SCHEMA } from './runtime-snapshot-schema';
import { encodeRuntimeSection, officerRuntime, runtimeSchemaDigest, runtimeSchemaDigestOf } from './runtime-snapshot';
import { SNAPSHOT_FIXED_HEADER_BYTES, encodeSim, restoreSim } from './snapshot';

// GH-298 (officers S7, the build plan GH-2796): the mission's officer slot. Who may fill it, where he stands, and every count
// he must stay out of: credits, losses, the wipe, the roster. Then the `when: 'officer'` runtime row and the digest fold.

const types = (w: OfficerRuntimeWorld): string[] => Array.from({ length: w.sim.entityCount }, (_, id) => w.sim.unitTypes[w.sim.state.typeIdx[id]].id);
const at = (w: OfficerRuntimeWorld, id: number): [number, number] => [w.sim.state.posX[id] / 65536, w.sim.state.posY[id] / 65536];
/** Plays to the end (20 s, 400 ticks) and hands back the `missionEnd`. */
function end(w: OfficerRuntimeWorld): Extract<MissionEvent, { kind: 'missionEnd' }> {
  const e = w.step(401).find((x) => x.kind === 'missionEnd');
  if (e?.kind !== 'missionEnd') throw new Error('the mission did not end');
  return e;
}
const rosterTypes = (e: { ledger: Record<string, unknown> }): string[] => (e.ledger['roster.surviving_units'] as LedgerRosterEntry[]).map((r) => r.type);
const lostWritten = (e: { ledger: Record<string, unknown> }): number => (e.ledger['campaign.mission_results'] as Record<string, { lost: number }>)['officer_world'].lost;
const FORCE = ['or_tank', 'or_tank', 'or_squad', 'or_ambulance', 'or_cell', 'or_cell'];

describe('officers S7: the slot', () => {
  it('spawns him last, on side 0, on clear ground beside the first placement, and nobody else moves', () => {
    const w = officerRuntimeWorld(MAYA);
    expect(types(w)).toEqual([...FORCE, 'or_maya']);
    expect(w.sim.state.side[OR_OFFICER_ID]).toBe(0);
    const plain = officerRuntimeWorld();
    for (let id = 0; id < OR_OFFICER_ID; id++) expect(at(w, id), `body ${id}`).toEqual(at(plain, id));
    // The first tank stands at (4, 4) itself, a hull 2 long and 1 wide, so he is beside it, not in it.
    const [x, y] = at(w, OR_OFFICER_ID);
    const off = Math.hypot(x - 4, y - 4);
    expect(off).toBeGreaterThanOrEqual(1.5);
    expect(off).toBeLessThan(4);
  });

  it('never stands him on a squad, which has no footprint: Maya a tile off it, Ronen\'s hull a tile and a half', () => {
    const first = (officer: typeof MAYA, terrain?: Parameters<typeof officerRuntimeWorld>[3]): number[] => {
      const w = officerRuntimeWorld(officer, { starting_force: [{ unit: 'or_squad', count: 1, at: [20.5, 4.5] }, { unit: 'or_tank', count: 1, at: [4.5, 4.5] }] }, {}, terrain);
      const id = w.sim.entityCount - 1;
      expect(w.sim.unitTypes[w.sim.state.typeIdx[id]].isOfficer).toBe(true);
      return at(w, id);
    };
    expect(first(MAYA)).toEqual([20.5, 3.5]);
    expect(first({ unit: 'or_ronen' })).toEqual([20.5, 2.5]);
    // North, east and south of the squad are walled: he goes round by the west, never through.
    const walls = [[20, 3], [21, 4], [20, 5], [19, 3], [19, 5]];
    const walled = (sim: Parameters<NonNullable<Parameters<typeof officerRuntimeWorld>[3]>>[0]): void => { for (const [x, y] of walls) sim.setBlocked(x, y, true); };
    expect(first(MAYA, walled)).toEqual([19.5, 4.5]);
    expect(first({ unit: 'or_ronen' }, walled)).toEqual([18.5, 4.5]);
  });

  it('walks a hull round boulders, which are open ground to Maya on foot', () => {
    const beside = (officer: typeof MAYA): number[] => {
      const w = officerRuntimeWorld(officer, { starting_force: [{ unit: 'or_squad', count: 1, at: [20.5, 4.5] }] }, {}, (sim) => { for (const y of [2, 3]) sim.setBoulder(20, y, true); });
      return at(w, w.sim.entityCount - 1);
    };
    expect(beside(MAYA)).toEqual([20.5, 3.5]);
    expect(beside({ unit: 'or_ronen' })).toEqual([22.5, 4.5]); // north is shut to him, so he goes east
  });

  it.each(['carriedBy', 'garrisonedIn', 'tunnelIn'] as const)('a body in %s is not on the ground, so he may stand there', (column) => {
    const start = (inside: boolean): number[] => {
      const w = officerRuntimeWorld(MAYA, { officer_at: 'command_post' }, OR_LEDGER, (sim) => {
        const other = sim.spawn(sim.unitTypes.findIndex((t) => t.id === 'or_squad'), 0, fx.from(10.5), fx.from(3.5));
        if (inside) sim.state[column][other] = 0;
      });
      return at(w, w.sim.entityCount - 1);
    };
    expect(start(true)).toEqual([10.5, 3.5]);
    expect(start(false)).not.toEqual([10.5, 3.5]);
  });

  it('stands him at `officer_at` when the mission names a marker', () => {
    expect(at(officerRuntimeWorld(MAYA, { officer_at: 'command_post' }), OR_OFFICER_ID)).toEqual([10.5, 3.5]);
  });

  it('refuses a mission with no slot, a type that is no officer, a unit the force does not field and an unknown marker', () => {
    expect(() => officerRuntimeWorld(MAYA, { officer_slots: 0 })).toThrow(/no officer slot/);
    expect(() => officerRuntimeWorld(MAYA, { officer_slots: undefined })).toThrow(/no officer slot/);
    expect(() => officerRuntimeWorld({ unit: 'or_squad' })).toThrow(/carries no officer block/);
    expect(() => officerRuntimeWorld({ unit: 'or_ronen', replaces: 'or_cell' })).toThrow(/fields none that is free/);
    expect(() => officerRuntimeWorld(MAYA, { officer_at: 'nowhere' })).toThrow(/unknown marker "nowhere"/);
  });

  it('an empty slot changes nothing: the same world, the same hash and the same digest as a mission with no slot', () => {
    const none = officerRuntimeWorld(undefined, { officer_slots: undefined });
    for (const w of [officerRuntimeWorld(), officerRuntimeWorld(null)]) {
      expect(types(w)).toEqual(FORCE);
      expect(w.rt.digest()).toBe(none.rt.digest());
      expect(w.sim.hash()).toBe(none.sim.hash());
      expect(w.rt.officerOutcome()).toEqual({ fielded: false, alive: false });
    }
  });
});

describe('officers S7: N-2, the command tank takes the place of one tank', () => {
  it('fields one tank fewer, and the crew he displaced stays in the pool and comes home on the roster', () => {
    const w = officerRuntimeWorld(RONEN);
    expect(types(w)).toEqual(['or_tank', 'or_squad', 'or_ambulance', 'or_cell', 'or_cell', 'or_ronen']);
    expect(w.rt.startingCount).toBe(3);
    const e = end(w);
    // The first draw is the veteran's, so the green crew is the one that never left the pool.
    const tanks = (e.ledger['roster.surviving_units'] as LedgerRosterEntry[]).filter((r) => r.type === 'or_tank');
    expect(tanks.map((r) => r.missions)).toEqual([5, 1]);
  });

  it('counts what a thin roster would field: he never comes on top of the last tank', () => {
    const roster = (n: number) => ({ 'roster.surviving_units': [1, 2, 3].slice(0, n).map((missions) => ({ type: 'or_tank', veterancy: 0, missions, kills: 0 })) });
    const tanks = (officer: typeof RONEN | undefined, n: number): number => types(officerRuntimeWorld(officer, {}, roster(n))).filter((t) => t === 'or_tank').length;
    expect([0, 1, 2, 3].map((n) => tanks(undefined, n))).toEqual([1, 1, 2, 2]);
    expect([0, 1, 2, 3].map((n) => tanks(RONEN, n))).toEqual([0, 0, 1, 1]);
    // Two placements drawing on one pool: the crew he displaced is not drawn by the second, and still comes home.
    const two = { starting_force: [4, 9].map((y) => ({ unit: 'or_tank', count: 2, at: [4, y] as [number, number], from_ledger: true })) };
    const [plain, led] = [officerRuntimeWorld(undefined, two, roster(3)), officerRuntimeWorld(RONEN, two, roster(3))];
    expect([plain, led].map((w) => types(w).filter((t) => t === 'or_tank').length)).toEqual([3, 2]);
    expect([plain, led].map((w) => rosterTypes(end(w)))).toEqual([['or_tank', 'or_tank', 'or_tank'], ['or_tank', 'or_tank', 'or_tank']]);
  });

  it('never replaces a tagged or a grouped placement: the next free one, else he is refused', () => {
    for (const name of [{ tag: 'column' }, { group: 'column' }]) {
      const named = { unit: 'or_tank', count: 1, at: [4, 4] as [number, number], ...name };
      const w = officerRuntimeWorld(RONEN, { starting_force: [named, { unit: 'or_tank', count: 1, at: [8, 4] }] });
      expect(types(w)).toEqual(['or_tank', 'or_cell', 'or_cell', 'or_ronen']);
      expect(at(w, 0)).toEqual([4, 4]);
      expect(() => officerRuntimeWorld(RONEN, { starting_force: [named] })).toThrow(/fields none that is free of a tag and a group/);
    }
  });

  it('refuses to take the place of the only body the force fields: an officer alone has lost, and no wipe would say so', () => {
    const only = { starting_force: [{ unit: 'or_tank', count: 2, at: [4, 4] as [number, number], from_ledger: true }] };
    // No tank on the roster, so the placement of two fields one, and he would take its place.
    expect(() => officerRuntimeWorld(RONEN, only, { 'roster.surviving_units': [] })).toThrow(/replaces the only body of the starting force/);
    expect(types(officerRuntimeWorld(RONEN, only))).toEqual(['or_tank', 'or_cell', 'or_cell', 'or_ronen']);
    // On top of the force he takes nobody's place.
    expect(types(officerRuntimeWorld({ unit: 'or_ronen' }, only, { 'roster.surviving_units': [] }))).toEqual(['or_tank', 'or_cell', 'or_cell', 'or_ronen']);
  });

  it('a placement of one is his whole', () => {
    const w = officerRuntimeWorld(RONEN, { starting_force: [{ unit: 'or_tank', count: 1, at: [4, 4], from_ledger: true }, { unit: 'or_squad', count: 1, at: [8, 12] }] });
    expect(types(w)).toEqual(['or_squad', 'or_cell', 'or_cell', 'or_ronen']);
    expect(at(w, 3)).toEqual([4, 4]); // nobody stands where the tank would have
  });
});

describe('officers S7: he is not scored', () => {
  it('credits never see him: the starting force and its homecoming are the same with him alive, dead or absent', () => {
    const seen = (w: OfficerRuntimeWorld): number[] => [w.rt.startingCount, w.rt.startingHome];
    const w = officerRuntimeWorld(MAYA);
    expect(seen(w)).toEqual([4, 4]);
    w.sim.debugKill(OR_OFFICER_ID);
    expect(seen(w)).toEqual([4, 4]);
    expect(seen(officerRuntimeWorld())).toEqual([4, 4]);
  });

  it('`lostByType` and the ledger\'s `lost` skip him, and still count a unit that died beside him', () => {
    const w = officerRuntimeWorld(MAYA);
    w.sim.debugKill(OR_OFFICER_ID);
    w.sim.debugKill(OR_TANK_0);
    expect(w.rt.lostByType()).toEqual({ or_tank: 1 });
    expect(w.rt.fieldedCount).toBe(4); // telemetry reads it beside the losses, so it leaves him out too
    expect(lostWritten(end(w))).toBe(1);
  });

  it('`roster.surviving_units` holds no officer, and neither do the survivors, whether he lived or fell', () => {
    for (const falls of [false, true]) {
      const w = officerRuntimeWorld(MAYA);
      if (falls) w.sim.debugKill(OR_OFFICER_ID);
      w.sim.debugKill(OR_SQUAD_ID);
      const e = end(w);
      expect(e.result).toBe('victory');
      expect(w.sim.state.alive[OR_OFFICER_ID]).toBe(falls ? 0 : 1);
      expect(rosterTypes(e).sort()).toEqual(['or_ambulance', 'or_tank', 'or_tank']);
      expect([...e.survivors].sort()).toEqual(['or_ambulance', 'or_tank', 'or_tank']);
      expect(w.rt.officerOutcome()).toEqual({ fielded: true, alive: !falls });
    }
  });

  it('an officer alone has lost: the wipe ignores him', () => {
    const w = officerRuntimeWorld(MAYA);
    for (let id = 0; id < 4; id++) w.sim.debugKill(id);
    expect(w.sim.state.alive[OR_OFFICER_ID]).toBe(1);
    w.step(1);
    expect(w.rt.result).toBe('defeat');
    expect(w.rt.defeatCause).toBe('force_destroyed');
  });

  it('and his fall with the force standing ends nothing', () => {
    const w = officerRuntimeWorld(MAYA);
    w.sim.debugKill(OR_OFFICER_ID);
    w.step(1);
    expect(w.rt.result).toBe('ongoing');
  });
});

describe('officers S7: the men of his team (D2)', () => {
  /** Both of Maya's men are shot down and evacuated: the first falls from her team, the last with it (parent -1). */
  function bothRescued(): { w: OfficerRuntimeWorld; men: number[] } {
    const w = officerRuntimeWorld(MAYA);
    const men: number[] = [];
    w.sim.addEvacPoint(0, w.sim.state.posX[OR_AMBULANCE_ID], w.sim.state.posY[OR_AMBULANCE_ID]);
    for (const hp of [200, 200]) {
      men.push(w.sim.entityCount);
      w.hit(OR_OFFICER_ID, hp);
      expect(w.sim.embarkAtSpawn(OR_AMBULANCE_ID, men[men.length - 1])).toBe(true);
    }
    return { w, men };
  }

  // A fallen man is an entity of his own (`wounded`), and no such body is ever in `playerIds`, so the roster, `lost` and
  // `lostByType`, which walk `playerIds`, cannot hold him. This pins the RESULT the lead's D2 asks for: whoever one day puts
  // the wounded on the roster meets it red, and has S3's `bornOfOfficer` column to tell these men by.
  it('a rescued man of Maya\'s team is not on the roster, nor lost, nor a survivor', () => {
    const { w, men } = bothRescued();
    const e = end(w);
    expect(men.map((m) => w.sim.state.bornOfOfficer[m])).toEqual([OR_OFFICER_ID, OR_OFFICER_ID]);
    expect(men.map((m) => [w.sim.state.alive[m], w.sim.state.removed[m]]), 'both taken out alive').toEqual([[0, 1], [0, 1]]);
    expect(e.result).toBe('victory');
    expect(rosterTypes(e).filter((t) => t === 'or_wounded' || t === 'or_maya')).toEqual([]);
    expect(e.survivors.filter((t) => t === 'or_wounded' || t === 'or_maya')).toEqual([]);
    expect(Object.keys(w.rt.lostByType()).filter((t) => t === 'or_wounded' || t === 'or_maya')).toEqual([]);
    // Her team is gone though every man of it was saved: she is wounded and sits the next one out.
    expect(w.rt.officerOutcome()).toEqual({ fielded: true, alive: false });
  });
});

/** The runtime schema digest of every shipped mission's runtime but an abducting one (`abduct-snapshot-row.test.ts`). */
const DIGEST_BEFORE = 2496806230; // GH-3374's row `tunnelsSeen` (epoch 12) moved it from 65675699
/** An officer runtime's: the table with `officerIds|when:officer` folded in (measured, then pinned). S6 added
 *  `priorityCalls` and `priorityReadyTick`. Was 2173986392. */
const DIGEST_OFFICER = 1340507428; // the same row: was 4133808249
const headerDigest = (bytes: Uint8Array): number => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(SNAPSHOT_FIXED_HEADER_BYTES - 4, true);
const idsOf = (rt: MissionRuntime): number[] => (rt as unknown as { officerIds: number[] }).officerIds;

describe('officers S7: the `when: officer` runtime row', () => {
  it('is `officerIds`, config: rebuilt by the target\'s own `start()`, never written', () => {
    expect(RUNTIME_SNAPSHOT_SCHEMA.filter((r) => r.when === 'officer').map((r) => [r.name, r.cls])).toEqual([
      ['officerIds', 'config'], ['priorityCalls', 'state'], ['priorityReadyTick', 'state'], // the last two are S6's
    ]);
    const w = officerRuntimeWorld(MAYA);
    expect(JSON.parse(new TextDecoder().decode(encodeRuntimeSection(w.rt, w.sim)))).not.toHaveProperty('officerIds');
  });

  it('belongs to a runtime with an officer in its slot, never to a mission that only offers one', () => {
    expect(officerRuntime(officerRuntimeWorld(MAYA).rt)).toBe(true);
    for (const w of [officerRuntimeWorld(), officerRuntimeWorld(null)]) {
      expect(officerRuntime(w.rt)).toBe(false);
      expect(runtimeSchemaDigestOf(w.rt)).toBe(DIGEST_BEFORE);
      expect(headerDigest(encodeSim(w.sim, {}, w.rt))).toBe(DIGEST_BEFORE);
    }
  });

  it('gives an officer runtime a digest of its own (pinned), and each of the eight kinds a different one', () => {
    const w = officerRuntimeWorld(MAYA);
    expect(runtimeSchemaDigestOf(w.rt)).toBe(DIGEST_OFFICER);
    expect(headerDigest(encodeSim(w.sim, {}, w.rt))).toBe(DIGEST_OFFICER);
    const all = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => runtimeSchemaDigest((k & 1) !== 0, (k & 2) !== 0, (k & 4) !== 0));
    expect(new Set(all).size).toBe(8);
  });

  it('a snapshot with an officer is refused by a world built without him, and the other way round', () => {
    const [a, b] = [officerRuntimeWorld(MAYA), officerRuntimeWorld()];
    expect(() => restoreSim(b.sim, encodeSim(a.sim, {}, a.rt), b.rt)).toThrow(/runtime schema digest differs/);
    const [c, d] = [officerRuntimeWorld(), officerRuntimeWorld(MAYA)];
    expect(() => restoreSim(d.sim, encodeSim(c.sim, {}, c.rt), d.rt)).toThrow(/runtime schema digest differs/);
  });

  it('a restore onto a world built with him goes on exactly as the original', () => {
    const a = officerRuntimeWorld(MAYA);
    a.step(60);
    const b = officerRuntimeWorld(MAYA);
    restoreSim(b.sim, encodeSim(a.sim, {}, a.rt), b.rt);
    expect(idsOf(b.rt)).toEqual([OR_OFFICER_ID]);
    a.step(100);
    b.step(100);
    expect(b.sim.hash()).toBe(a.sim.hash());
    expect(b.rt.digest()).toBe(a.rt.digest());
  });

  it('`digest()` reads the officer\'s id, and only with one in the slot', () => {
    const w = officerRuntimeWorld(MAYA);
    const before = w.rt.digest();
    idsOf(w.rt)[0]--;
    expect(w.rt.digest()).not.toBe(before);
    const none = officerRuntimeWorld();
    const plain = none.rt.digest();
    idsOf(none.rt).push(3);
    expect(none.rt.digest()).toBe(plain);
  });
});
