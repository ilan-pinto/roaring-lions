// GH-2: the escort objective's DATA CONTRACT, end to end. One literal mission goes through the JSON schema (the gate
// `validate:data` runs) and then the SAME object goes into the runtime, so the schema and the runtime cannot drift
// apart again: the first cut let the runtime read a `tag` on a starting_force placement that the schema refused.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { fx, MissionRuntime, Sim, TICKS_PER_SECOND, type MissionJson, type UnitTypeJson } from '@lions/sim';
import { objectiveFailures } from '../validate_objectives.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const load = (rel: string): object => JSON.parse(readFileSync(join(ROOT, rel), 'utf8')) as object;

const validate = (() => {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  ajv.addSchema(load('data/schemas/common.schema.json'));
  return ajv.compile(load('data/schemas/mission.schema.json'));
})();

const SQUAD: UnitTypeJson = {
  id: 'ec_squad',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.5 },
  sensors: { optics: 1.0, sight_tiles: 8, signature: 0.6 },
  weapons: [],
};

interface Fixture {
  [key: string]: unknown;
  starting_force: Record<string, unknown>[];
  objectives: Record<string, unknown>[];
}
/** A whole, valid mission carrying one escort: the engineers (tag `vip`) are to reach the `pump` zone. */
function mission(): Fixture {
  return {
    id: 'escort_contract',
    town: 'beit_sahwan',
    phase: 'subterranean',
    map: { file: 'none' },
    ledger: { requires: [], produces: [] },
    time_limit_s: 600,
    starting_force: [
      { unit: 'ec_squad', count: 1, at: [3, 5], tag: 'vip' },
      { unit: 'ec_squad', count: 1, at: [3, 8] },
    ],
    objectives: [{ id: 'vip', type: 'escort', primary: true, target: 'vip', zone: 'pump', text: 'Bring the engineers to the pump house' }],
  };
}

function runtimeFor(fixture: Fixture): { sim: Sim; runtime: MissionRuntime } {
  const sim = new Sim({ seed: 2, width: 28, height: 12, capacity: 16 });
  const ids = new Map<string, number>([[SQUAD.id, sim.addUnitType(SQUAD)]]);
  const runtime = new MissionRuntime(sim, fixture as unknown as MissionJson, {
    typeIdOf: (u) => {
      const t = ids.get(u);
      if (t === undefined) throw new Error(`unknown unit ${u}`);
      return t;
    },
    markers: {},
    zones: { pump: [20, 2, 5, 7] },
  });
  runtime.start();
  return { sim, runtime };
}

describe('the escort data contract (GH-2)', () => {
  it('the mission passes the schema', () => {
    const ok = validate(mission());
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  it('and the very same object plays: the engineers walk to the zone and the objective completes', () => {
    const m = mission();
    expect(validate(m)).toBe(true);
    const { sim, runtime } = runtimeFor(m);
    sim.queueCommand({ kind: 'move', ids: [0], x: fx.from(21.5), y: fx.from(5.5) });
    const done: string[] = [];
    for (let t = 0; t < 60 * TICKS_PER_SECOND && runtime.result === 'ongoing'; t++) {
      for (const e of runtime.step(sim.tick())) if (e.kind === 'objective') done.push(`${e.id}:${e.status}`);
    }
    expect(done).toEqual(['vip:complete']);
    expect(runtime.result).toBe('victory');
  });

  it('the schema still bites: a stray key on a starting_force item is refused, and a tag must be a string', () => {
    const stray = mission();
    stray.starting_force[0].bogus = 1;
    expect(validate(stray)).toBe(false);
    const numeric = mission();
    numeric.starting_force[0].tag = 7;
    expect(validate(numeric)).toBe(false);
  });

  describe('the loss tolerance and the wait (GH-1439)', () => {
    /** The engineers, two of them 8 tiles out, and a work objective the escort waits on; both new fields on the escort. */
    function withFields(): Fixture {
      const m = mission();
      m.starting_force = [
        { unit: 'ec_squad', count: 2, at: [12, 5], tag: 'vip' },
        { unit: 'ec_squad', count: 1, at: [3, 9] },
      ];
      m.objectives = [
        { id: 'vip', type: 'escort', primary: true, target: 'vip', zone: 'pump', fail_after_losses: 2, until: ['work'], text: 'Bring the engineers to the pump house' },
        { id: 'work', type: 'survive_until', primary: true, seconds: 10 },
      ];
      return m;
    }
    it('passes the schema', () => {
      const ok = validate(withFields());
      expect(validate.errors ?? []).toEqual([]);
      expect(ok).toBe(true);
    });
    it('and the very same object plays: the escort waits for the work, then completes with the engineers in the zone', () => {
      const m = withFields();
      expect(validate(m)).toBe(true);
      const { sim, runtime } = runtimeFor(m);
      sim.queueCommand({ kind: 'move', ids: [0, 1], x: fx.from(21.5), y: fx.from(5.5) });
      const done: string[] = [];
      for (let t = 0; t < 90 * TICKS_PER_SECOND && runtime.result === 'ongoing'; t++) {
        for (const e of runtime.step(sim.tick())) if (e.kind === 'objective') done.push(`${e.id}:${e.status}`);
      }
      expect(done).toEqual(['work:complete', 'vip:complete']); // the work first, the escort on the same tick, never before
      expect(runtime.result).toBe('victory');
    });
    it('the schema still bites: until [], fail_after_losses 0 or 1.5, until not a list of strings, a repeated id', () => {
      const bad = (patch: Record<string, unknown>): boolean => {
        const m = withFields();
        Object.assign(m.objectives[0], patch);
        return validate(m) as boolean;
      };
      expect(bad({ until: [] })).toBe(false);
      expect(bad({ fail_after_losses: 0 })).toBe(false);
      expect(bad({ fail_after_losses: 1.5 })).toBe(false);
      expect(bad({ until: 'work' })).toBe(false);
      expect(bad({ until: ['work', 'work'] })).toBe(false);
      expect(bad({})).toBe(true);
    });
    it('and either field on any other type is refused', () => {
      for (const patch of [{ fail_after_losses: 1 }, { until: ['vip'] }]) {
        const m = withFields();
        Object.assign(m.objectives[1], patch);
        expect(validate(m), JSON.stringify(patch)).toBe(false);
      }
    });
  });

  describe('the deadline (GH-3189)', () => {
    /** Two engineers 8 tiles out, an escort that waits on a 10 s work and must be home by `seconds`. */
    function withDeadline(seconds: unknown): Fixture {
      const m = mission();
      m.starting_force = [
        { unit: 'ec_squad', count: 2, at: [12, 5], tag: 'vip' },
        { unit: 'ec_squad', count: 1, at: [3, 9] },
      ];
      m.objectives = [
        { id: 'vip', type: 'escort', primary: true, target: 'vip', zone: 'pump', until: ['work'], seconds, text: 'Bring the engineers to the pump house' },
        { id: 'work', type: 'survive_until', primary: true, seconds: 10 },
      ];
      return m;
    }
    const play = (m: Fixture, walk: boolean): { done: string[]; result: string } => {
      const { sim, runtime } = runtimeFor(m);
      if (walk) sim.queueCommand({ kind: 'move', ids: [0, 1], x: fx.from(21.5), y: fx.from(5.5) });
      const done: string[] = [];
      for (let t = 0; t < 90 * TICKS_PER_SECOND && runtime.result === 'ongoing'; t++) {
        for (const e of runtime.step(sim.tick())) if (e.kind === 'objective') done.push(`${e.id}:${e.status}@${e.tick}`);
      }
      return { done, result: runtime.result };
    };
    it('passes the schema, and the very same object plays both ways: home in time it completes, left out it fails on the deadline tick', () => {
      const m = withDeadline(30);
      expect(validate(m)).toBe(true);
      expect(validate.errors ?? []).toEqual([]);
      const home = play(m, true);
      expect(home.done.map((d) => d.split('@')[0])).toEqual(['work:complete', 'vip:complete']);
      expect(home.result).toBe('victory');
      const out = play(withDeadline(30), false);
      expect(out.done).toEqual(['work:complete@200', 'vip:failed@600']);
      expect(out.result).toBe('defeat');
    });
    it('the schema refuses seconds on an escort with no until, and a deadline that is not a whole number of at least 1', () => {
      const noUntil = withDeadline(30);
      delete noUntil.objectives[0].until;
      expect(validate(noUntil)).toBe(false);
      expect(validate(withDeadline(0))).toBe(false);
      expect(validate(withDeadline(1.5))).toBe(false);
      // Controls: the same escort with neither field, and one with an until and no deadline, both pass.
      const bare = withDeadline(30);
      delete bare.objectives[0].until;
      delete bare.objectives[0].seconds;
      expect(validate(bare)).toBe(true);
      const waits = withDeadline(30);
      delete waits.objectives[0].seconds;
      expect(validate(waits)).toBe(true);
    });
    // The validator's floor under a deadline copies three runtime defaults (validate_objectives.mjs, EARLIEST_FINISH_DEFAULT_S).
    // This plays them: with no `seconds`, a capture held from the first tick completes at 10 s, a hold_for and a survive_until at
    // 60 s. Then the same three objects go through the validator, which refuses a deadline one second short of each.
    it("the runtime's default clocks are the ones the validator's floor assumes: capture 10 s, hold_for and survive_until 60 s", () => {
      const m = mission();
      m.starting_force = [{ unit: 'ec_squad', count: 1, at: [21, 5] }];
      const clocks = [
        { id: 'take', type: 'capture', primary: true, target: 'pump' },
        { id: 'keep', type: 'hold_for', primary: true, target: 'pump' },
        { id: 'last', type: 'survive_until', primary: true },
      ];
      m.objectives = clocks;
      expect(play(m, false).done).toEqual(['take:complete@200', 'keep:complete@1200', 'last:complete@1200']);
      const floor = (id: string, seconds: number): string[] => {
        const vip = { id: 'vip', type: 'escort', primary: true, target: 'vip', zone: 'pump', until: [id], seconds };
        const mi = { starting_force: [{ unit: 'ec_squad', count: 1, at: [3, 5], tag: 'vip' }], objectives: [vip, ...clocks] };
        return objectiveFailures(vip, mi, { zones: { pump: [20, 2, 5, 7] } }, 'fx.json');
      };
      for (const [id, at] of [['take', 10], ['keep', 60], ['last', 60]] as const) {
        expect(floor(id, at - 1), id).toEqual([`fx.json: escort "vip" deadline of ${at - 1} s comes before "${id}" can finish (${at} s), so the escort could only fail`]);
        expect(floor(id, at), id).toEqual([]);
      }
    });
    it('and the runtime refuses the same object the schema refuses', () => {
      const noUntil = withDeadline(30);
      delete noUntil.objectives[0].until;
      expect(() => runtimeFor(noUntil)).toThrow(/escort "vip" takes seconds only with an until/);
    });
  });

  it('a zone is typed as a string on any objective', () => {
    const m = mission();
    m.objectives[0].zone = 5;
    expect(validate(m)).toBe(false);
  });
});
