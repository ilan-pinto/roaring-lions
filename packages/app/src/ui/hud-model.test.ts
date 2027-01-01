// The HUD's arithmetic, tested where it has no DOM to hide in.
//
// The floating layout reports the same fact twice — the hold clock is drawn
// big and centred and stamped inline in the top strip — so the failures worth
// catching here are the ones where two parts of the HUD would disagree with
// each other, and the ones where a field says something that is not true.

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AIR_AIRBORNE, AIR_LANDED, AIR_LANDING, AIR_LIFTING, TICKS_PER_SECOND, WOUND_DOWN, WOUND_STABILISED } from '@lions/sim';
import {
  beatDwellMs,
  clocklessObjectives,
  clockText,
  countSuppressed,
  DEADLINE_TYPES,
  flightKey,
  ridersOf,
  holdClock,
  limitClock,
  LIMIT_CLOCK_TICKS,
  objectiveGlyph,
  roeTone,
  stepBeat,
  stripObjectives,
  textToneClass,
  withoutHiddenClocks,
  worstPenalties,
  groupedPenalties,
  noShotReason,
  type MissionView,
  type ObjectiveView,
} from './hud-model';
import { DEADLINE_WARN_TICKS } from './mission-failure';
import { speakerPlate as speakerPlateOf, speakerPortrait as speakerPortraitOf } from './hud-model';

function obj(over: Partial<ObjectiveView> = {}): ObjectiveView {
  return { id: 'o1', text: 'Hold the west', primary: true, status: 'active', ...over };
}

function mission(objectives: ObjectiveView[], over: Partial<MissionView> = {}): MissionView {
  return { name: 'Beit Sahwan II', objectives, result: 'ongoing', ...over };
}

describe('clockText', () => {
  it('rounds up, so a clock with time on it never reads 0:00', () => {
    expect(clockText(1)).toBe('0:01');
    expect(clockText(0)).toBe('0:00');
  });

  it('pads the seconds', () => {
    expect(clockText(65 * TICKS_PER_SECOND)).toBe('1:05');
    expect(clockText(600 * TICKS_PER_SECOND)).toBe('10:00');
  });
});

describe('holdClock', () => {
  it('is null when nothing is timed', () => {
    expect(holdClock(mission([obj()]))).toBeNull();
    expect(holdClock(null)).toBeNull();
  });

  it('ignores a timed objective that is not active', () => {
    expect(
      holdClock(mission([obj({ status: 'complete', ticksLeft: 100 * TICKS_PER_SECOND })]))
    ).toBeNull();
  });

  it('is untoned above a minute', () => {
    const c = holdClock(mission([obj({ ticksLeft: 160 * TICKS_PER_SECOND })]));
    expect(c).toEqual({ id: 'o1', text: '2:40', tone: '', contested: false });
  });

  it('runs amber under a minute — the last stretch is the part worth watching', () => {
    expect(holdClock(mission([obj({ ticksLeft: 60 * TICKS_PER_SECOND })]))?.tone).toBe('warn');
    expect(holdClock(mission([obj({ ticksLeft: 61 * TICKS_PER_SECOND })]))?.tone).toBe('');
  });

  it('says why a paused clock is paused, or it reads as a broken game', () => {
    const contested = holdClock(
      mission([obj({ ticksLeft: 160 * TICKS_PER_SECOND, paused: 'contested' })])
    );
    expect(contested).toEqual({ id: 'o1', text: '2:40  CONTESTED', tone: 'bad', contested: true });

    const unheld = holdClock(
      mission([obj({ ticksLeft: 160 * TICKS_PER_SECOND, paused: 'unheld' })])
    );
    expect(unheld).toEqual({
      id: 'o1',
      text: '2:40  NOBODY HOLDING',
      tone: 'warn',
      contested: false,
    });
  });

  it('names the objective it belongs to, so the strip can tell whose clock it is', () => {
    // The strip shows the active PRIMARY. Here the only timed objective is a
    // secondary, and stamping its clock beside the primary would report a
    // deadline the primary does not have.
    const m = mission([
      obj({ id: 'take_town', primary: true }),
      obj({ id: 'evac', primary: false, ticksLeft: 90 * TICKS_PER_SECOND }),
    ]);
    expect(holdClock(m)?.id).toBe('evac');
    expect(stripObjectives(m).primary?.id).toBe('take_town');
  });
});

describe('roeTone', () => {
  it('is a verdict at the campaign gate boundaries', () => {
    expect(roeTone(100)).toBe('good');
    expect(roeTone(80)).toBe('good');
    expect(roeTone(79)).toBe('warn');
    expect(roeTone(50)).toBe('warn');
    expect(roeTone(49)).toBe('bad');
    expect(roeTone(0)).toBe('bad');
  });
});

describe('stripObjectives', () => {
  it('shows the primary in hand', () => {
    const m = mission([
      obj({ id: 'a', status: 'complete' }),
      obj({ id: 'b', status: 'active' }),
      obj({ id: 'c', status: 'active' }),
    ]);
    expect(stripObjectives(m).primary?.id).toBe('b');
  });

  it('falls back to the first primary once every primary is done', () => {
    // Going blank at the end of a mission is the failure: the strip should say
    // the work is finished, not stop saying anything.
    const m = mission([obj({ id: 'a', status: 'complete' }), obj({ id: 'b', status: 'complete' })]);
    expect(stripObjectives(m).primary?.id).toBe('a');
  });

  it('is null when a mission declares no primary at all', () => {
    expect(stripObjectives(mission([obj({ primary: false })])).primary).toBeNull();
  });

  it('gives a failable deadline its own line when the strip is showing a different primary', () => {
    // Tel Marum II, 2026-09-06: hold_for first, a 300 s raze deadline third,
    // and the strip showing only the hold. The mission was lost on a clock
    // nobody had seen. The deadline now rides beside the primary, with its
    // own clock and its own tone.
    const m = mission([
      obj({ id: 'hold', type: 'hold_for', ticksLeft: 200 * TICKS_PER_SECOND }),
      obj({ id: 'spotter', type: 'eliminate_hvt' }),
      obj({ id: 'cache', type: 'raze', ticksLeft: 45 * TICKS_PER_SECOND }),
    ]);
    const s = stripObjectives(m);
    expect(s.primary?.id).toBe('hold');
    expect(s.deadline?.objective.id).toBe('cache');
    expect(s.deadline?.text).toBe('0:45');
    expect(s.deadline?.tone).toBe('warn');
    expect(s.primaryOpen).toBe(1); // the spotter, shown nowhere
  });

  it('picks the most urgent deadline, and runs red under thirty seconds', () => {
    const m = mission([
      obj({ id: 'hold', type: 'hold_for', ticksLeft: 200 * TICKS_PER_SECOND }),
      obj({ id: 'evac', type: 'evacuate_before', ticksLeft: 120 * TICKS_PER_SECOND }),
      obj({ id: 'cache', type: 'collapse', ticksLeft: 20 * TICKS_PER_SECOND }),
    ]);
    const s = stripObjectives(m);
    expect(s.deadline?.objective.id).toBe('cache');
    expect(s.deadline?.tone).toBe('bad');
    expect(s.primaryOpen).toBe(1);
  });

  it('does not double up when the shown primary IS the deadline -- its clock is inline', () => {
    const m = mission([
      obj({ id: 'cache', type: 'raze', ticksLeft: 45 * TICKS_PER_SECOND }),
      obj({ id: 'spotter', type: 'eliminate_hvt' }),
    ]);
    const s = stripObjectives(m);
    expect(s.primary?.id).toBe('cache');
    expect(s.deadline).toBeNull();
    expect(s.primaryOpen).toBe(1);
  });

  it('treats a hold or survive clock as no deadline at all -- running out is how those complete', () => {
    const m = mission([
      obj({ id: 'spotter', type: 'eliminate_hvt' }),
      obj({ id: 'hold', type: 'hold_for', ticksLeft: 10 * TICKS_PER_SECOND }),
      obj({ id: 'endure', type: 'survive_until', ticksLeft: 10 * TICKS_PER_SECOND }),
    ]);
    expect(stripObjectives(m).deadline).toBeNull();
    expect(stripObjectives(m).primaryOpen).toBe(2);
  });

  it('counts only the secondaries still open', () => {
    const m = mission([
      obj({ id: 'p', primary: true }),
      obj({ id: 's1', primary: false, status: 'active' }),
      obj({ id: 's2', primary: false, status: 'complete' }),
      obj({ id: 's3', primary: false, status: 'failed' }),
    ]);
    expect(stripObjectives(m).secondaryOpen).toBe(1);
  });
});

describe('objectiveGlyph', () => {
  // GH-261 (Military set B): the dashed "planned" frame, the solid frame
  // with its tick, the framed X -- each toned by an existing theme class.
  const mark = (html: string): string | undefined => /data-symbol="([^"]+)"/.exec(html)?.[1];
  const cls = (html: string): string | undefined => /class="([^"]+)"/.exec(html)?.[1];
  it('distinguishes the three states with a drawn mark, never a character', () => {
    expect(mark(objectiveGlyph('complete'))).toBe('objectiveDone');
    expect(mark(objectiveGlyph('failed'))).toBe('objectiveFailed');
    expect(mark(objectiveGlyph('active'))).toBe('objectiveOpen');
    for (const s of ['complete', 'failed', 'active']) expect(objectiveGlyph(s)).not.toMatch(/[☑☒☐]/);
  });
  it('tones done good and failed bad-text, and leaves open to the ink it sits in', () => {
    expect(cls(objectiveGlyph('complete'))).toContain('rl-good');
    expect(cls(objectiveGlyph('failed'))).toContain('rl-bad-text');
    expect(cls(objectiveGlyph('active'))).not.toMatch(/rl-good|rl-bad/);
  });
});

describe('textToneClass', () => {
  it('routes bad to the readable red, not the fill-only one', () => {
    expect(textToneClass('bad')).toBe('rl-bad-text');
    expect(textToneClass('bad')).not.toBe('rl-bad');
  });

  it('leaves every other tone as the plain rl- class', () => {
    expect(textToneClass('warn')).toBe('rl-warn');
    expect(textToneClass('good')).toBe('rl-good');
    expect(textToneClass('live')).toBe('rl-live');
  });

  it('is empty for an unset tone, matching the old hold/deadline ternaries', () => {
    expect(textToneClass('')).toBe('');
  });
});

describe('countSuppressed', () => {
  const force = (rows: [alive: number, side: number, routed: number, pinned: number][]) => ({
    alive: rows.map((r) => r[0]),
    side: rows.map((r) => r[1]),
    routed: rows.map((r) => r[2]),
    pinned: rows.map((r) => r[3]),
  });

  it('counts only living units on the player side', () => {
    const s = force([
      [1, 0, 0, 1], // ours, pinned
      [0, 0, 0, 1], // dead
      [1, 1, 0, 1], // hostile
      [1, 2, 1, 0], // civilian
    ]);
    expect(countSuppressed(s, 4)).toEqual({ pinned: 1, broken: 0 });
  });

  it('does not count a broken unit twice — the sim flags it pinned as well', () => {
    const s = force([
      [1, 0, 1, 1],
      [1, 0, 0, 1],
    ]);
    expect(countSuppressed(s, 2)).toEqual({ pinned: 1, broken: 1 });
  });

  it('a man lying wounded is no one broken or pinned, whatever flags the sim holds on him (GH-1946)', () => {
    const s = { ...force([[1, 0, 1, 1], [1, 0, 1, 1], [1, 0, 1, 1], [1, 0, 0, 1]]), woundState: [WOUND_DOWN, WOUND_STABILISED, 0, 0] };
    expect(countSuppressed(s, 4)).toEqual({ pinned: 1, broken: 1 });
    // the same force without the wound column reads as before: three broken, one pinned
    const plain = { alive: s.alive, side: s.side, routed: s.routed, pinned: s.pinned };
    expect(countSuppressed(plain, 4)).toEqual({ pinned: 1, broken: 3 });
  });

  it('stops at entityCount rather than at array length', () => {
    const s = force([
      [1, 0, 0, 1],
      [1, 0, 0, 1],
    ]);
    expect(countSuppressed(s, 1)).toEqual({ pinned: 1, broken: 0 });
  });

  it('counts the viewer\'s own force: side 1 for a seat on side 1 (N1a task 6)', () => {
    const s = force([
      [1, 0, 0, 1], // side 0: the enemy to this seat
      [1, 1, 1, 1], // side 1: ours, broken
      [1, 1, 0, 1], // side 1: ours, pinned
      [1, 2, 0, 1], // civilian
    ]);
    expect(countSuppressed(s, 4, 1)).toEqual({ pinned: 1, broken: 1 });
    expect(countSuppressed(s, 4, 0)).toEqual({ pinned: 1, broken: 0 });
  });
});

describe('worstPenalties', () => {
  it('names the two worst, worst first', () => {
    expect(
      worstPenalties([
        ['range', 0.81],
        ['cover', 0.4],
        ['target moving', 0.9],
      ])
    ).toEqual(['cover −60%', 'range −19%']);
  });

  it('drops a factor that rounds to no penalty — a row saying a penalty costs nothing is noise', () => {
    expect(
      worstPenalties([
        ['range', 0.996],
        ['cover', 1],
        ['target moving', 0.9],
      ])
    ).toEqual(['target moving −10%']);
  });

  it('is empty when nothing is degrading the shot', () => {
    expect(worstPenalties([['range', 1]])).toEqual([]);
  });
});

describe('stepBeat', () => {
  it('clamps rather than wraps — a briefing is an ordered account', () => {
    expect(stepBeat(0, 4, -1)).toBe(0);
    expect(stepBeat(3, 4, 1)).toBe(3);
    expect(stepBeat(1, 4, 1)).toBe(2);
    expect(stepBeat(1, 4, -1)).toBe(0);
  });

  it('survives a mission with no briefing', () => {
    expect(stepBeat(0, 0, 1)).toBe(0);
  });
});

describe('beatDwellMs', () => {
  it('gives a long beat longer, so the bar does not fold mid-sentence', () => {
    const short = 'Go.';
    const long = 'x'.repeat(400);
    expect(beatDwellMs(long)).toBeGreaterThan(beatDwellMs(short));
  });

  it('floors at six seconds, so a one-word beat is still readable', () => {
    expect(beatDwellMs('Go.')).toBe(6000);
  });
});

describe('withoutHiddenClocks (GH-345 clock: false)', () => {
  const objs = [
    { id: 'survive_relief', text: 'Hold', primary: true, status: 'active', type: 'survive_until', ticksLeft: 6000 },
    { id: 'evac', text: 'Evacuate', primary: true, status: 'active', type: 'evacuate_before', ticksLeft: 5400 },
  ];
  it('drops only the clockless objective countdown, so the strip shows the one that can fail', () => {
    const out = withoutHiddenClocks(objs, clocklessObjectives([{ id: 'survive_relief', clock: false }, { id: 'evac' }]));
    expect(out[0].ticksLeft).toBeUndefined();
    expect(out[1].ticksLeft).toBe(5400);
    expect(holdClock({ name: 'x', result: 'ongoing', objectives: out })?.id).toBe('evac');
  });
  it('gives the clock back once no other countdown is running (WP-P3, PA-05)', () => {
    const later: { id: string; text: string; primary: boolean; status: string; type: string; ticksLeft?: number }[] = [
      objs[0],
      { id: 'evac', text: 'Evacuate', primary: true, status: 'complete', type: 'evacuate_before' },
    ];
    const out = withoutHiddenClocks(later, clocklessObjectives([{ id: 'survive_relief', clock: false }, { id: 'evac' }]));
    expect(out[0].ticksLeft).toBe(6000);
    expect(holdClock({ name: 'x', result: 'ongoing', objectives: out })?.id).toBe('survive_relief');
  });
  it('changes nothing for a mission that authors no clock: false', () => {
    expect(withoutHiddenClocks(objs, clocklessObjectives(undefined))).toEqual(objs);
  });
});

describe('groupedPenalties (pass C2/C4, D4, PA-15)', () => {
  const words = { them: 'them', us: 'us' } as const;
  it('names whose each of the two worst factors is, the target’s first', () => {
    expect(
      groupedPenalties(
        [
          ['cover', 0.09, 'them'],
          ['range', 1, 'them'],
          ['shaken', 0.8, 'us'],
        ],
        words
      )
    ).toEqual(['them cover −91%', 'us shaken −20%']);
  });
  it('drops a group with nothing in the worst two', () => {
    expect(
      groupedPenalties(
        [
          ['cover', 0.5, 'them'],
          ['moving', 0.6, 'them'],
          ['shaken', 0.9, 'us'],
        ],
        words
      )
    ).toEqual(['them cover −50% · moving −40%']);
  });
});

describe('noShotReason (pass C2/C4, D4)', () => {
  const rifle = { range: 8, minRange: 0 };
  const mortar = { range: 20, minRange: 3 };
  it('says gun out, under cover, out of range, too close or no sight -- in projectHit’s order', () => {
    expect(noShotReason([{ gunOut: true, distTiles: 2, weapons: [rifle] }], true)).toBe('gunOut');
    expect(noShotReason([{ gunOut: false, distTiles: 2, weapons: [rifle] }], true)).toBe('contained');
    expect(noShotReason([{ gunOut: false, distTiles: 11, weapons: [rifle] }], false)).toBe('outOfRange');
    expect(noShotReason([{ gunOut: false, distTiles: 2, weapons: [mortar] }], false)).toBe('tooClose');
    expect(noShotReason([{ gunOut: false, distTiles: 6, weapons: [rifle] }], false)).toBe('noSight');
  });
  it('is mixed when the selection does not agree', () => {
    expect(
      noShotReason(
        [
          { gunOut: false, distTiles: 11, weapons: [rifle] },
          { gunOut: false, distTiles: 6, weapons: [rifle] },
        ],
        false
      )
    ).toBe('mixed');
  });
});

describe('limitClock (GH-540, the last minute only)', () => {
  const at = (limitTicksLeft: number | undefined, result: MissionView['result'] = 'ongoing') =>
    limitClock({ ...mission([obj({})]), limitTicksLeft, result });

  it('is absent before the last minute, and without a limit', () => {
    expect(at(61 * TICKS_PER_SECOND)).toBeNull();
    expect(at(60 * TICKS_PER_SECOND + 1)).toBeNull();
    expect(at(undefined)).toBeNull();
  });
  it('counts the last minute down, amber, then red from 0:30', () => {
    expect(at(60 * TICKS_PER_SECOND)).toEqual({ text: 'Time left 1:00', tone: 'warn' });
    expect(at(59 * TICKS_PER_SECOND)).toEqual({ text: 'Time left 0:59', tone: 'warn' });
    expect(at(31 * TICKS_PER_SECOND)).toEqual({ text: 'Time left 0:31', tone: 'warn' });
    expect(at(30 * TICKS_PER_SECOND)).toEqual({ text: 'Time left 0:30', tone: 'bad' });
  });
  it('is gone at zero and once the mission has ended, whatever the clock says', () => {
    expect(at(0)).toBeNull();
    expect(at(20 * TICKS_PER_SECOND, 'defeat')).toBeNull();
    expect(at(20 * TICKS_PER_SECOND, 'victory')).toBeNull();
  });
  it('starts on the same tick as the feed warning', () => {
    expect(LIMIT_CLOCK_TICKS).toBe(DEADLINE_WARN_TICKS);
  });
});

describe('flightKey (GH-698)', () => {
  it('names each of the four flight states by its own key', () => {
    expect(flightKey(AIR_AIRBORNE)).toBe('hud.card.air.airborne');
    expect(flightKey(AIR_LANDING)).toBe('hud.card.air.landing');
    expect(flightKey(AIR_LANDED)).toBe('hud.card.air.landed');
    expect(flightKey(AIR_LIFTING)).toBe('hud.card.air.lifting');
  });
});

describe('ridersOf (GH-698)', () => {
  it('lists the living units carried by that carrier, and no other', () => {
    const st = {
      carriedBy: Int32Array.from([-1, 0, 0, 3, 0, 0]),
      alive: Uint8Array.from([1, 1, 1, 1, 0, 1]),
    };
    // 4 is dead, 3 rides another carrier, and 5 sits past `count`.
    expect(ridersOf(st, 5, 0)).toEqual([1, 2]);
  });
});

describe('speakerPlate and speakerPortrait (GH-2176: Gal Sela is a named voice)', () => {
  type Person = { plate: string; portrait?: string };
  const people: { shai: Person; idit: Person; gal: Person; enemy: { portrait?: string } } = {
    shai: { plate: 'Hammai', portrait: 'shai.png' },
    idit: { plate: 'Zohar', portrait: 'idit.png' },
    gal: { plate: 'Sela' },
    enemy: { portrait: 'villain.png' },
  };

  it('names each of the three people by their own plate', () => {
    expect(speakerPlateOf(people, 'shai')).toBe('Hammai');
    expect(speakerPlateOf(people, 'idit')).toBe('Zohar');
    expect(speakerPlateOf(people, 'gal')).toBe('Sela');
  });

  it('never labels a gal line ENEMY, which is what the fall-through did before she had a branch', () => {
    expect(speakerPlateOf(people, 'gal')).not.toBe(speakerPlateOf(people, 'enemy'));
    expect(speakerPlateOf(people, 'gal')).not.toBe(speakerPlateOf(people, 'net'));
  });

  it('shows the hatch for Gal while she has no portrait, and never the villain face', () => {
    expect(speakerPortraitOf(people, 'gal')).toBeUndefined();
    expect(speakerPortraitOf(people, 'enemy')).toBe('villain.png');
    const withFace = { ...people, gal: { plate: 'Sela', portrait: 'gal.png' } };
    expect(speakerPortraitOf(withFace, 'gal')).toBe('gal.png');
  });
});

// GH-3257: an escort may carry a deadline (GH-3189). The sim reports it as `ticksLeft` on the escort's row only when it has one.
describe('an escort with a deadline, on the objective strip (GH-3257)', () => {
  const S = TICKS_PER_SECOND;
  const hold = (over: Partial<ObjectiveView> = {}): ObjectiveView =>
    obj({ id: 'hold', type: 'hold_for', text: 'Hold the quay', ticksLeft: 200 * S, ...over });
  const escort = (ticksLeft: number | undefined, over: Partial<ObjectiveView> = {}): ObjectiveView =>
    obj({ id: 'convoy', type: 'escort', text: 'Bring the convoy to the quay', ticksLeft, ...over });

  it('gets the deadline line while the strip shows another primary, amber under a minute and red under thirty seconds', () => {
    const line = (ticksLeft: number) => stripObjectives(mission([hold(), escort(ticksLeft)])).deadline;
    expect(line(200 * S)).toEqual({ objective: escort(200 * S), text: '3:20', tone: '' });
    expect(line(61 * S)?.tone).toBe('');
    expect(line(60 * S)).toEqual({ objective: escort(60 * S), text: '1:00', tone: 'warn' });
    expect(line(30 * S)?.tone).toBe('bad');
  });

  it('is the urgent one when it runs out before another deadline, and not when it runs out after', () => {
    const raze = (ticksLeft: number) => obj({ id: 'raze', type: 'raze', text: 'Level the post', ticksLeft });
    expect(stripObjectives(mission([hold(), raze(100 * S), escort(50 * S)])).deadline?.objective.id).toBe('convoy');
    expect(stripObjectives(mission([hold(), raze(50 * S), escort(100 * S)])).deadline?.objective.id).toBe('raze');
  });

  it('once it is the primary the strip shows, its count is the inline clock and there is no second line', () => {
    const m = mission([hold({ status: 'complete', ticksLeft: undefined }), escort(52 * S)]);
    expect(stripObjectives(m).primary?.id).toBe('convoy');
    expect(stripObjectives(m).deadline).toBeNull();
    expect(holdClock(m)).toEqual({ id: 'convoy', text: '0:52', tone: 'warn', contested: false });
  });

  it('an escort with no deadline is unchanged: no line, no clock', () => {
    const m = mission([hold(), escort(undefined)]);
    expect(stripObjectives(m).deadline).toBeNull();
    expect(stripObjectives(m).primaryOpen).toBe(1); // counted as open work, as before
    expect(holdClock(mission([escort(undefined)]))).toBeNull();
  });

  it('a lost mission says so on the escort\'s line too', () => {
    const lost = mission([hold(), escort(40 * S)], { result: 'defeat' });
    expect(stripObjectives(lost).deadline).toEqual({ objective: escort(40 * S), text: 'MISSION FAILED', tone: 'bad' });
  });
});

// GH-3257: the app had two lists of the types with a deadline, and they had to be kept in step by hand.
describe('the types with a deadline: one list (GH-3257)', () => {
  it('is these four', () => {
    expect([...DEADLINE_TYPES].sort()).toEqual(['collapse', 'escort', 'evacuate_before', 'raze']);
  });

  it('is written once in the app: no other source file holds a set that names evacuate_before', () => {
    const SRC = fileURLToPath(new URL('../', import.meta.url));
    const files = (readdirSync(SRC, { recursive: true }) as string[])
      .map((f) => f.replaceAll('\\', '/'))
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    // Any `new Set([...])` literal, typed or not, whose members name the type every such list has to name.
    const LIST = /new Set(?:<[^>]*>)?\(\[[^\]]*'evacuate_before'[^\]]*\]/;
    const holders = files.filter((f) => LIST.test(readFileSync(SRC + f, 'utf8')));
    expect(files.length).toBeGreaterThan(300); // the walk did read the app
    expect(holders).toEqual(['ui/hud-model.ts']);
  });
});

// GH-3258: the strip stamped a count beside its objective only when that objective was the FIRST active timed row. A deadline
// in hand lost its count for as long as an earlier row (a timed secondary) was still counting.
describe('the strip counts the objective in hand, whatever row comes before it (GH-3258)', () => {
  const S = TICKS_PER_SECOND;
  const screen = obj({ id: 'screen', type: 'survive_until', primary: false, text: 'Stay in the field', ticksLeft: 172 * S });
  const evac = (over: Partial<ObjectiveView> = {}): ObjectiveView =>
    obj({ id: 'evac', type: 'evacuate_before', text: 'Get them out', ticksLeft: 232 * S, ...over });

  it('a timed secondary listed first does not take the count from the primary in hand', () => {
    const s = stripObjectives(mission([screen, evac()]));
    expect(s.primary?.id).toBe('evac');
    expect(s.clock).toEqual({ id: 'evac', text: '3:52', tone: '', contested: false });
    // The big centre clock is still the first timed row's, as before.
    expect(holdClock(mission([screen, evac()]))?.id).toBe('screen');
  });

  it('says why a paused count is paused, and runs amber under a minute, as the big clock does', () => {
    const hold = (over: Partial<ObjectiveView>) => stripObjectives(mission([screen, obj({ id: 'hold', type: 'hold_for', ticksLeft: 160 * S, ...over })])).clock;
    expect(hold({ paused: 'contested' })).toEqual({ id: 'hold', text: '2:40  CONTESTED', tone: 'bad', contested: true });
    expect(hold({ paused: 'unheld' })).toEqual({ id: 'hold', text: '2:40  NOBODY HOLDING', tone: 'warn', contested: false });
    expect(hold({ paused: 'unheld', outside: 2 })?.text).toBe(holdClock(mission([obj({ ticksLeft: 160 * S, paused: 'unheld', outside: 2 })]))?.text);
    expect(hold({ ticksLeft: 60 * S })?.tone).toBe('warn');
    expect(hold({ ticksLeft: 61 * S })?.tone).toBe('');
  });

  it('has no count for an objective in hand that is not timed, or not active', () => {
    expect(stripObjectives(mission([screen, obj({ id: 'find', type: 'locate' })])).clock).toBeNull();
    expect(stripObjectives(mission([evac({ status: 'complete' })])).clock).toBeNull();
    expect(stripObjectives(mission([obj({ primary: false, ticksLeft: 90 * S })])).clock).toBeNull(); // no primary at all
  });

  it('a lost mission says so in place of the frozen count', () => {
    expect(stripObjectives(mission([screen, evac()], { result: 'defeat' })).clock).toEqual({ id: 'evac', text: 'MISSION FAILED', tone: 'bad', contested: false });
  });

  it('one other running count at most: the most urgent deadline that is not the one in hand, and never the same objective twice', () => {
    const raze = (id: string, secs: number) => obj({ id, type: 'raze', text: id, ticksLeft: secs * S });
    const s = stripObjectives(mission([screen, evac(), raze('a', 200), raze('b', 90), raze('c', 120)]));
    expect(s.clock?.id).toBe('evac');
    expect(s.deadline?.objective.id).toBe('b');
    expect(s.deadline?.text).toBe('1:30');
    // The deadline in hand runs out LAST here and still has the inline count, not the second line.
    const last = stripObjectives(mission([screen, evac({ ticksLeft: 400 * S }), raze('a', 200)]));
    expect([last.clock?.id, last.deadline?.objective.id]).toEqual(['evac', 'a']);
  });
});

