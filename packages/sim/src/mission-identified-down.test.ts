import { describe, expect, it } from 'vitest';
import { fx, type Fx } from './fixed';
import { MissionRuntime, type MissionContext, type MissionEvent, type MissionJson } from './mission';
import { Sim, TICKS_PER_SECOND, type SimEvent, type UnitTypeJson } from './sim';

// GH-3015 (the radio-line triggers, GH-1396 X-6): `tag_identified` fires once, the first time the player's side newly
// identifies an enemy unit carrying the tag, and `group_down` once, the first time a member of the group goes down
// wounded. Small worlds, headless, the shape of `tag_killed`'s tests in mission.test.ts. Each case is exactly the
// identification or the wound it names: `identifyTo` is the sim's own authority write, `applyDamage` its one damage path.

const MAN: UnitTypeJson = {
  id: 'ti_man',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 0.9 },
  sensors: { optics: 1, sight_tiles: 3, signature: 0.6 },
  weapons: [],
};
const WOUNDED: UnitTypeJson = {
  id: 'ti_wounded',
  role: 'wounded',
  hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true },
  mobility: { speed_tiles_s: 0.12 },
  sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
};
/** Four men, each of whom falls wounded (chance 1). */
const SQUAD4: UnitTypeJson = { ...MAN, id: 'ti_squad4', hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 }, figures: 4, wounds: { wound_chance: 1, bleed_s: 60, type: 'ti_wounded' } } };
/** One man: his fall is the squad's last man (parent -1, a body of his own). */
const ONE: UnitTypeJson = { ...MAN, id: 'ti_one', hull: { hp: 100, armor: { front: 10, side: 10, rear: 10 }, figures: 1, wounds: { wound_chance: 1, bleed_s: 60, type: 'ti_wounded' } } };
/** One man whose fall always fails the roll (chance 0): killed outright, no body. */
const ONE0: UnitTypeJson = { ...MAN, id: 'ti_one0', hull: { hp: 100, armor: { front: 10, side: 10, rear: 10 }, figures: 1, wounds: { wound_chance: 0, bleed_s: 60, type: 'ti_wounded' } } };
/** One man who goes down IN PLACE (the civilians' shape): the unit itself is the wounded entity. */
const PLACE: UnitTypeJson = { ...MAN, id: 'ti_place', hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, wounds: { wound_chance: 1, bleed_s: 60, type: 'ti_wounded', in_place: true } } };

interface World {
  sim: Sim;
  runtime: MissionRuntime;
  step: (ticks: number) => { sim: SimEvent[]; mission: MissionEvent[] };
}

function makeWorld(mission: Partial<MissionJson>, ctx?: Partial<MissionContext>): World {
  const sim = new Sim({ seed: 0x3015, width: 28, height: 12, capacity: 48 });
  const ids = new Map<string, number>();
  for (const t of [MAN, WOUNDED, SQUAD4, ONE, ONE0, PLACE]) ids.set(t.id, sim.addUnitType(t));
  const runtime = new MissionRuntime(
    sim,
    { id: 'gh3015', map: { file: 'none' }, ledger: { requires: [], produces: [] }, objectives: [{ id: 'noop', type: 'survive_until', primary: true, seconds: 600 }], ...mission },
    {
      typeIdOf: (u) => {
        const t = ids.get(u);
        if (t === undefined) throw new Error(`unknown unit ${u}`);
        return t;
      },
      markers: { gate: [26, 3] },
      zones: {},
      ...ctx,
    },
  );
  runtime.start();
  return {
    sim,
    runtime,
    step: (ticks: number) => {
      const out: { sim: SimEvent[]; mission: MissionEvent[] } = { sim: [], mission: [] };
      for (let i = 0; i < ticks; i++) {
        const se = sim.tick();
        out.sim.push(...se);
        out.mission.push(...runtime.step(se));
      }
      return out;
    },
  };
}

const firedCount = (w: World, ticks: number): number => w.step(ticks).mission.filter((e) => e.kind === 'trigger' && e.id === 'cue').length;
const hit = (sim: Sim, id: number, hp: number): void => {
  (sim as unknown as { applyDamage(t: number, d: Fx, by: number, how: string, weaponId: string): void }).applyDamage(id, fx.fromInt(hp), -1, 'direct', 'ti_round');
};

describe('tag_identified (GH-3015)', () => {
  // Player man 0 at the west edge; enemy men 1 and 2 carry `scout`, man 3 does not. Sight is 3 tiles and the enemy stands at
  // x 26, so nothing is seen unless the test identifies it.
  const SCOUT_A = 1;
  const SCOUT_B = 2;
  const OTHER = 3;
  const base = (tag: string): Partial<MissionJson> => ({
    starting_force: [{ unit: 'ti_man', count: 1, at: [2, 5] }],
    enemy: {
      garrison: [
        { unit: 'ti_man', count: 1, at: [26, 3], tag: 'scout', group: 'hq' },
        { unit: 'ti_man', count: 1, at: [26, 5], tag: 'scout', group: 'hq' },
        { unit: 'ti_man', count: 1, at: [26, 9], group: 'hq' },
      ],
    },
    triggers: [{ id: 'cue', label: 'We have eyes on them', on: { kind: 'tag_identified', tag }, do: { kind: 'dismount', group: 'hq' } }],
  });

  it('the fixture is quiet: nobody is identified for 10 s, and the trigger waits', () => {
    const w = makeWorld(base('scout'));
    expect(firedCount(w, 10 * TICKS_PER_SECOND)).toBe(0);
    for (const id of [SCOUT_A, SCOUT_B, OTHER]) expect(w.sim.contactLevel(0, id)).toBe(0);
  });

  it('fires once, on the first identification of a tagged unit, and not again for the second', () => {
    const w = makeWorld(base('scout'));
    w.sim.identifyTo(0, SCOUT_A);
    expect(firedCount(w, 2)).toBe(1);
    w.sim.identifyTo(0, SCOUT_B);
    expect(firedCount(w, 2 * TICKS_PER_SECOND)).toBe(0); // latched: once
  });

  it("an untagged unit's identification does not fire it", () => {
    const w = makeWorld(base('scout'));
    w.sim.identifyTo(0, OTHER);
    expect(firedCount(w, 2 * TICKS_PER_SECOND)).toBe(0);
  });

  it('a unit that starts the mission already identified (a ledger pre-mark) does not fire it', () => {
    const w = makeWorld(base('scout'), { ledger: { 'intel.marked_positions': ['scout'] } });
    expect(w.sim.contactLevel(0, SCOUT_A)).toBe(2); // the control: the pre-mark is real, in the sim's own book
    expect(firedCount(w, 2 * TICKS_PER_SECOND)).toBe(0);
  });

  it('a pre-marked tag fires nothing while a fresh tag in the same mission still fires', () => {
    // Two tags, one pre-marked by the ledger: only the unmarked one can be newly identified.
    const m = base('scout');
    m.enemy = {
      garrison: [
        { unit: 'ti_man', count: 1, at: [26, 3], tag: 'known', group: 'hq' },
        { unit: 'ti_man', count: 1, at: [26, 5], tag: 'fresh', group: 'hq' },
      ],
    };
    m.triggers = [{ id: 'cue', label: 'We have eyes on them', on: { kind: 'tag_identified', tag: 'fresh' }, do: { kind: 'dismount', group: 'hq' } }];
    const w = makeWorld(m, { ledger: { 'intel.marked_positions': ['known'] } });
    expect(firedCount(w, 2)).toBe(0);
    w.sim.identifyTo(0, 2); // the unmarked unit
    expect(firedCount(w, 2)).toBe(1);
  });

  it("a wave's tag waits for the wave: nothing before it spawns, then it fires on the wave's first sighting", () => {
    const w = makeWorld({
      starting_force: [{ unit: 'ti_man', count: 1, at: [2, 5] }],
      enemy: {
        garrison: [{ unit: 'ti_man', count: 1, at: [26, 9], group: 'hq' }],
        waves: [{ at_seconds: 3, units: [{ unit: 'ti_man', count: 1, from: 'gate', tag: 'scout', group: 'hq' }] }],
      },
      triggers: [{ id: 'cue', label: 'We have eyes on them', on: { kind: 'tag_identified', tag: 'scout' }, do: { kind: 'dismount', group: 'hq' } }],
    });
    w.sim.identifyTo(0, 1); // the untagged garrison man, before the wave exists
    expect(firedCount(w, 2 * TICKS_PER_SECOND)).toBe(0);
    expect(firedCount(w, 2 * TICKS_PER_SECOND)).toBe(0); // past 3 s: the wave stands, unseen
    const scout = 2;
    expect(w.sim.state.alive[scout]).toBe(1);
    w.sim.identifyTo(0, scout);
    expect(firedCount(w, 2)).toBe(1);
  });

  it('a tag nothing carries never fires, though everyone is identified', () => {
    const w = makeWorld(base('nobody'));
    for (const id of [SCOUT_A, SCOUT_B, OTHER]) w.sim.identifyTo(0, id);
    expect(firedCount(w, 5 * TICKS_PER_SECOND)).toBe(0);
  });
});

describe('group_down (GH-3015)', () => {
  // Player man 0 (the control); enemy squad of four, id 1, in group `watch`; enemy squad of four, id 2, in group `other`.
  const mission = (group: string): Partial<MissionJson> => ({
    starting_force: [{ unit: 'ti_man', count: 1, at: [2, 5] }],
    enemy: {
      garrison: [
        { unit: 'ti_squad4', count: 1, at: [26, 3], group: 'watch' },
        { unit: 'ti_squad4', count: 1, at: [26, 9], group: 'other' },
      ],
    },
    triggers: [{ id: 'cue', label: 'A man is down', on: { kind: 'group_down', group }, do: { kind: 'dismount', group: 'other' } }],
  });
  const WATCH = 1;
  const OTHER = 2;

  it('the fixture is quiet: nobody falls for 10 s, and the trigger waits', () => {
    const w = makeWorld(mission('watch'));
    expect(firedCount(w, 10 * TICKS_PER_SECOND)).toBe(0);
  });

  it('fires once, when a man falls from a squad of the group, and not again for the next', () => {
    const w = makeWorld(mission('watch'));
    hit(w.sim, WATCH, 100); // 400 -> 300: one man falls
    expect(firedCount(w, 1)).toBe(1);
    hit(w.sim, WATCH, 100);
    expect(firedCount(w, 2 * TICKS_PER_SECOND)).toBe(0); // latched: once
  });

  it("a man falling from another group's squad does not fire it", () => {
    const w = makeWorld(mission('watch'));
    hit(w.sim, OTHER, 100);
    expect(firedCount(w, 2 * TICKS_PER_SECOND)).toBe(0);
    expect(w.sim.state.woundedAlive[1]).toBe(1); // the control: a man really did fall, on the enemy's side
  });

  it('a hit that does not cross a share boundary leaves nobody down, and the trigger waits', () => {
    const w = makeWorld(mission('watch'));
    hit(w.sim, WATCH, 50);
    expect(firedCount(w, 2 * TICKS_PER_SECOND)).toBe(0);
  });

  it("a group not spawned yet waits: nothing fires before the wave, and a fall after it does", () => {
    const w = makeWorld({
      starting_force: [{ unit: 'ti_man', count: 1, at: [2, 5] }],
      enemy: {
        garrison: [{ unit: 'ti_squad4', count: 1, at: [26, 9], group: 'other' }],
        waves: [{ at_seconds: 3, units: [{ unit: 'ti_squad4', count: 1, from: 'gate', group: 'watch' }] }],
      },
      triggers: [{ id: 'cue', label: 'A man is down', on: { kind: 'group_down', group: 'watch' }, do: { kind: 'dismount', group: 'other' } }],
    });
    hit(w.sim, 1, 100); // the garrison squad, before the wave exists
    expect(firedCount(w, 2 * TICKS_PER_SECOND)).toBe(0);
    expect(firedCount(w, 2 * TICKS_PER_SECOND)).toBe(0); // past 3 s: the wave stands
    const wave = 2 + 1; // the garrison squad's one fallen man took id 2
    expect(w.sim.state.alive[wave]).toBe(1);
    hit(w.sim, wave, 100);
    expect(firedCount(w, 1)).toBe(1);
  });

  it("a squad's LAST man (parent -1, a body of his own) fires it, matched to the squad he fell from", () => {
    const w = makeWorld({
      starting_force: [{ unit: 'ti_man', count: 1, at: [2, 5] }],
      enemy: {
        garrison: [
          { unit: 'ti_one', count: 1, at: [26, 3], group: 'watch' },
          { unit: 'ti_one', count: 1, at: [26, 9], group: 'other' },
        ],
      },
      triggers: [{ id: 'cue', label: 'A man is down', on: { kind: 'group_down', group: 'watch' }, do: { kind: 'dismount', group: 'other' } }],
    });
    hit(w.sim, 2, 100); // the OTHER group's lone man: his body has parent -1 too, and must not fire the watched group
    expect(firedCount(w, 2 * TICKS_PER_SECOND)).toBe(0);
    hit(w.sim, 1, 100);
    const ev = w.step(1);
    expect(ev.sim.some((e) => e.kind === 'woundedDown' && e.parent === -1)).toBe(true); // the control: it really was a last-man body
    expect(ev.mission.filter((e) => e.kind === 'trigger' && e.id === 'cue').length).toBe(1);
  });

  // The last man's body is matched to his squad by EVENT ORDER (the squad's `destroyed` is the nearest one before his
  // `woundedDown`), not by position. These are the cases a tile match got wrong.
  const lastManMission = (watchType: string, otherType: string, watchAt: number[], otherAt: number[]): Partial<MissionJson> => ({
    starting_force: [{ unit: 'ti_man', count: 1, at: [2, 5] }],
    enemy: {
      garrison: [
        { unit: watchType, count: 1, at: watchAt, group: 'watch' },
        { unit: otherType, count: 1, at: otherAt, group: 'other' },
      ],
    },
    triggers: [{ id: 'cue', label: 'A man is down', on: { kind: 'group_down', group: 'watch' }, do: { kind: 'dismount', group: 'other' } }],
  });

  it("a watched man killed outright in the same step as another group's last man falls does not fire it", () => {
    const w = makeWorld(lastManMission('ti_one', 'ti_one', [24, 5], [26, 9]));
    w.sim.debugKill(1); // a death with no fall: debugKill bypasses applyDamage
    hit(w.sim, 2, 100);
    const ev = w.step(1);
    expect(ev.sim.some((e) => e.kind === 'destroyed' && e.entity === 1)).toBe(true);
    expect(ev.sim.some((e) => e.kind === 'woundedDown' && e.parent === -1)).toBe(true);
    expect(ev.mission.filter((e) => e.kind === 'trigger' && e.id === 'cue').length).toBe(0);
  });

  it('two men on ONE tile: the watched one dies with no body (the roll fails), the other group\'s falls: it does not fire', () => {
    const w = makeWorld(lastManMission('ti_one0', 'ti_one', [20, 3], [20, 3]));
    expect(w.sim.state.posX[1]).toBe(w.sim.state.posX[2]); // the control: they really do share the tile
    expect(w.sim.state.posY[1]).toBe(w.sim.state.posY[2]);
    hit(w.sim, 1, 100); // chance 0: killed outright
    hit(w.sim, 2, 100); // chance 1: a body
    const ev = w.step(1);
    expect(ev.sim.some((e) => e.kind === 'woundedDown' && e.parent === -1)).toBe(true);
    expect(ev.mission.filter((e) => e.kind === 'trigger' && e.id === 'cue').length).toBe(0);
  });

  it('a last man who crawls toward cover on the very tick he falls still fires it', () => {
    const w = makeWorld(lastManMission('ti_one', 'ti_man', [20, 3], [26, 9]));
    w.sim.setCover(21, 3, 2); // better cover beside him: his body crawls on its first tick (`stepWounded`)
    const start = w.sim.state.posX[1];
    hit(w.sim, 1, 100);
    const ev = w.step(1);
    const body = ev.sim.find((e): e is Extract<SimEvent, { kind: 'woundedDown' }> => e.kind === 'woundedDown' && e.parent === -1);
    expect(body).toBeDefined();
    expect(w.sim.state.posX[body?.entity ?? 0]).not.toBe(start); // the control: he really moved off the squad's tile
    expect(ev.mission.filter((e) => e.kind === 'trigger' && e.id === 'cue').length).toBe(1);
  });

  it("another group's unit going down IN PLACE does not borrow an earlier unrelated death of the watched group", () => {
    const w = makeWorld(lastManMission('ti_one', 'ti_place', [24, 5], [26, 9]));
    w.sim.debugKill(1); // the watched man dies outright, no fall
    hit(w.sim, 2, 30); // the other group's unit goes down in place: parent -1, but it is no squad's last man (no `destroyed` of its own)
    const ev = w.step(1);
    expect(ev.sim.some((e) => e.kind === 'destroyed' && e.entity === 1)).toBe(true);
    expect(ev.sim.some((e) => e.kind === 'woundedDown' && e.parent === -1 && e.entity === 2)).toBe(true);
    expect(ev.mission.filter((e) => e.kind === 'trigger' && e.id === 'cue').length).toBe(0);
  });

  it('a unit that goes down IN PLACE, himself a member of the group, fires it', () => {
    const w = makeWorld({
      starting_force: [{ unit: 'ti_man', count: 1, at: [2, 5] }],
      enemy: { garrison: [{ unit: 'ti_place', count: 1, at: [26, 3], group: 'watch' }, { unit: 'ti_man', count: 1, at: [26, 9], group: 'other' }] },
      triggers: [{ id: 'cue', label: 'A man is down', on: { kind: 'group_down', group: 'watch' }, do: { kind: 'dismount', group: 'other' } }],
    });
    hit(w.sim, 1, 30);
    expect(firedCount(w, 1)).toBe(1);
  });
});
