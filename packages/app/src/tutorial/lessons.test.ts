/**
 * PA-12: beats 6 and 9 of the shipped tutorial end on the LESSON, never on a
 * timer.
 *
 * Both used to carry an `elapsed_s` backstop (60 s and 120 s) that cleared the
 * beat whatever the player did, and in the first-session walk both lessons
 * were missed and both beats ended on that clock: beat 6 asked for a stillness
 * an attack-moving squad could not give, and beat 12's mortar walked into its
 * own minimum range and never fired. This walks the REAL step data through the
 * real reducer: a player who does the lesson clears the beat, and a player who
 * does nothing does not, however long they wait. The mission's own 720 s
 * `survive_until` is the backstop now, as it is for every other beat.
 *
 * GH-420 T4: beat 6 teaches the right-click on an identified enemy (the
 * `attack` intent). H still clears it, so a player who halts and lets the
 * squad pick its own shot is not stranded, and beat 12 accepts the right-click
 * as the order it gives the mortar.
 *
 * The world half -- that a halted or ordered squad really does fire with odds
 * on the panel, and that a halted or ordered mortar really does bill a round
 * into the flagged zone -- is `tools/src/tutorial_lessons_world.test.ts`.
 */

import { describe, expect, it } from 'vitest';
import { tutorials } from '@lions/data';
import type { MissionEvent, SimEvent } from '@lions/sim';
import { advance, fieldCensus, initTutorial, type StepJson, type TutorialInput, type TutorialState } from './runtime';
import { stepText } from './text';

const tutorial = (tutorials as Record<string, { steps: StepJson[] } | undefined>).beit_sahwan_0;
if (tutorial === undefined) throw new Error('beit_sahwan_0 tutorial missing');
const steps = tutorial.steps;

/** Open the named beat at `nowMs`, as `advance` does when the previous one clears. */
function openAt(id: string, nowMs: number): TutorialState {
  const index = steps.findIndex((s) => s.id === id);
  if (index < 0) throw new Error(`no step ${id}`);
  return { ...initTutorial(steps, nowMs), index };
}

/** Side lookup for the fake world: entity 1 is the player's, 2 the enemy's. */
const sideOf = (e: number): number => (e === 2 ? 1 : 0);

const fireAtEnemy: SimEvent = {
  kind: 'fire',
  tick: 1,
  shooter: 1,
  target: 2,
  weaponId: 'rifle',
  pHit: 0,
  roll: 0,
  willHit: false,
  breakdown: { accuracy: 0, rangeFalloff: 0, coverMod: 0, motionMod: 0, stanceMod: 0, suppressionMod: 0 },
};
const conductLine: MissionEvent = { kind: 'roe', tick: 1, penalty: 5, reason: 'fire into protected structure (z_clinic)', score: 95 };

/** Twelve minutes of nothing but frames, four a second -- longer than the
 *  mission's own 720 s backstop. */
function idle(s: TutorialState, fromMs: number): TutorialState {
  for (let t = fromMs; t <= fromMs + 720_000; t += 250) s = advance(s, { kind: 'tick' }, t);
  return s;
}

function feed(s: TutorialState, inputs: [number, TutorialInput][]): TutorialState {
  for (const [t, input] of inputs) s = advance(s, input, t);
  return s;
}

describe('beat 6, identify then shoot (PA-12, GH-420)', () => {
  const id = 'identify_then_shoot';
  const attackEnemy: TutorialInput = { kind: 'intent', intent: { kind: 'attack', ids: [1], target: 2 } };
  const haltSquad: TutorialInput = { kind: 'intent', intent: { kind: 'halt', ids: [1] } };
  const oddsOnEnemy = (projection: 'shot' | 'cover' | 'moving' | 'unidentified'): TutorialInput => ({
    kind: 'hover',
    entity: 2,
    structure: -1,
    sideOf,
    projection,
  });
  const shotTaken: TutorialInput = { kind: 'sim', event: fireAtEnemy, sideOf };
  const stillOpen = (s: TutorialState): boolean => s.steps[s.index].id === id;

  it('does not end on a timer when the player does nothing', () => {
    const s = idle(openAt(id, 0), 0);
    expect(stillOpen(s)).toBe(true);
  });

  it('does not end on the squad firing by itself, without the player ordering the shot or standing it still', () => {
    // The old failure: an attack-moving squad fires on its own. That alone is
    // not the lesson -- ordering the shot, or standing still for it, is.
    let s = openAt(id, 0);
    s = feed(s, [
      [1000, shotTaken],
      [2000, oddsOnEnemy('shot')],
    ]);
    s = idle(s, 3000);
    expect(stillOpen(s)).toBe(true);
  });

  it('ends when the player right-clicks an identified enemy, the panel gave odds, and the squad takes the shot', () => {
    let s = openAt(id, 0);
    s = feed(s, [
      [1000, oddsOnEnemy('unidentified')],
      [4000, oddsOnEnemy('cover')],
      [4500, attackEnemy],
    ]);
    expect(stillOpen(s)).toBe(true);
    s = feed(s, [[9500, shotTaken]]);
    expect(stillOpen(s)).toBe(false);
  });

  it('still ends when the player halts, the panel gives odds, and the squad takes the shot', () => {
    let s = openAt(id, 0);
    s = feed(s, [
      [1000, haltSquad],
      [4000, oddsOnEnemy('unidentified')],
    ]);
    expect(stillOpen(s)).toBe(true);
    s = feed(s, [
      [9000, oddsOnEnemy('cover')],
      [9500, shotTaken],
    ]);
    expect(stillOpen(s)).toBe(false);
  });

  it('needs all three legs: the order, the readable odds, and the shot', () => {
    const legs: Record<string, TutorialInput> = { order: attackEnemy, odds: oddsOnEnemy('shot'), shot: shotTaken };
    for (const missing of Object.keys(legs)) {
      let s = openAt(id, 0);
      let t = 1000;
      for (const [leg, input] of Object.entries(legs)) if (leg !== missing) s = advance(s, input, (t += 1000));
      s = idle(s, t);
      expect(stillOpen(s), `cleared without the ${missing} leg`).toBe(true);
    }
  });

  it('is not cleared by an ordinary move order: only the right-click on an enemy, or H, is the lesson', () => {
    let s = openAt(id, 0);
    s = feed(s, [
      [1000, { kind: 'intent', intent: { kind: 'order', verb: 'move', ids: [1], x: 20, y: 20, append: false } }],
      [2000, { kind: 'intent', intent: { kind: 'order', verb: 'attackMove', ids: [1], x: 20, y: 20, append: false } }],
      [3000, oddsOnEnemy('shot')],
      [4000, shotTaken],
    ]);
    s = idle(s, 5000);
    expect(stillOpen(s)).toBe(true);
  });

  it('teaches the right-click in its text, and keeps H for the squad that is halted instead', () => {
    const beat = steps.find((x) => x.id === id) as StepJson;
    for (const [what, text] of [['teach', stepText('beit_sahwan_0', beat).teach], ['nudge', stepText('beit_sahwan_0', beat).nudge ?? '']] as const) {
      expect(text, `beat 6 ${what} no longer names the right-click it awaits`).toMatch(/right-click/i);
      expect(text, `beat 6 ${what} dropped H, which still clears the beat`).toMatch(/\bH\b/);
    }
  });
});

describe('beat 12, what a shot costs (PA-12)', () => {
  const id = 'what_a_shot_costs';

  it('does not end on a timer when the player does nothing', () => {
    const s = idle(openAt(id, 0), 0);
    expect(s.index).toBe(steps.findIndex((x) => x.id === id));
    expect(s.done).toBe(false);
  });

  it('does not end on a Conduct line the player never ordered', () => {
    let s = openAt(id, 0);
    s = feed(s, [[20_000, { kind: 'mission', event: conductLine }]]);
    s = idle(s, 21_000);
    expect(s.done).toBe(false);
  });

  it('ends when the player holds the mortar and a round is billed', () => {
    let s = openAt(id, 0);
    s = feed(s, [
      [3000, { kind: 'intent', intent: { kind: 'halt', ids: [5] } }],
      [40_000, { kind: 'mission', event: conductLine }],
    ]);
    expect(s.done).toBe(true);
  });

  it('ends when the player right-clicks an enemy for the mortar and a round is billed (GH-420)', () => {
    let s = openAt(id, 0);
    s = feed(s, [
      [3000, { kind: 'intent', intent: { kind: 'attack', ids: [5], target: 2 } }],
      [40_000, { kind: 'mission', event: conductLine }],
    ]);
    expect(s.done).toBe(true);
  });

  it('is not cleared by selecting the mortar and nothing else', () => {
    let s = openAt(id, 0);
    s = feed(s, [
      [1000, { kind: 'intent', intent: { kind: 'select', ids: [5], via: 'click' } }],
      [40_000, { kind: 'mission', event: conductLine }],
    ]);
    s = idle(s, 41_000);
    expect(s.done).toBe(false);
  });

  it('holds the invoice beat open for its twelve seconds even when the bill comes at once', () => {
    let s = openAt(id, 0);
    s = feed(s, [
      [1000, { kind: 'intent', intent: { kind: 'halt', ids: [5] } }],
      [2000, { kind: 'mission', event: conductLine }],
    ]);
    expect(s.done).toBe(false);
    s = advance(s, { kind: 'tick' }, 12_500);
    expect(s.done).toBe(true);
  });
});

/** GH-1408: the way out of beats 5 and 6 for a player who cleared the range
 *  first. A state of the world (no enemy left, and the range was delivered),
 *  never a clock: the PA-12 pins above stay exactly as they were. */
describe('beats 5 and 6 when the range has been cleared (GH-1408)', () => {
  const field = (alive: number, spawned: number): TutorialInput => ({ kind: 'field', alive, spawned });
  const open5 = (): TutorialState => openAt('read_before_you_fire', 0);
  const open6 = (): TutorialState => openAt('identify_then_shoot', 0);
  const at = (s: TutorialState): string => (s.done ? 'done' : s.steps[s.index].id);

  it('beat 5 releases when all five enemies the mission fields are dead', () => {
    expect(at(advance(open5(), field(0, 5), 1000))).toBe('identify_then_shoot');
    expect(at(advance(open5(), field(0, 7), 1000))).toBe('identify_then_shoot');
  });

  it('beat 6 releases the same way', () => {
    expect(at(advance(open6(), field(0, 5), 1000))).toBe('use_the_ground');
  });

  it('does not release while any enemy lives, whatever the head count says', () => {
    for (const id of ['read_before_you_fire', 'identify_then_shoot']) {
      let s = openAt(id, 0);
      for (const alive of [1, 2, 5]) s = advance(s, field(alive, 5), 1000);
      expect(at(s), id).toBe(id);
    }
  });

  it('does not release a range that has not been delivered yet', () => {
    // The contact in the field is dead, the four on the range are not out yet:
    // an empty field here is a lesson not yet started, not a lesson missed.
    for (const id of ['read_before_you_fire', 'identify_then_shoot']) {
      expect(at(advance(openAt(id, 0), field(0, 1), 1000)), id).toBe(id);
      expect(at(advance(openAt(id, 0), field(0, 4), 1000)), id).toBe(id);
    }
  });

  it('is still not a clock: a quiet field with enemies alive holds both beats for twelve minutes', () => {
    for (const id of ['read_before_you_fire', 'identify_then_shoot']) {
      let s = openAt(id, 0);
      for (let t = 0; t <= 720_000; t += 250) {
        s = advance(s, field(3, 5), t);
        s = advance(s, { kind: 'tick' }, t);
      }
      expect(at(s), id).toBe(id);
    }
  });

  it('beat 5 still clears on the four readings with enemies alive, and does not need the field', () => {
    const reading = (projection: 'unidentified' | 'cover' | 'moving' | 'out_of_reach'): TutorialInput => ({
      kind: 'hover',
      entity: 2,
      structure: -1,
      sideOf,
      projection,
    });
    let s = open5();
    for (const p of ['unidentified', 'cover', 'moving'] as const) s = advance(s, reading(p), 1000);
    expect(at(s)).toBe('read_before_you_fire');
    s = advance(s, reading('out_of_reach'), 1000);
    expect(at(s)).toBe('identify_then_shoot');
  });
});

/** GH-2650: beat 12's way out for a player who cleared the clinic first, as
 *  GH-1408 gave beats 5 and 6. The roe leg takes the same state of the world
 *  (every enemy fielded is dead, and at least seven were), never a clock; the
 *  halt/order/attack leg and the twelve seconds stand, and so does every PA-12
 *  pin above. Seven is the field contact, the four on the range and the
 *  clinic pair, but it is a floor on a head count, not a proof the pair came:
 *  a wounded man is a new side-1 entity and counts too. */
describe('beat 12 when the clinic has been cleared (GH-2650)', () => {
  const id = 'what_a_shot_costs';
  const field = (alive: number, spawned: number): TutorialInput => ({ kind: 'field', alive, spawned });
  const holdMortar: TutorialInput = { kind: 'intent', intent: { kind: 'halt', ids: [5] } };

  it('releases a player who holds the mortar with no enemy left, after its twelve seconds', () => {
    let s = feed(openAt(id, 0), [
      [1000, holdMortar],
      [2000, field(0, 7)],
    ]);
    expect(s.done).toBe(false);
    s = advance(s, { kind: 'tick' }, 12_500);
    expect(s.done).toBe(true);
    expect(advance(feed(openAt(id, 0), [[1000, holdMortar], [2000, field(0, 11)]]), { kind: 'tick' }, 12_500).done).toBe(true);
  });

  it('holds the beat while any enemy lives, for twelve minutes, with no Conduct line', () => {
    let s = feed(openAt(id, 0), [[1000, holdMortar]]);
    for (let t = 1000; t <= 720_000; t += 250) {
      s = advance(s, field(1, 7), t);
      s = advance(s, { kind: 'tick' }, t);
    }
    expect(s.done).toBe(false);
  });

  it('does not release on an empty field with fewer than seven ever fielded', () => {
    let s = feed(openAt(id, 0), [[1000, holdMortar], [2000, field(0, 6)]]);
    s = advance(s, { kind: 'tick' }, 40_000);
    expect(s.done).toBe(false);
  });

  it('still needs the order: an empty field and no halt, order or attack holds the beat', () => {
    let s = feed(openAt(id, 0), [[2000, field(0, 7)]]);
    s = idle(s, 2000);
    expect(s.done).toBe(false);
  });

  // GH-2683, case 1: a wounded man by the clinic is DOWN (`sim.isDown`): nothing may fire on him and he never gets up, yet
  // he held the beat until he bled out (up to 60 s), under a 25 s nudge telling the player to hold a mortar that had nothing to
  // fire at. The census leaves him out of the living, so he no longer holds it.
  it('releases a player whose only enemy left by the clinic is a wounded man who is down, at twelve seconds, before the nudge', () => {
    // Seven fielded: six dead, one down (a wounded man, a new side-1 entity of his own).
    const side = [0, 1, 1, 1, 1, 1, 1, 1];
    const alive = [1, 0, 0, 0, 0, 0, 0, 1];
    const down = (i: number): boolean => i === 7;
    let s = feed(openAt(id, 0), [
      [1000, holdMortar],
      [2000, fieldCensus(side, alive, side.length, down)],
    ]);
    s = advance(s, { kind: 'tick' }, 12_500);
    expect(s.done).toBe(true);
    expect(s.nudging).toBe(false);
  });

  // GH-2683, case 2: a field mark taken while the clinic was empty must not stand once a later spawn puts an enemy back.
  it('does not release on an empty field that a later spawn has since refilled: the field mark is re-read on every census', () => {
    let s = feed(openAt(id, 0), [
      [1000, field(0, 7)],
      [2000, field(1, 8)],
      [3000, holdMortar],
    ]);
    s = advance(s, { kind: 'tick' }, 12_500);
    expect(s.done).toBe(false);
    // The new man dies: the field is empty again, and the beat releases on that census.
    s = advance(s, field(0, 8), 13_000);
    expect(s.done).toBe(true);
  });

  // GH-1408: the clinic, not the map. `clinic` is what the census reads inside z_clinic; the map figures beside it keep an enemy
  // alive on the range, so the whole-field leaf cannot be what releases the beat.
  const clinic = (alive: number, spawned: number): TutorialInput => ({
    kind: 'field',
    alive: 1 + alive,
    spawned: 7,
    zones: { z_clinic: { alive, spawned } },
  });

  it('releases a player who holds the mortar with nobody left at the clinic, though an enemy lives on the range', () => {
    let s = feed(openAt(id, 0), [[1000, holdMortar], [2000, clinic(0, 2)]]);
    expect(s.done).toBe(false);
    s = advance(s, { kind: 'tick' }, 12_500);
    expect(s.done).toBe(true);
    expect(s.nudging).toBe(false);
  });

  it('holds while one of the pair can still fight, for twelve minutes: it is still not a clock', () => {
    let s = feed(openAt(id, 0), [[1000, holdMortar]]);
    for (let t = 1000; t <= 720_000; t += 250) {
      s = advance(s, clinic(1, 2), t);
      s = advance(s, { kind: 'tick' }, t);
    }
    expect(s.done).toBe(false);
  });

  it('does not release a clinic the pair has not come to yet', () => {
    for (const seen of [0, 1]) {
      let s = feed(openAt(id, 0), [[1000, holdMortar], [2000, clinic(0, seen)]]);
      s = advance(s, { kind: 'tick' }, 40_000);
      expect(s.done, `${seen} ever at the clinic`).toBe(false);
    }
  });

  it('still needs the order when the clinic is empty', () => {
    let s = feed(openAt(id, 0), [[2000, clinic(0, 2)]]);
    s = idle(s, 2000);
    expect(s.done).toBe(false);
  });
});
