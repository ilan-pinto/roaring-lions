import { afterEach, describe, expect, it } from 'vitest';
import type { MissionEvent, SimEvent } from '@lions/sim';
import { MISSION_EVENT_KINDS } from '@lions/sim';
import { MISSION_EVENT_SOUND, tickCue } from './cues';
import { FeedModel } from './feed-model';
import {
  PINNED_COOLDOWN_TICKS,
  UNDER_FIRE_COOLDOWN_TICKS,
  alertsForTick,
  initAlertState,
  missionEventTier,
  nextJump,
  type AlertWorld,
} from './alerts';
import en from '../i18n/en.json';

// Entities 0-9 are ours, 10-29 the enemy's, 30+ civilians (side 2). Entity e
// stands at (e + 0.5, 10.5); the "camera" sees x < 5, and everything further
// east is east of it. Entities 7 and 17 are tanks, one each side.
const world: AlertWorld = {
  posOf: (e) => (e < 0 ? null : { x: e + 0.5, y: 10.5 }),
  sideOf: (e) => (e < 10 ? 0 : e < 30 ? 1 : 2),
  typeOf: (e) => (e === 7 || e === 17 ? 'mbt_lavi' : 'inf_squad'),
  unitName: (id) => (id === 'inf_squad' ? 'Rifle squad' : id === 'mbt_lavi' ? 'Lavi' : id),
  objectiveAt: (id) => (id === 'take_town' ? { x: 24, y: 24 } : null),
  placeOf: (x) => (x < 5 ? 'here' : 'e'),
  lossTier: (_e, id) => (id === 'mbt_lavi' ? 'major' : 'important'),
  waves: [],
  objectiveDone: () => false,
  markerAt: () => null,
  arrivedAt: () => null,
  reinforcement: () => null,
  viewer: 0,
  // F2 P2-4: two zones. `staging` is in view, `east_pass` is east of the
  // camera; `holders` is what the runtime would answer, set per test.
  zoneAt: (z) => (z === 'staging' ? { x: 2, y: 3 } : z === 'east_pass' ? { x: 30, y: 10 } : null),
  zoneHolder: (z) => holders.get(z) ?? -1,
  // Like the real adapter (`alert-world.ts`): `supplyCutAt` places ANY line
  // with a route, open or cut, and only `supplyCut` says whether it is cut.
  // `staging` has no route; `east_pass` and the convoy do.
  supplyCutAt: (z) => (z === null ? { x: 20.5, y: 4.5 } : z === 'east_pass' ? { x: 12.5, y: 9.5 } : null),
  supplyCut: (z) => (cutZones.has(z ?? '') ? 'interdicted' : null),
};
const holders = new Map<string, number>();
/** Zones whose supply line the runtime would report cut right now (`''` is
 *  the convoy). */
const cutZones = new Set<string>();
const destroyed = (entity: number, by: number): SimEvent => ({ kind: 'destroyed', tick: 0, entity, by }) as SimEvent;
const lost = (entity: number, unit: string): MissionEvent =>
  ({ kind: 'unitLost', tick: 0, entity, side: 0, unit }) as MissionEvent;
const fire = (target: number): SimEvent =>
  ({ kind: 'fire', tick: 0, shooter: 99, target, weaponId: 'w', pHit: 0, roll: 0, willHit: false,
     breakdown: { accuracy: 0, rangeFalloff: 0, coverMod: 0, motionMod: 0, stanceMod: 0, suppressionMod: 0 } }) as SimEvent;

describe('alertsForTick — losses', () => {
  it('coalesces a squad wipe of one type into one line with a count', () => {
    const { alerts } = alertsForTick(initAlertState(), [], [lost(0, 'inf_squad'), lost(1, 'inf_squad'), lost(2, 'inf_squad')], world, 40);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      kind: 'unitLost',
      count: 3,
      tier: 'important',
      cue: 'alert.important',
      line: { key: 'alert.unitLost', params: { name: 'Rifle squad', n: 3 }, tone: 'bad', place: ['here'] },
    });
  });

  it('does not coalesce across unit types', () => {
    const { alerts } = alertsForTick(initAlertState(), [], [lost(0, 'inf_squad'), lost(1, 'mbt_lavi')], world, 40);
    expect(alerts.map((a) => a.line?.params.name)).toEqual(['Rifle squad', 'Lavi']);
    expect(alerts.every((a) => a.count === 1)).toBe(true);
  });

  it('jumps to the first body of the group', () => {
    const { alerts } = alertsForTick(initAlertState(), [], [lost(3, 'inf_squad'), lost(4, 'inf_squad')], world, 40);
    expect(alerts[0].at).toEqual({ x: 3.5, y: 10.5 });
  });
});

describe('alertsForTick — under fire', () => {
  it('raises one alert for the tick however many rounds land', () => {
    const { alerts } = alertsForTick(initAlertState(), [fire(1), fire(1), fire(2)], [], world, 40);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ kind: 'underFire', count: 2, cue: 'alert.minor', tier: 'minor' });
    expect(alerts[0].line).toEqual({
      key: 'alert.underFire',
      params: { name: 'Rifle squad', more: 1 },
      tone: 'warn',
      place: ['here'],
    });
  });

  it('holds its tongue for the cooldown, then speaks again', () => {
    const a = alertsForTick(initAlertState(), [fire(1)], [], world, 40);
    expect(a.alerts).toHaveLength(1);
    const b = alertsForTick(a.state, [fire(1)], [], world, 40 + UNDER_FIRE_COOLDOWN_TICKS - 1);
    expect(b.alerts).toHaveLength(0);
    const c = alertsForTick(b.state, [fire(1)], [], world, 40 + UNDER_FIRE_COOLDOWN_TICKS);
    expect(c.alerts).toHaveLength(1);
  });

  it('cools down per entity, not globally', () => {
    const a = alertsForTick(initAlertState(), [fire(1)], [], world, 40);
    const b = alertsForTick(a.state, [fire(2)], [], world, 41);
    expect(b.alerts).toHaveLength(1);
  });

  it('ignores a round aimed at an enemy, at a building, or at nobody', () => {
    const { alerts } = alertsForTick(initAlertState(), [fire(11), fire(-1)], [], world, 40);
    expect(alerts).toEqual([]);
  });

  // The loss is the louder fact and the shot that killed him lands in the same
  // tick. Two lines for one event is the noise this whole model exists to stop.
  it('says nothing about under fire for a unit lost in the same tick', () => {
    const { alerts } = alertsForTick(initAlertState(), [fire(0)], [lost(0, 'inf_squad')], world, 40);
    expect(alerts.map((a) => a.kind)).toEqual(['unitLost']);
  });
});

describe('alertsForTick — objectives', () => {
  it('sounds and jumps, and writes no line -- describeMissionEvent owns that', () => {
    const ev = { kind: 'objective', tick: 0, id: 'take_town', status: 'complete' } as MissionEvent;
    const { alerts } = alertsForTick(initAlertState(), [], [ev], world, 40);
    expect(alerts).toEqual([
      {
        kind: 'objective',
        tier: 'major',
        tone: 'good',
        line: null,
        cue: 'objective.complete',
        at: { x: 24, y: 24 },
        marks: [{ x: 24, y: 24 }],
        count: 1,
      },
    ]);
  });

  it('an objective the map cannot place still sounds', () => {
    const ev = { kind: 'objective', tick: 0, id: 'survive', status: 'complete' } as MissionEvent;
    const { alerts } = alertsForTick(initAlertState(), [], [ev], world, 40);
    expect(alerts[0]).toMatchObject({ cue: 'objective.complete', at: null });
  });

  it('is quiet on a tick with nothing in it, and returns the same state object', () => {
    const s = initAlertState();
    const out = alertsForTick(s, [], [], world, 40);
    expect(out.alerts).toEqual([]);
    expect(out.state).toBe(s);
  });
});

// Fix wave I3: `alerts.ts`'s doc comment says it returns catalogue KEYS and
// never calls `t()` itself -- true, but nothing ever pinned the two keys it
// actually emits (`alert.unitLost`, `alert.underFire`) against the catalogue
// that has to resolve them. A key renamed on one side only would render as
// itself, once per session, past `t()`'s own missing-key warning, and no
// existing spec above reads `en.json` at all.
//
// Falsified by hand: renaming `alert.underFire` in `en.json` (and reverting
// it) turns this red.
describe('alertsForTick — alert keys are in the catalogue', () => {
  it('emits only keys en.json actually defines', () => {
    const catalogue = en as Record<string, string>;
    const loss = alertsForTick(initAlertState(), [], [lost(0, 'inf_squad')], world, 40);
    const underFire = alertsForTick(initAlertState(), [fire(0), fire(1)], [], world, 40);
    const kill = alertsForTick(initAlertState(), [destroyed(12, 1)], [], world, 40);
    const keys = [...loss.alerts, ...underFire.alerts, ...kill.alerts]
      .map((a) => a.line?.key)
      .filter((k): k is string => k !== undefined && k !== null);
    expect(keys).toEqual(expect.arrayContaining(['alert.unitLost', 'alert.underFire', 'alert.kill']));
    for (const key of keys) expect(catalogue).toHaveProperty(key);
  });
});

// WP-P5 (PA-06): every alert names the unit and a place.
describe('alertsForTick — who and where', () => {
  it('names the first unit under fire, counts the rest, and places each of them', () => {
    const { alerts } = alertsForTick(initAlertState(), [fire(1), fire(7), fire(2)], [], world, 40);
    expect(alerts[0].line).toMatchObject({
      params: { name: 'Rifle squad', more: 2 },
      // entity 7 stands east of the camera; 1 and 2 are in view.
      place: ['here', 'e'],
    });
  });

  it('places a loss where the body fell', () => {
    const { alerts } = alertsForTick(initAlertState(), [], [lost(7, 'mbt_lavi')], world, 40);
    expect(alerts[0].line?.place).toEqual(['e']);
  });
});

describe('alertsForTick — tiers (C3, shared with the audio cue tiers)', () => {
  it('a vehicle lost is major, a foot unit lost is important, under fire is minor', () => {
    const { alerts } = alertsForTick(
      initAlertState(),
      [fire(3)],
      [lost(7, 'mbt_lavi'), lost(1, 'inf_squad')],
      world,
      40
    );
    expect(alerts.map((a) => [a.kind, a.line?.params.name, a.tier])).toEqual([
      ['unitLost', 'Lavi', 'major'],
      ['unitLost', 'Rifle squad', 'important'],
      ['underFire', 'Rifle squad', 'minor'],
    ]);
  });

  it('a new tasking is important, a completed or failed objective major', () => {
    const ev = (status: string) => ({ kind: 'objective', tick: 0, id: 'take_town', status }) as MissionEvent;
    const tiers = ['active', 'complete', 'failed'].map(
      (st) => alertsForTick(initAlertState(), [], [ev(st)], world, 40).alerts[0].tier
    );
    expect(tiers).toEqual(['important', 'major', 'major']);
    expect(missionEventTier(ev('active'))).toBe('important');
    expect(missionEventTier(ev('failed'))).toBe('major');
  });
});

describe('alertsForTick — arrivals', () => {
  const waves = [
    { at_seconds: 18, units: [{ count: 1, from: 'east_gate' }, { count: 2, from: 'west_gate' }] },
    { at_seconds: 18, units: [{ count: 3, from: 'east_gate' }] },
    { at_seconds: 0, trigger: 'take_town', units: [{ count: 4, from: 'west_gate' }] },
  ];
  const markers: Record<string, { x: number; y: number }> = { east_gate: { x: 40, y: 10 }, west_gate: { x: 1, y: 10 } };
  const waveWorld: AlertWorld = { ...world, waves, markerAt: (m) => markers[m] ?? null };
  const wave = (tick: number, count: number) => ({ kind: 'wave', tick, count }) as MissionEvent;

  it('says where a wave enters, and jumps to its heaviest entry', () => {
    const { alerts } = alertsForTick(initAlertState(), [], [wave(360, 3)], waveWorld, 360);
    expect(alerts[0]).toMatchObject({
      kind: 'wave',
      tier: 'important',
      line: { key: 'alert.wave', params: { n: 3 }, place: ['e', 'here'] },
      at: { x: 1, y: 10 },
      marks: [{ x: 40, y: 10 }, { x: 1, y: 10 }],
    });
  });

  it('two waves in one tick are the first two due, in authored order, each once', () => {
    const a = alertsForTick(initAlertState(), [], [wave(360, 3), wave(360, 3)], waveWorld, 360);
    expect(a.alerts.map((x) => x.line?.place)).toEqual([['e', 'here'], ['e']]);
    // The trigger wave is not due until its objective is complete.
    const done: AlertWorld = { ...waveWorld, objectiveDone: (id) => id === 'take_town' };
    const b = alertsForTick(a.state, [], [wave(900, 4)], done, 900);
    expect(b.alerts[0].line?.place).toEqual(['here']);
  });

  it('an enemy purchase (`built` side 1) raises no arrival (R-F4-1)', () => {
    const dockWorld: AlertWorld = { ...world, arrivedAt: () => ({ x: 30, y: 3 }) };
    const { alerts } = alertsForTick(
      initAlertState(),
      [],
      [{ kind: 'built', tick: 50, unit: 'sarim_rifles', side: 1 } as MissionEvent],
      dockWorld,
      40
    );
    expect(alerts.filter((a) => a.kind === 'arrival')).toEqual([]);
  });

  it('says where the dock delivered a unit', () => {
    const dockWorld: AlertWorld = { ...world, arrivedAt: (id) => (id === 'mbt_lavi' ? { x: 30, y: 3 } : null) };
    const { alerts } = alertsForTick(
      initAlertState(),
      [],
      [{ kind: 'built', tick: 0, unit: 'mbt_lavi', side: 0 } as MissionEvent],
      dockWorld,
      40
    );
    expect(alerts[0]).toMatchObject({
      kind: 'arrival',
      // VR-37: an arrival of ours is minor and info, dock or scripted.
      tier: 'minor',
      tone: 'info',
      line: { key: 'alert.arrived', params: { name: 'Lavi' }, tone: 'info', place: ['e'] },
      at: { x: 30, y: 3 },
    });
  });

  it('says where a scripted reinforcement arrives, under its own label', () => {
    const rWorld: AlertWorld = {
      ...world,
      reinforcement: (id) => (id === 'deliver' ? { label: 'Second squad arrives', points: [{ x: 2, y: 2 }] } : null),
    };
    const { alerts } = alertsForTick(
      initAlertState(),
      [],
      [{ kind: 'trigger', tick: 0, id: 'deliver' } as MissionEvent, { kind: 'trigger', tick: 0, id: 'other' } as MissionEvent],
      rWorld,
      40
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0].line).toMatchObject({ key: 'alert.reinforced', params: { label: 'Second squad arrives' }, place: ['here'] });
    // VR-37: the same tier and tone as the dock's arrival -- it was `warn`.
    expect(alerts[0]).toMatchObject({ tier: 'minor', tone: 'info', line: { tone: 'info' } });
  });
});

describe('nextJump: Space goes to the latest important or major alert', () => {
  const p = (x: number) => ({ x, y: 0 });
  it('a minor alert does not steal the key from an important one', () => {
    let j = nextJump(null, 'important', p(1));
    j = nextJump(j, 'minor', p(2));
    expect(j?.at).toEqual(p(1));
    j = nextJump(j, 'major', p(3));
    j = nextJump(j, 'important', p(4));
    expect(j?.at).toEqual(p(4));
  });
  it('a minor alert holds the key only while nothing heavier has happened', () => {
    let j = nextJump(null, 'minor', p(1));
    j = nextJump(j, 'minor', p(2));
    expect(j?.at).toEqual(p(2));
  });
  it('an alert with no place leaves the key where it was', () => {
    expect(nextJump({ at: p(1), tier: 'minor' }, 'major', null)?.at).toEqual(p(1));
  });
  // S-F F2 C3: a jump that lands on a supply alert shows the world route, so
  // the target remembers what KIND of alert it is.
  it('keeps the kind of the alert it points at, and the kind it kept when a minor one is refused', () => {
    let j = nextJump(null, 'important', p(1), 'supply');
    expect(j?.kind).toBe('supply');
    j = nextJump(j, 'minor', p(2), 'underFire');
    expect(j?.kind).toBe('supply');
    j = nextJump(j, 'important', p(3), 'unitLost');
    expect(j?.kind).toBe('unitLost');
  });
});

// --- polish pass F: the cue each alert sounds -----------------------------

const ev = <K extends MissionEvent['kind']>(e: Extract<MissionEvent, { kind: K }>): MissionEvent => e;
const pinned = (entity: number): SimEvent => ({ kind: 'pinned', tick: 0, entity }) as SimEvent;
const ambush = (entity: number): SimEvent => ({ kind: 'ambushSprung', tick: 0, entity }) as SimEvent;

describe('alertsForTick — the cue follows the tier (polish pass F, A2)', () => {
  it('a foot unit lost sounds important; a major loss (here the Lavi) sounds major', () => {
    const cueOf = (entity: number, unit: string) => alertsForTick(initAlertState(), [], [lost(entity, unit)], world, 40).alerts[0]?.cue;
    expect(cueOf(0, 'inf_squad')).toBe('alert.important');
    expect(cueOf(7, 'mbt_lavi')).toBe('alert.major');
  });

  it('the three tiers are three different cues', () => {
    const minor = alertsForTick(initAlertState(), [fire(1)], [], world, 40).alerts[0]?.cue;
    const important = alertsForTick(initAlertState(), [], [lost(0, 'inf_squad')], world, 40).alerts[0]?.cue;
    const major = alertsForTick(initAlertState(), [], [lost(7, 'mbt_lavi')], world, 40).alerts[0]?.cue;
    expect(new Set([minor, important, major]).size).toBe(3);
  });

  it('every alert with a cue sounds its own tier', () => {
    const tierCue = { minor: 'alert.minor', important: 'alert.important', major: 'alert.major' } as const;
    const { alerts } = alertsForTick(
      initAlertState(),
      [fire(1), pinned(2), ambush(12)],
      [lost(0, 'inf_squad'), lost(7, 'mbt_lavi'), ev<'wave'>({ kind: 'wave', tick: 0, count: 2 }), ev<'roe'>({ kind: 'roe', tick: 0, penalty: 5, reason: 'r', score: 90 })],
      world,
      400,
    );
    for (const a of alerts) if (a.kind !== 'objective' && a.cue !== null) expect(a.cue, a.kind).toBe(tierCue[a.tier]);
    expect(alerts.length).toBeGreaterThanOrEqual(6);
  });

  it('a pinned man of ours sounds minor, once in four seconds; an enemy pinned sounds nothing', () => {
    const a = alertsForTick(initAlertState(), [pinned(1), pinned(2)], [], world, 40);
    expect(a.alerts).toMatchObject([{ kind: 'pinned', line: null, tier: 'minor', cue: 'alert.minor', at: { x: 1.5, y: 10.5 } }]);
    expect(alertsForTick(a.state, [pinned(3)], [], world, 40 + PINNED_COOLDOWN_TICKS - 1).alerts).toEqual([]);
    expect(alertsForTick(a.state, [pinned(3)], [], world, 40 + PINNED_COOLDOWN_TICKS).alerts).toHaveLength(1);
    expect(alertsForTick(initAlertState(), [pinned(12)], [], world, 40).alerts).toEqual([]);
  });

  it('an enemy ambush sprung is important and points nowhere; one of ours springing is not news', () => {
    expect(alertsForTick(initAlertState(), [ambush(12)], [], world, 40).alerts[0]).toMatchObject({ kind: 'ambush', tier: 'important', at: null });
    expect(alertsForTick(initAlertState(), [ambush(2)], [], world, 40).alerts).toEqual([]);
  });

  it('our own ambush formation springing raises one minor good-news line with the finder\'s place; an enemy\'s raises nothing new (GH-859 P1a)', () => {
    const sprung = (side: number, entity: number): SimEvent => ({ kind: 'formationSprung', tick: 0, side, group: 0, entity }) as SimEvent;
    const a = alertsForTick(initAlertState(), [sprung(0, 2)], [], world, 40).alerts;
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ kind: 'ambushSprung', tier: 'minor', tone: 'good', cue: 'alert.minor', at: { x: 2.5, y: 10.5 }, count: 1 });
    expect(a[0].line).toMatchObject({ key: 'alert.ambushSprung', tone: 'good', place: ['here'] });
    // Only members with a target in reach fire (measured 75-100% of the group), so the line must not say "all".
    expect((en as Record<string, string>)['alert.ambushSprung']).toBe('<b>ambush sprung</b> — units fire on what they can reach{where, select, yes { · {place}} other {}}');
    // The enemy's group springing is not news of its own: its per-unit `ambushSprung` already says "ambush".
    expect(alertsForTick(initAlertState(), [sprung(1, 12)], [], world, 40).alerts).toEqual([]);
    // Two of our groups in one tick: still one line, counting both.
    const two = alertsForTick(initAlertState(), [sprung(0, 2), sprung(0, 3)], [], world, 40).alerts;
    expect(two).toHaveLength(1);
    expect(two[0].count).toBe(2);
  });

  it('a halted column of OURS raises one "column in contact" line per event, at our unit; a pressing group, and the enemy\'s, raise none (GH-859 P1b)', () => {
    const contact = (side: number, entity: number, drill: number): SimEvent =>
      ({ kind: 'formationContact', tick: 0, side, group: 0, entity, x: 9 << 16, y: 9 << 16, drill }) as SimEvent;
    const a = alertsForTick(initAlertState(), [contact(0, 2, 1)], [], world, 40).alerts;
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ kind: 'formationContact', tier: 'important', tone: 'warn', cue: 'alert.important', at: { x: 2.5, y: 10.5 }, count: 1 });
    expect(a[0].line).toMatchObject({ key: 'alert.formationContact', params: {}, tone: 'warn', place: ['here'] });
    expect((en as Record<string, string>)['alert.formationContact']).toBe('<b>column in contact</b>{where, select, yes { · {place}} other {}}');
    // The enemy's column halting is theirs to know; the Attack's press (drill 2) and a spring (3) do not halt anything.
    expect(alertsForTick(initAlertState(), [contact(1, 12, 1)], [], world, 40).alerts).toEqual([]);
    expect(alertsForTick(initAlertState(), [contact(0, 2, 2)], [], world, 40).alerts).toEqual([]);
    expect(alertsForTick(initAlertState(), [contact(0, 2, 3)], [], world, 40).alerts).toEqual([]);
    // Two of our columns in one tick are two events: two lines.
    expect(alertsForTick(initAlertState(), [contact(0, 2, 1), contact(0, 5, 1)], [], world, 40).alerts.map((x) => x.at)).toEqual([{ x: 2.5, y: 10.5 }, { x: 5.5, y: 10.5 }]);
  });

  it('our aircraft answering a call raises one line each, naming the unit; a medic\'s answer, a return and the enemy\'s call raise none (GH-859 P1b)', () => {
    const call = (side: number, entity: number, kind: 'strike' | 'spot' | 'casualty' | 'return'): SimEvent =>
      ({ kind: 'formationCall', tick: 0, side, group: 0, entity, call: kind }) as SimEvent;
    const a = alertsForTick(initAlertState(), [call(0, 7, 'strike'), call(0, 3, 'spot')], [], world, 40).alerts;
    expect(a.map((x) => [x.kind, x.line?.key, x.line?.params, x.tier, x.tone])).toEqual([
      ['formationCall', 'alert.formationCall', { unit: 'Lavi' }, 'minor', 'info'],
      ['formationCall', 'alert.formationCall', { unit: 'Rifle squad' }, 'minor', 'info'],
    ]);
    expect(a.map((x) => x.cue)).toEqual(['alert.minor', 'alert.minor']);
    expect((en as Record<string, string>)['alert.formationCall']).toBe('<b>{unit} answering the call</b>{where, select, yes { · {place}} other {}}');
    for (const kind of ['casualty', 'return'] as const) expect(alertsForTick(initAlertState(), [call(0, 3, kind)], [], world, 40).alerts, kind).toEqual([]);
    expect(alertsForTick(initAlertState(), [call(1, 17, 'strike'), call(1, 13, 'spot')], [], world, 40).alerts).toEqual([]);
  });

  it('a refused landing of ours raises one warn line with no world mark; the enemy\'s raises none (GH-1007)', () => {
    const refused = (carrier: number): SimEvent => ({ kind: 'landRefused', tick: 0, carrier, reason: 'no_clear_ground' }) as SimEvent;
    const a = alertsForTick(initAlertState(), [refused(7)], [], world, 40).alerts;
    expect(a.map((x) => [x.kind, x.line?.key, x.tier, x.tone, x.marks])).toEqual([['landRefused', 'alert.landRefused', 'minor', 'warn', []]]);
    expect((en as Record<string, string>)['alert.landRefused']).toBe('<b>No clear ground to land</b>{where, select, yes { · {place}} other {}}');
    expect(alertsForTick(initAlertState(), [refused(17)], [], world, 40).alerts).toEqual([]);
    // Two events, two lines (one per event, no cross-tick state to repeat from).
    expect(alertsForTick(initAlertState(), [refused(7), refused(3)], [], world, 40).alerts).toHaveLength(2);
  });

  it('a wave, a soldier taken and a Conduct penalty sound important; a civilian taken and an arrival are silent', () => {
    const cuesOf = (m: MissionEvent) => alertsForTick(initAlertState(), [], [m], world, 40).alerts.map((a) => a.cue);
    expect(cuesOf(ev<'wave'>({ kind: 'wave', tick: 0, count: 4 }))).toEqual(['alert.important']);
    expect(cuesOf(ev<'removed'>({ kind: 'removed', tick: 0, entity: 2, side: 0, unit: 'inf_squad' }))).toEqual(['alert.important']);
    expect(cuesOf(ev<'roe'>({ kind: 'roe', tick: 0, penalty: 5, reason: 'r', score: 95 }))).toEqual(['alert.important']);
    expect(cuesOf(ev<'removed'>({ kind: 'removed', tick: 0, entity: 2, side: 2, unit: 'civilian' })).filter((c) => c !== null)).toEqual([]);
    expect(cuesOf(ev<'built'>({ kind: 'built', tick: 0, unit: 'inf_squad', side: 0 })).filter((c) => c !== null)).toEqual([]);
  });
});

describe('alertsForTick — objectives sound their status', () => {
  it('new, complete and failed are three different cues', () => {
    const cueOf = (status: 'active' | 'complete' | 'failed') =>
      alertsForTick(initAlertState(), [], [ev<'objective'>({ kind: 'objective', tick: 0, id: 'take_town', status })], world, 40).alerts[0]?.cue;
    expect(cueOf('active')).toBe('objective.active');
    expect(cueOf('complete')).toBe('objective.complete');
    expect(cueOf('failed')).toBe('objective.failed');
  });
});

/**
 * The cue map's behavioural half: `MISSION_EVENT_SOUND` (`cues.ts`) declares
 * what each kind may sound, and THIS proves the model sounds it -- a kind
 * declared with cues raises one of them, a kind declared silent raises none.
 * `missionEnd` is the outcome, sounded by `main.ts`'s outcome moment, and is
 * held to the outcome map in `cues.test.ts` instead.
 */
describe('alertsForTick agrees with MISSION_EVENT_SOUND, kind by kind', () => {
  const sample: Record<MissionEvent['kind'], MissionEvent> = {
    objective: ev<'objective'>({ kind: 'objective', tick: 0, id: 'take_town', status: 'failed' }),
    trigger: ev<'trigger'>({ kind: 'trigger', tick: 0, id: 't' }),
    wave: ev<'wave'>({ kind: 'wave', tick: 0, count: 3 }),
    roe: ev<'roe'>({ kind: 'roe', tick: 0, penalty: 5, reason: 'r', score: 90 }),
    roeGain: ev<'roeGain'>({ kind: 'roeGain', tick: 0, gain: 2, reason: 'r', score: 92 }),
    built: ev<'built'>({ kind: 'built', tick: 0, unit: 'inf_squad', side: 0 }),
    evacuated: ev<'evacuated'>({ kind: 'evacuated', tick: 0, entity: 30 }),
    removed: ev<'removed'>({ kind: 'removed', tick: 0, entity: 2, side: 0, unit: 'inf_squad' }),
    unitLost: lost(7, 'mbt_lavi'),
    say: ev<'say'>({ kind: 'say', tick: 0, speaker: 'shai', text: 'x' }),
    intelEarned: ev<'intelEarned'>({ kind: 'intelEarned', tick: 0, amount: 10, cause: 'identified', ref: 4, at: { x: 7, y: 4 } }),
    missionEnd: ev<'missionEnd'>({ kind: 'missionEnd', tick: 0, result: 'victory', roeRating: 100, survivors: [], ledger: {} as never }),
    zoneHolder: ev<'zoneHolder'>({ kind: 'zoneHolder', tick: 0, zone: 'staging', holder: 0, contested: false }),
    corridor: ev<'corridor'>({ kind: 'corridor', tick: 0, zone: null, cut: 'interdicted' }),
    works: ev<'works'>({ kind: 'works', tick: 0, phase: 'complete', typeId: 'kdf_outpost', site: 0, builder: -1, refund: 0 }),
  };
  it.each(MISSION_EVENT_KINDS.filter((k) => k !== 'missionEnd'))('%s', (kind) => {
    const cues = alertsForTick(initAlertState(), [], [sample[kind]], world, 40)
      .alerts.map((a) => a.cue)
      .filter((c) => c !== null);
    const declared = MISSION_EVENT_SOUND[kind];
    if ('silent' in declared) {
      expect(cues).toEqual([]);
    } else {
      expect(cues.length).toBeGreaterThan(0);
      for (const c of cues) expect(declared.cues).toContain(c);
    }
  });
});

describe('tickCue: one cue a tick, the most urgent', () => {
  it('a major loss outranks an objective, which outranks fire taken', () => {
    expect(tickCue(['alert.minor', 'objective.complete', 'alert.major'])).toBe('alert.major');
    expect(tickCue(['alert.minor', 'objective.complete'])).toBe('objective.complete');
    expect(tickCue(['objective.complete', 'objective.failed'])).toBe('objective.failed');
    expect(tickCue([null, 'alert.minor'])).toBe('alert.minor');
    expect(tickCue([])).toBeNull();
  });
});

// PA-19: an enemy kill was the one major combat fact the feed never said. It
// is good news, so it is quiet (no cue) and takes no jump key -- Space goes to
// trouble -- and it is tiered like every other line: a vehicle or aircraft is
// major (C3), a man on foot minor.
describe('alertsForTick — enemy kills (PA-19)', () => {
  it('an enemy on foot killed by ours is one minor, silent line, named and placed', () => {
    const { alerts } = alertsForTick(initAlertState(), [destroyed(12, 1)], [], world, 40);
    expect(alerts).toEqual([
      {
        kind: 'kill',
        tier: 'minor',
        tone: 'good',
        line: { key: 'alert.kill', params: { name: 'Rifle squad', n: 1 }, tone: 'good', place: ['e'] },
        cue: null,
        at: null,
        marks: [],
        count: 1,
      },
    ]);
  });

  it('an enemy vehicle is a major line, still silent and still no jump', () => {
    const { alerts } = alertsForTick(initAlertState(), [destroyed(17, 1)], [], world, 40);
    expect(alerts).toMatchObject([{ kind: 'kill', tier: 'major', cue: null, at: null, line: { params: { name: 'Lavi' } } }]);
    expect(nextJump(null, alerts[0].tier, alerts[0].at)).toBeNull();
  });

  it('coalesces one type in one tick into one line with a count', () => {
    const { alerts } = alertsForTick(initAlertState(), [destroyed(12, 1), destroyed(13, 2), destroyed(17, 2)], [], world, 40);
    expect(alerts.map((a) => [a.line?.params.name, a.count])).toEqual([
      ['Rifle squad', 2],
      ['Lavi', 1],
    ]);
  });

  it('says nothing of a kill the player did not make, of a civilian, or of one of ours', () => {
    const { alerts } = alertsForTick(
      initAlertState(),
      [destroyed(12, 11), destroyed(13, -1), destroyed(31, 1), destroyed(2, 14)],
      [],
      world,
      40,
    );
    expect(alerts.filter((a) => a.kind === 'kill')).toEqual([]);
  });
});

// Pass C2/C4 (A1): one of ours broken, and one of our vehicles hit in a
// component, are `important` -- the plan around that unit changed.
describe('alertsForTick — our units broken or damaged (pass C2/C4, A1)', () => {
  const routed = (entity: number): SimEvent => ({ kind: 'routed', tick: 0, entity }) as SimEvent;
  const component = (target: number, result: string): SimEvent =>
    ({ kind: 'component', tick: 0, target, result, overmatch: 0 }) as unknown as SimEvent;
  const catalogue = en as Record<string, string>;

  it('says one of ours broke, important, with the place and the cue', () => {
    const { alerts } = alertsForTick(initAlertState(), [routed(2), routed(3)], [], world, 40);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      kind: 'broken',
      tier: 'important',
      cue: 'alert.important',
      count: 2,
      line: { key: 'alert.broken', params: { name: 'Rifle squad', more: 1 }, tone: 'bad', place: ['here'] },
    });
    expect(catalogue).toHaveProperty('alert.broken');
  });

  it('names what a component hit took from one of our vehicles, and nothing else', () => {
    for (const [result, key] of [
      ['mobility_kill', 'alert.immobilised'],
      ['firepower_kill', 'alert.gunOut'],
      ['combat_ineffective', 'alert.outOfAction'],
    ] as const) {
      const { alerts } = alertsForTick(initAlertState(), [component(7, result)], [], world, 40);
      expect(alerts.map((a) => a.line?.key)).toEqual([key]);
      expect(alerts[0].tier).toBe('important');
      expect(catalogue).toHaveProperty(key);
    }
    // Crew shaken is suppression, which the card shows; a destroyed hull is a loss.
    expect(alertsForTick(initAlertState(), [component(7, 'crew_shaken')], [], world, 40).alerts).toEqual([]);
  });

  // GH-706: a wheel shot out reads "slowed", never immobilised or stuck; a crew's
  // field fix reads "back on the move, slowed". Both minor: the plan bends.
  it('words a mobility_damaged hit as slowed and a field fix as back on the move', () => {
    const fixed = (entity: number): SimEvent => ({ kind: 'fieldFixed', tick: 0, entity }) as SimEvent;
    const slowed = alertsForTick(initAlertState(), [component(7, 'mobility_damaged')], [], world, 40).alerts;
    expect(slowed).toHaveLength(1);
    expect(slowed[0]).toMatchObject({ kind: 'damaged', tier: 'minor', tone: 'warn', cue: 'alert.minor', line: { key: 'alert.slowed', tone: 'warn' } });
    expect(catalogue['alert.slowed']).toMatch(/slowed/);
    expect(catalogue['alert.slowed']).not.toMatch(/stuck|immobil/i);
    const back = alertsForTick(initAlertState(), [fixed(7), fixed(8)], [], world, 40).alerts;
    expect(back).toHaveLength(1);
    expect(back[0]).toMatchObject({ tier: 'minor', tone: 'good', count: 2, line: { key: 'alert.fieldFixed', params: { more: 1 }, tone: 'good' } });
    expect(catalogue['alert.fieldFixed']).toMatch(/back on the move, slowed/);
    // The enemy's, and one of ours lost this tick: silent.
    expect(alertsForTick(initAlertState(), [component(17, 'mobility_damaged'), fixed(17)], [], world, 40).alerts).toEqual([]);
    expect(alertsForTick(initAlertState(), [component(7, 'mobility_damaged')], [lost(7, 'apc_eitan')], world, 40).alerts.map((a) => a.line?.key)).not.toContain('alert.slowed');
  });

  // GH-10 S4: an engineer's repair step reads in the feed -- "running gear repaired", "gun back in action" -- minor and good, as the crew's
  // own fix. The job's `done` is not news (the design's §3 names only the two), and the enemy's is silent.
  it('words a repaired step as running gear repaired or gun back in action; done and the enemy\'s say nothing', () => {
    const repaired = (entity: number, step: 'gear' | 'gun' | 'done'): SimEvent => ({ kind: 'repaired', tick: 0, entity, by: 3, step }) as SimEvent;
    const out = alertsForTick(initAlertState(), [repaired(7, 'gear'), repaired(8, 'gun'), repaired(7, 'done')], [], world, 40).alerts;
    expect(out.map((a) => [a.line?.key, a.tier, a.tone, a.count])).toEqual([
      ['alert.repairedGear', 'minor', 'good', 1],
      ['alert.repairedGun', 'minor', 'good', 1],
    ]);
    expect(alertsForTick(initAlertState(), [repaired(7, 'done')], [], world, 40).alerts).toEqual([]);
    expect(alertsForTick(initAlertState(), [repaired(17, 'gear')], [], world, 40).alerts).toEqual([]);
    expect(alertsForTick(initAlertState(), [repaired(7, 'gun')], [lost(7, 'apc_eitan')], world, 40).alerts.map((a) => a.line?.key)).not.toContain('alert.repairedGun');
  });

  it('is silent about the enemy breaking, and about a unit already lost this tick', () => {
    expect(alertsForTick(initAlertState(), [routed(12), component(17, 'mobility_kill')], [], world, 40).alerts).toEqual([]);
    const { alerts } = alertsForTick(initAlertState(), [routed(2)], [lost(2, 'inf_squad')], world, 40);
    expect(alerts.map((a) => a.kind)).toEqual(['unitLost']);
  });
});

// VR-37 (approved by the lead, 2026-10-08): tier and tone agree, because the
// minimap ring now wears both.
describe('alertsForTick — VR-37 tier and tone', () => {
  it('a civilian taken is important and bad, silent, and rings where they were taken', () => {
    const e = ev<'removed'>({ kind: 'removed', tick: 0, entity: 31, side: 2, unit: 'civilian' });
    expect(missionEventTier(e)).toBe('important');
    expect(alertsForTick(initAlertState(), [], [e], world, 40).alerts).toEqual([
      { kind: 'removed', tier: 'important', tone: 'bad', line: null, cue: null, at: { x: 31.5, y: 10.5 }, marks: [{ x: 31.5, y: 10.5 }], count: 1 },
    ]);
  });

  it('a man of ours taken is important and bad', () => {
    const e = ev<'removed'>({ kind: 'removed', tick: 0, entity: 2, side: 0, unit: 'inf_squad' });
    expect(missionEventTier(e)).toBe('important');
    expect(alertsForTick(initAlertState(), [], [e], world, 40).alerts[0]).toMatchObject({ tier: 'important', tone: 'bad' });
  });

  it('broken stays important and bad, and still marks the map where they broke', () => {
    const routed = { kind: 'routed', tick: 0, entity: 3 } as SimEvent;
    expect(alertsForTick(initAlertState(), [routed], [], world, 40).alerts[0]).toMatchObject({
      kind: 'broken',
      tier: 'important',
      tone: 'bad',
      marks: [{ x: 3.5, y: 10.5 }],
    });
  });

  it('pinned is minor and warn, the under-fire family', () => {
    expect(alertsForTick(initAlertState(), [pinned(1)], [], world, 40).alerts[0]).toMatchObject({ kind: 'pinned', tier: 'minor', tone: 'warn' });
    expect(alertsForTick(initAlertState(), [fire(1)], [], world, 40).alerts[0]).toMatchObject({ kind: 'underFire', tier: 'minor', tone: 'warn' });
  });

  it('an ambush is important and bad, with a line, marked on the first of ours it hit -- never on the ambusher', () => {
    const { alerts } = alertsForTick(initAlertState(), [ambush(12), fire(15), fire(4), fire(2)], [], world, 40);
    const a = alerts.find((x) => x.kind === 'ambush');
    expect(a).toMatchObject({
      tier: 'important',
      tone: 'bad',
      cue: 'alert.important',
      line: { key: 'alert.ambush', tone: 'bad', place: ['here'] },
      at: { x: 4.5, y: 10.5 },
      marks: [{ x: 4.5, y: 10.5 }],
    });
  });

  it('an objective alert carries its status as its tone', () => {
    const toneOf = (status: 'active' | 'complete' | 'failed') =>
      alertsForTick(initAlertState(), [], [ev<'objective'>({ kind: 'objective', tick: 0, id: 'take_town', status })], world, 40).alerts[0]?.tone;
    expect(toneOf('active')).toBe('info');
    expect(toneOf('complete')).toBe('good');
    expect(toneOf('failed')).toBe('bad');
  });

  it('a loss is bad, a wave is bad, a kill is good', () => {
    expect(alertsForTick(initAlertState(), [], [lost(7, 'mbt_lavi')], world, 40).alerts[0]).toMatchObject({ tier: 'major', tone: 'bad' });
    expect(alertsForTick(initAlertState(), [], [ev<'wave'>({ kind: 'wave', tick: 0, count: 2 })], world, 40).alerts[0]).toMatchObject({ tier: 'important', tone: 'bad' });
    expect(alertsForTick(initAlertState(), [destroyed(17, 1)], [], world, 40).alerts[0]).toMatchObject({ tier: 'major', tone: 'good' });
  });
});

describe('alertsForTick — a tunnel found (GH-471)', () => {
  const found = (tunnel: number, observer: number, side = 0, level = 'identified'): SimEvent =>
    ({ kind: 'tunnelContact', tick: 0, side, tunnel, level, observer }) as SimEvent;

  it('is important and warn, sounds the important cue, and rings where the finder stands', () => {
    const { alerts } = alertsForTick(initAlertState(), [found(2, 3)], [], world, 40);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      kind: 'tunnel',
      tier: 'important',
      tone: 'warn',
      cue: 'alert.important',
      at: { x: 3.5, y: 10.5 },
      line: { key: 'alert.tunnelFound', params: { n: 1 }, tone: 'warn', place: ['here'] },
    });
    expect(alerts[0].marks).toEqual([{ x: 3.5, y: 10.5 }]);
  });

  it('speaks once per route per mission: losing and re-finding the same route is not news', () => {
    let state = initAlertState();
    const first = alertsForTick(state, [found(2, 3)], [], world, 40);
    state = first.state;
    expect(first.alerts).toHaveLength(1);
    const again = alertsForTick(state, [found(2, 4)], [], world, 400);
    expect(again.alerts).toEqual([]);
    const other = alertsForTick(again.state, [found(5, 4)], [], world, 500);
    expect(other.alerts).toHaveLength(1);
  });

  it('several routes found in one tick are one line with a count', () => {
    const { alerts } = alertsForTick(initAlertState(), [found(0, 3), found(1, 3), found(2, -1)], [], world, 40);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ count: 3, line: { params: { n: 3 } } });
  });

  it('says nothing for the enemy finding ours, or for a route only suspected', () => {
    expect(alertsForTick(initAlertState(), [found(0, 12, 1)], [], world, 40).alerts).toEqual([]);
    expect(alertsForTick(initAlertState(), [found(0, 3, 0, 'suspected')], [], world, 40).alerts).toEqual([]);
  });

  it('a route found through its spoil alone has no finder to point at', () => {
    const { alerts } = alertsForTick(initAlertState(), [found(0, -1)], [], world, 40);
    expect(alerts[0]).toMatchObject({ at: null, marks: [] });
  });

  it('has its line in the catalogue', () => {
    expect((en as Record<string, string>)['alert.tunnelFound']).toMatch(/tunnel found/);
  });
});

describe('alertsForTick — an explosive device (GH-7 S5)', () => {
  /** A Q16.16 tile point, written as the sim's events carry it. */
  const q = (v: number): number => Math.round(v * 65536);
  const off = (trigger: number, x = 3.5, y = 10.5): SimEvent =>
    ({ kind: 'deviceDetonated', tick: 0, device: 0, typeId: 'roadside_charge', x: q(x), y: q(y), trigger }) as SimEvent;
  const cleared = (by: number, x = 3.5, y = 10.5): SimEvent => ({ kind: 'deviceDefused', tick: 0, device: 0, x: q(x), y: q(y), by }) as SimEvent;

  it('one of ours setting one off is important and bad, rings at the device, and says where', () => {
    const { alerts } = alertsForTick(initAlertState(), [off(2)], [], world, 40);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      kind: 'device',
      tier: 'important',
      tone: 'bad',
      cue: 'alert.important',
      at: { x: 3.5, y: 10.5 },
      line: { key: 'alert.deviceDetonated', params: { n: 1 }, tone: 'bad', place: ['here'] },
      count: 1,
    });
    expect(alerts[0].marks).toEqual([{ x: 3.5, y: 10.5 }]);
  });

  it('a team of ours clearing one is minor and good, at the device (east of the camera here)', () => {
    const { alerts } = alertsForTick(initAlertState(), [cleared(4, 20.5, 6.5)], [], world, 40);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      kind: 'device',
      tier: 'minor',
      tone: 'good',
      cue: 'alert.minor',
      at: { x: 20.5, y: 6.5 },
      line: { key: 'alert.deviceDefused', params: { n: 1 }, tone: 'good', place: ['e'] },
    });
  });

  it('two in one tick are one line with a count', () => {
    const { alerts } = alertsForTick(initAlertState(), [off(2), off(3, 8.5, 10.5)], [], world, 40);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ count: 2, line: { params: { n: 2 } } });
    expect(alerts[0].marks).toHaveLength(2);
  });

  it('is not the viewer\'s news when the enemy set it off or cleared it (x-ray), or nobody did', () => {
    expect(alertsForTick(initAlertState(), [off(12)], [], world, 40).alerts).toEqual([]);
    expect(alertsForTick(initAlertState(), [off(-1)], [], world, 40).alerts).toEqual([]);
    expect(alertsForTick(initAlertState(), [cleared(14)], [], world, 40).alerts).toEqual([]);
  });

  it('has its lines in the catalogue, in the lead\'s words and never the acronym (D12)', () => {
    const cat = en as Record<string, string>;
    expect(cat['alert.deviceDetonated']).toMatch(/one \{explosive device went off\}/);
    expect(cat['alert.deviceDefused']).toMatch(/one \{explosive device defused\}/);
    for (const k of ['alert.deviceDetonated', 'alert.deviceDefused', 'intent.defuse', 'intent.defuse.refused', 'dock.tag.defuses']) {
      expect(cat[k]).toBeDefined();
      expect(cat[k]).not.toMatch(/\bIED\b/i);
    }
  });
});

// N1a task 6: in a versus room seat 1 commands sim side 1, so "ours" is
// entities 10-29 here and side 0 (0-9) is the enemy. Every branch that asked
// "is this side 0" now asks the world's viewer; each case below is a branch.
describe('alertsForTick — a seat on side 1 (N1a task 6)', () => {
  const one: AlertWorld = { ...world, viewer: 1 };
  const kinds = (sim: readonly SimEvent[], mission: readonly MissionEvent[] = []): string[] =>
    alertsForTick(initAlertState(), sim, mission, one, 40).alerts.map((a) => a.kind);
  const routed = (entity: number): SimEvent => ({ kind: 'routed', tick: 0, entity }) as SimEvent;
  const component = (target: number): SimEvent =>
    ({ kind: 'component', tick: 0, target, result: 'mobility_kill', overmatch: 0 }) as unknown as SimEvent;
  const tunnel = (side: number): SimEvent =>
    ({ kind: 'tunnelContact', tick: 0, side, tunnel: 0, level: 'identified', observer: 12 }) as SimEvent;

  it('a removed unit of side 1 raises the alert, and one of side 0 does not', () => {
    expect(kinds([], [ev<'removed'>({ kind: 'removed', tick: 0, entity: 12, side: 1, unit: 'inf_squad' })])).toEqual(['removed']);
    expect(kinds([], [ev<'removed'>({ kind: 'removed', tick: 0, entity: 2, side: 0, unit: 'inf_squad' })])).toEqual([]);
  });

  it('under fire, pinned, broken and damaged are about side 1\'s units, not side 0\'s', () => {
    expect(kinds([fire(12)])).toEqual(['underFire']);
    expect(kinds([fire(2)])).toEqual([]);
    expect(kinds([pinned(12)])).toEqual(['pinned']);
    expect(kinds([pinned(2)])).toEqual([]);
    expect(kinds([routed(12)])).toEqual(['broken']);
    expect(kinds([routed(2)])).toEqual([]);
    expect(kinds([component(17)])).toEqual(['damaged']);
    expect(kinds([component(7)])).toEqual([]);
  });

  it('a kill is side 0 killed by side 1; the reverse is not news', () => {
    expect(kinds([destroyed(2, 12)])).toEqual(['kill']);
    expect(kinds([destroyed(12, 2)])).toEqual([]);
    // A civilian is nobody's kill line, for either seat.
    expect(kinds([destroyed(31, 12)])).toEqual([]);
  });

  it('a tunnel side 1 identifies is found; one side 0 identifies is not', () => {
    expect(kinds([tunnel(1)])).toEqual(['tunnel']);
    expect(kinds([tunnel(0)])).toEqual([]);
  });

  it('an ambush sprung by side 0 is bad news; one of side 1\'s springing is not', () => {
    expect(kinds([ambush(2)])).toEqual(['ambush']);
    expect(kinds([ambush(12)])).toEqual([]);
  });
});

// F2 P2-4/P2-5 (S-F): held ground and supply lines.
describe('alertsForTick — held ground and supply lines (F2)', () => {
  const zh = (zone: string, holder: -1 | 0 | 1, contested = false): MissionEvent =>
    ev<'zoneHolder'>({ kind: 'zoneHolder', tick: 0, zone, holder, contested });
  afterEach(() => {
    holders.clear();
    cutZones.clear();
  });
  const cor = (zone: string | null, cut: 'unreachable' | 'interdicted' | 'vent' | null): MissionEvent => {
    if (cut !== null) cutZones.add(zone ?? '');
    else cutZones.delete(zone ?? '');
    return ev<'corridor'>({ kind: 'corridor', tick: 0, zone, cut });
  };
  const run = (events: MissionEvent[], state = initAlertState(), tick = 40) => alertsForTick(state, [], events, world, tick);
  const LATER = 400;
  const keyOf = (a: { line: { key: string } | null }) => a.line?.key;

  it('gained is minor and good, placed at the zone centre, with the minor cue', () => {
    const { alerts } = run([zh('staging', 0)]);
    expect(alerts).toEqual([
      {
        kind: 'zone',
        tier: 'minor',
        tone: 'good',
        line: { key: 'alert.zone.gained', params: {}, tone: 'good', place: ['here'] },
        cue: 'alert.minor',
        at: { x: 2, y: 3 },
        marks: [{ x: 2, y: 3 }],
        count: 1,
      },
    ]);
  });

  it('contested is minor and warn, only on ground we held', () => {
    const held = run([zh('east_pass', 0)]).state;
    const { alerts } = run([zh('east_pass', -1, true)], held, LATER);
    expect(alerts).toMatchObject([{ kind: 'zone', tier: 'minor', tone: 'warn', cue: 'alert.minor', line: { key: 'alert.zone.contested', place: ['e'] } }]);
    expect(run([zh('east_pass', -1, true)]).alerts).toEqual([]);
  });

  it('lost is important and warn, whether the enemy took it or it emptied', () => {
    const held = run([zh('staging', 0)]).state;
    for (const e of [zh('staging', 1), zh('staging', -1)]) {
      expect(run([e], held, LATER).alerts).toMatchObject([{ kind: 'zone', tier: 'important', tone: 'warn', cue: 'alert.important', line: { key: 'alert.zone.lost' } }]);
    }
    // ... and from contested too, once.
    const contested = run([zh('staging', -1, true)], held, LATER).state;
    expect(run([zh('staging', 1)], contested, LATER * 2).alerts.map(keyOf)).toEqual(['alert.zone.lost']);
  });

  it('an enemy taking ground we never held is silent', () => {
    expect(run([zh('staging', 1)]).alerts).toEqual([]);
    expect(run([zh('staging', -1)]).alerts).toEqual([]);
  });

  it('regaining ground after a contest is gained again; holding it again is not repeated', () => {
    const a = run([zh('staging', 0)]);
    const b = run([zh('staging', -1, true)], a.state, LATER);
    expect(run([zh('staging', 0)], b.state, LATER * 2).alerts.map(keyOf)).toEqual(['alert.zone.gained']);
    expect(run([zh('staging', 0)], a.state).alerts).toEqual([]);
  });

  it('a cut is important and warn, jumps to the first cut tile, and is placed there', () => {
    holders.set('east_pass', 0);
    const { alerts } = run([cor('east_pass', 'interdicted')]);
    holders.clear();
    expect(alerts).toEqual([
      {
        kind: 'supply',
        tier: 'important',
        tone: 'warn',
        line: { key: 'alert.supply.cut', params: { what: 'zone' }, tone: 'warn', place: ['e'] },
        cue: 'alert.important',
        at: { x: 12.5, y: 9.5 },
        marks: [{ x: 12.5, y: 9.5 }],
        count: 1,
      },
    ]);
    expect(nextJump(null, alerts[0].tier, alerts[0].at)).toEqual({ at: { x: 12.5, y: 9.5 }, tier: 'important' });
  });

  it('the convoy (zone null) is worded as the convoy and needs no zone', () => {
    const { alerts } = run([cor(null, 'unreachable')]);
    expect(alerts).toMatchObject([{ kind: 'supply', line: { key: 'alert.supply.cut', params: { what: 'convoy' } } }]);
  });

  it('a route with nothing to point at has no place and no jump', () => {
    holders.set('staging', 0);
    const { alerts } = run([cor('staging', 'vent')]);
    holders.clear();
    expect(alerts).toMatchObject([{ kind: 'supply', at: null, marks: [], line: { place: [] } }]);
  });

  it('a cut on a zone we do not hold is the enemy\'s line and is silent', () => {
    holders.set('east_pass', 1);
    expect(run([cor('east_pass', 'interdicted')]).alerts).toEqual([]);
    holders.clear();
    expect(run([cor('east_pass', 'interdicted')]).alerts).toEqual([]);
  });

  it('open is minor and good, and only follows a cut we told them about', () => {
    expect(run([cor(null, null)]).alerts).toEqual([]);
    const cut = run([cor(null, 'interdicted')]).state;
    const { alerts } = run([cor(null, null)], cut);
    expect(alerts).toMatchObject([{ kind: 'supply', tier: 'minor', tone: 'good', cue: 'alert.minor', line: { key: 'alert.supply.open', params: { what: 'convoy' } } }]);
    expect(run([cor(null, null)], run([cor(null, null)], cut).state).alerts).toEqual([]);
  });

  it('losing a zone clears its remembered cut (C-R19): a later open is not news', () => {
    holders.set('east_pass', 0);
    const held = run([zh('east_pass', 0)]).state;
    const cut = run([cor('east_pass', 'interdicted')], held).state;
    const lostIt = run([zh('east_pass', 1)], cut).state;
    holders.set('east_pass', 0);
    expect(run([cor('east_pass', null)], lostIt).alerts).toEqual([]);
    holders.clear();
  });

  it('a flicker at the edge: one merged feed line, one cue a tick', () => {
    let state = initAlertState();
    const feed = new FeedModel();
    const pushes: string[] = [];
    let ms = 0;
    for (const holder of [0, -1, 0, -1, 0] as const) {
      const r = alertsForTick(state, [], [zh('staging', holder)], world, 40 + ms / 50);
      state = r.state;
      expect(tickCue(r.alerts.map((a) => a.cue))).toBe(r.alerts.length > 0 ? r.alerts[0].cue : null);
      for (const a of r.alerts) if (a.line) pushes.push(feed.push(JSON.stringify([a.line.key, a.line.place]), (ms += 1000)).kind);
    }
    // gained, lost, gained, lost, gained: the two keys alternate, and each
    // repeat inside 8 s merges into the line already saying so.
    expect(pushes).toEqual(['new', 'new', 'merged', 'merged', 'merged']);
  });

  const flicker = (zone: string, holders_: readonly (readonly [number, boolean])[], from: number, step: number) => {
    let state = initAlertState();
    const out: { cue: string | null; marks: number; at: unknown }[] = [];
    holders_.forEach(([h, c], i) => {
      const r = alertsForTick(state, [], [zh(zone, h as -1 | 0 | 1, c)], world, from + i * step);
      state = r.state;
      for (const a of r.alerts) out.push({ cue: a.cue, marks: a.marks.length, at: a.at });
    });
    return { out, state };
  };

  it('a 0/-1 flicker cues and marks once a window; a genuine change after it cues again', () => {
    const seq = Array.from({ length: 20 }, (_, i) => [i % 2 === 0 ? 0 : -1, false] as const);
    const { out, state } = flicker('staging', seq, 40, 4);
    // 20 flips over 76 ticks, inside one 200-tick window: every line, one cue.
    expect(out).toHaveLength(20);
    expect(out.filter((o) => o.cue !== null)).toHaveLength(1);
    expect(out.filter((o) => o.marks > 0)).toHaveLength(1);
    expect(out.filter((o) => o.at !== null)).toHaveLength(1);
    const later = alertsForTick(state, [], [zh('staging', 0)], world, 40 + 76 + 250).alerts;
    expect(later).toMatchObject([{ cue: 'alert.minor', marks: [{ x: 2, y: 3 }] }]);
  });

  it('a 0/-2 (contested) flicker is held to one cue and one mark a window too', () => {
    const seq = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? ([0, false] as const) : ([-1, true] as const)));
    const { out } = flicker('staging', seq, 40, 4);
    expect(out.filter((o) => o.cue !== null)).toHaveLength(1);
    expect(out.filter((o) => o.marks > 0)).toHaveLength(1);
  });

  it('a cut that changes cause is not announced again, and a later open still is', () => {
    holders.set('east_pass', 0);
    const first = run([cor('east_pass', 'interdicted')]);
    expect(first.alerts.map(keyOf)).toEqual(['alert.supply.cut']);
    const again = run([cor('east_pass', 'vent')], first.state);
    expect(again.alerts).toEqual([]);
    const third = run([cor('east_pass', 'unreachable')], again.state);
    expect(third.alerts).toEqual([]);
    expect(run([cor('east_pass', null)], third.state).alerts.map(keyOf)).toEqual(['alert.supply.open']);
  });

  it('taking a zone whose line is already cut announces the cut (no corridor event came)', () => {
    cutZones.add('east_pass');
    holders.set('east_pass', 0);
    const { alerts, state } = run([zh('east_pass', 0)]);
    expect(alerts.map(keyOf)).toEqual(['alert.zone.gained', 'alert.supply.cut']);
    expect(alerts[1]).toMatchObject({ tier: 'important', at: { x: 12.5, y: 9.5 } });
    // remembered, so the line opening later is news
    expect(run([cor('east_pass', null)], state).alerts.map(keyOf)).toEqual(['alert.supply.open']);
  });

  it('taking a zone whose line is open is gained ground only, and a later cut is still news', () => {
    holders.set('east_pass', 0);
    const { alerts, state } = run([zh('east_pass', 0)]);
    expect(alerts.map(keyOf)).toEqual(['alert.zone.gained']);
    expect(run([cor('east_pass', 'interdicted')], state, LATER).alerts.map(keyOf)).toEqual(['alert.supply.cut']);
  });

  it('two zone events in one tick raise one cue', () => {
    const { alerts } = run([zh('staging', 0), zh('east_pass', 0)]);
    expect(alerts).toHaveLength(2);
    expect(tickCue(alerts.map((a) => a.cue))).toBe('alert.minor');
  });

  it('a seat on side 1 reads its own ground, not side 0\'s', () => {
    const one: AlertWorld = { ...world, viewer: 1 };
    expect(alertsForTick(initAlertState(), [], [zh('staging', 0)], one, 40).alerts).toEqual([]);
    expect(alertsForTick(initAlertState(), [], [zh('staging', 1)], one, 40).alerts.map(keyOf)).toEqual(['alert.zone.gained']);
  });

  it('has its lines in the catalogue', () => {
    for (const k of ['zone.gained', 'zone.contested', 'zone.lost', 'supply.cut', 'supply.open']) {
      expect((en as Record<string, string>)['alert.' + k], k).toMatch(/<b>/);
    }
  });
});

describe('alertsForTick — rounds (GH-3284); the sim-fed half is rounds-feed.test.ts', () => {
  const empty = (entity: number): SimEvent => ({ kind: 'storesEmpty', tick: 0, entity, slot: 0, weaponId: 'w' }) as SimEvent;
  const refilled = (entity: number): SimEvent => ({ kind: 'restocked', tick: 0, entity, slot: 0, weaponId: 'w', left: 4, of: 4 }) as SimEvent;
  const dry: AlertWorld = { ...world, roundsSpent: () => true, roundsFull: () => true };
  const keys = (alerts: readonly { line: { key: string } | null }[]): (string | undefined)[] => alerts.map((a) => a.line?.key);

  it('two teams that run dry on one tick are one line with a count, and so are two that are full', () => {
    const out = alertsForTick(initAlertState(), [empty(0), empty(1)], [], dry, 40);
    expect(out.alerts).toHaveLength(1);
    expect(out.alerts[0]).toMatchObject({ kind: 'rounds', count: 2, line: { key: 'alert.roundsOut', params: { name: 'Rifle squad', more: 1 } } });
    const back = alertsForTick(out.state, [refilled(0), refilled(1)], [], dry, 60);
    expect(back.alerts[0]).toMatchObject({ kind: 'rounds', count: 2, line: { key: 'alert.roundsFull', params: { name: 'Rifle squad', more: 1 } } });
  });

  it('a unit lost on the tick it runs dry, or on the tick it fills, is a loss and nothing else', () => {
    expect(keys(alertsForTick(initAlertState(), [empty(0)], [lost(0, 'inf_squad')], dry, 40).alerts)).toEqual([expect.stringMatching(/^alert\.(?!rounds)/)]);
    const { state } = alertsForTick(initAlertState(), [empty(0)], [], dry, 40);
    expect(keys(alertsForTick(state, [refilled(0)], [lost(0, 'inf_squad')], dry, 60).alerts)).toEqual([expect.stringMatching(/^alert\.(?!rounds)/)]);
  });
});
