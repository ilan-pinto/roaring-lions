// GH-3332: the report's own reading, on a built mission. It gates the COUNT, never a shipped mission.
import { MissionRuntime, Sim, type MissionContext, type MissionJson, type UnitTypeJson } from '@lions/sim';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { report, watch, type Firing, type Watch } from './empty_triggers';

const SQUAD: UnitTypeJson = {
  id: 'et_squad',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1.5 },
  sensors: { optics: 1.0, sight_tiles: 4, signature: 0.6 },
  weapons: [
    { id: 'rifles', type: 'small_arms', range_tiles: 4, effective_range_tiles: 3, accuracy: 0.6, penetration: 8, damage: 25, suppression: 40, rof_per_min: 300 },
  ],
};
const CARRIER: UnitTypeJson = {
  id: 'et_carrier',
  role: 'apc',
  hull: { hp: 900, armor: { front: 20, side: 15, rear: 10 }, transport_slots: 2 },
  mobility: { speed_tiles_s: 2.2, turn_rate_deg_s: 160 },
  sensors: { optics: 1.0, sight_tiles: 4, signature: 0.8 },
  weapons: [],
};

type Trigger = NonNullable<MissionJson['triggers']>[number];

const push = (over: Partial<Trigger['do']> = {}): Trigger => ({
  id: 'push',
  label: 'The reserve commits',
  on: { kind: 'timer_s', value: 2 },
  do: { kind: 'commit', group: 'reserve', to: 'gate', ...over },
});

const mission = (over: Partial<MissionJson> = {}): MissionJson => ({
  id: 'built',
  map: { file: 'none' },
  ledger: { requires: [], produces: [] },
  objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 600 }],
  starting_force: [{ unit: 'et_squad', count: 1, at: [2, 2] }],
  enemy: { garrison: [{ unit: 'et_squad', count: 2, at: [30, 20], group: 'reserve' }] },
  triggers: [push()],
  ...over,
});

let watching: Watch;
beforeEach(() => {
  watching = watch(() => 0);
});
afterEach(() => watching.restore());

/** Runs the built mission for `seconds`; `before` gets the sim after `start()` and before the first tick. */
function play(m: MissionJson, seconds = 6, before: (sim: Sim) => void = () => {}): Firing[] {
  const sim = new Sim({ seed: 5, width: 40, height: 24, capacity: 32 });
  const types = new Map([SQUAD, CARRIER].map((t) => [t.id, sim.addUnitType(t)] as const));
  const ctx: MissionContext = {
    typeIdOf: (u) => types.get(u) as number,
    markers: { gate: [10, 20] },
    zones: { far: [0, 0, 4, 4] },
  };
  const rt = new MissionRuntime(sim, m, ctx);
  rt.start();
  before(sim);
  for (let t = 0; t < seconds * 20; t++) rt.step(sim.tick());
  return watching.firings();
}

const killSide1 = (sim: Sim): void => {
  for (let i = 0; i < sim.entityCount; i++) if (sim.state.side[i] === 1) sim.debugKill(i);
};

describe('a scripted moment that fires over nobody (GH-3332)', () => {
  it('a trigger on a group killed first reads as empty', () => {
    const [f, ...rest] = play(mission(), 6, killSide1);
    expect(rest).toHaveLength(0);
    expect(f).toMatchObject({ mission: 'built', moment: 'push', group: 'reserve', second: 2, members: 2, alive: 0, reached: 0, why: 'all dead', moved: false });
  });

  it('the same trigger on the living group counts them, and sees them move', () => {
    const [f] = play(mission());
    expect(f).toMatchObject({ alive: 2, reached: 2, why: '', moved: true, watched: 4 });
  });

  it('a group a later wave brings reads as not arrived', () => {
    const late = mission({
      enemy: { waves: [{ at_seconds: 30, units: [{ unit: 'et_squad', count: 2, from: 'gate', group: 'reserve' }] }] },
    });
    expect(play(late)[0]).toMatchObject({ members: 0, alive: 0, reached: 0, why: 'not arrived' });
  });

  it('a zoned order that reaches nobody is empty though the group lives', () => {
    expect(play(mission({ triggers: [push({ zone: 'far' })] }))[0]).toMatchObject({ alive: 2, reached: 0, why: 'outside the zone' });
  });

  it('a dismount with nobody aboard reaches nobody', () => {
    const empty = mission({
      enemy: { garrison: [{ unit: 'et_carrier', count: 1, at: [30, 20], group: 'reserve' }] },
      triggers: [push({ kind: 'dismount', to: undefined })],
    });
    expect(play(empty)[0]).toMatchObject({ alive: 1, reached: 0, why: 'nobody aboard' });
  });

  it('a wave is read with the bodies it brought, and counts their rounds', () => {
    const wave = mission({
      triggers: [],
      enemy: { waves: [{ at_seconds: 1, to: 'gate', say: { speaker: 'Idit', text: 'Contact' }, units: [{ unit: 'et_squad', count: 2, from: 'gate', group: 'raid' }] }] },
      starting_force: [{ unit: 'et_squad', count: 1, at: [11, 20] }],
    });
    const [f] = play(wave);
    expect(f).toMatchObject({ moment: 'wave 1', group: 'raid', second: 1, members: 2, alive: 2, reached: 2 });
    expect(f.shots).toBeGreaterThan(0);
  });

  it('a silent trigger, and one that names no group, are not moments', () => {
    const silent: Trigger = { id: 'quiet', on: { kind: 'timer_s', value: 1 }, do: { kind: 'remove', group: 'reserve' } };
    const spawn: Trigger = { id: 'spawn', label: 'More arrive', on: { kind: 'timer_s', value: 1 }, do: { kind: 'spawn', units: [{ unit: 'et_squad', count: 1, at: [20, 5] }] } };
    expect(play(mission({ triggers: [silent, spawn] }))).toHaveLength(0);
  });

  // The watching wraps private names. A rename must say so, never read as a report with nothing in it.
  it.each([
    ['start', MissionRuntime.prototype],
    ['stepWaves', MissionRuntime.prototype],
    ['spawnPlacement', MissionRuntime.prototype],
    ['tick', Sim.prototype],
  ] as const)('refuses to watch when the method %s is gone', (name, owner) => {
    watching.restore();
    const proto = owner as unknown as Record<string, unknown>;
    const real = proto[name];
    proto[name] = undefined;
    let made: Watch | undefined;
    try {
      expect(() => (made = watch(() => 0))).toThrow(`empty_triggers: no method "${name}" to watch`);
    } finally {
      made?.restore();
      proto[name] = real;
    }
  });

  it.each(['firedTriggers', 'spawnedWaves', 'groups'])('stops a mission whose runtime no longer keeps %s', (field) => {
    watching.restore();
    const proto = MissionRuntime.prototype as unknown as { start(this: Record<string, unknown>): void };
    const real = proto.start;
    proto.start = function (this: Record<string, unknown>): void {
      real.call(this);
      delete this[field];
    };
    const broken = watch(() => 0);
    try {
      expect(() => play(mission())).toThrow('empty_triggers: the mission runtime no longer keeps firedTriggers, spawnedWaves and groups');
    } finally {
      broken.restore();
      proto.start = real;
    }
  });

  it('lists the moments that were empty on some seed first, with the seed count', () => {
    const one = (moment: string, reached: number, run: number): Firing => ({
      mission: 'built', moment, label: moment, kind: 'commit', group: 'reserve', run, second: 2,
      members: 2, alive: reached, reached, shots: 0, moved: reached > 0, why: reached > 0 ? '' : 'all dead', watched: 4,
    });
    const seed = (n: number, a: number, b: number) => ({ seed: n, firings: [one('always', a, 0), one('sometimes', b, 0)], won: { built: n !== 3 } });
    const unplayed = { moment: 'late', label: 'Late', kind: 'commit', group: 'reserve' };
    const text = report([seed(1, 2, 2), seed(2, 2, 0), seed(3, 2, 0)], { built: [], elsewhere: [unplayed] });
    expect(text).toContain('Winning plans that lost on some seed: built on seed 3.');
    expect(text).toContain('Missions with a moment and no winning plan run here: elsewhere.');
    const rows = text.split('\n').filter((l) => l.startsWith('| built |'));
    expect(rows[0]).toContain('| sometimes |');
    expect(rows[0]).toContain('| 2/3 (all dead 2) |');
    expect(rows[1]).toContain('| always |');
    expect(rows[1]).toContain('| 0/3 |');
    expect(text).toContain('1 of 2 moments reach nobody on at least one seed');
  });
});
