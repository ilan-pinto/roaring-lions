import { describe, expect, it } from 'vitest';
import { tutorials } from '@lions/data';
import { buildMissionWorld, plainInputs } from '../net/mission-game.test-helper';
import type { FireState } from '../ui/fire-state';
import {
  advance,
  fieldCensus,
  initTutorial,
  matches,
  productionInputs,
  type PredicateJson,
  type StepJson,
  type TutorialInput,
  type TutorialLineView,
} from './runtime';

const STEPS: StepJson[] = [
  {
    id: 'take_command',
    await: { kind: 'intent', intent: 'select' },
    nudge_after_s: 12,
  },
  {
    id: 'move',
    await: { kind: 'intent', intent: 'order', verb: 'attackMove' },
  },
  {
    id: 'pin',
    await: { kind: 'sim', event: 'pinned', side: 1 },
  },
];

describe('advance', () => {
  it('opens on the first step', () => {
    const s = initTutorial(STEPS, 0);
    expect(s.index).toBe(0);
    expect(s.done).toBe(false);
    expect(s.openedAtMs).toBe(0);
  });

  it('advances when the awaited intent arrives', () => {
    let s = initTutorial(STEPS, 0);
    s = advance(s, { kind: 'intent', intent: { kind: 'select', ids: [1], via: 'click' } }, 1000);
    expect(s.index).toBe(1);
    expect(s.openedAtMs).toBe(1000);
  });

  it('does not advance on a different intent', () => {
    let s = initTutorial(STEPS, 0);
    s = advance(s, { kind: 'intent', intent: { kind: 'halt', ids: [1] } }, 500);
    expect(s.index).toBe(0);
  });

  it('does not advance on the right intent kind with the wrong narrowing', () => {
    // The move lesson wants an attackMove. A plain move is the same kind and
    // must not satisfy it, or the step teaches the wrong verb.
    let s = initTutorial(STEPS, 0);
    s = advance(s, { kind: 'intent', intent: { kind: 'select', ids: [1], via: 'click' } }, 0);
    expect(s.index).toBe(1);
    s = advance(s, { kind: 'intent', intent: { kind: 'order', verb: 'move', ids: [1], x: 0, y: 0, append: false } }, 10);
    expect(s.index).toBe(1);
    s = advance(s, { kind: 'intent', intent: { kind: 'order', verb: 'attackMove', ids: [1], x: 0, y: 0, append: false } }, 20);
    expect(s.index).toBe(2);
  });

  it('advances on a sim event, restricted to the named side', () => {
    let s = { ...initTutorial(STEPS, 0), index: 2 };
    s = advance(s, { kind: 'sim', event: { kind: 'pinned', tick: 5, entity: 3 }, sideOf: () => 0 }, 100);
    expect(s.index).toBe(2); // our own squad pinned is not the lesson
    s = advance(s, { kind: 'sim', event: { kind: 'pinned', tick: 6, entity: 9 }, sideOf: () => 1 }, 200);
    expect(s.index).toBe(3);
    expect(s.done).toBe(true);
  });

  it('reports a nudge once the step has been open long enough', () => {
    let s = initTutorial(STEPS, 0);
    s = advance(s, { kind: 'tick' }, 11_000);
    expect(s.nudging).toBe(false);
    s = advance(s, { kind: 'tick' }, 12_001);
    expect(s.nudging).toBe(true);
  });

  it('clears the nudge when the step changes', () => {
    let s = initTutorial(STEPS, 0);
    s = advance(s, { kind: 'tick' }, 20_000);
    expect(s.nudging).toBe(true);
    s = advance(s, { kind: 'intent', intent: { kind: 'select', ids: [1], via: 'click' } }, 20_100);
    expect(s.nudging).toBe(false);
  });

  it('never nudges a step that declares no nudge', () => {
    let s = { ...initTutorial(STEPS, 0), index: 1, openedAtMs: 0 };
    s = advance(s, { kind: 'tick' }, 600_000);
    expect(s.nudging).toBe(false);
  });

  it('ignores everything once done', () => {
    const s = { ...initTutorial(STEPS, 0), index: 3, done: true };
    const after = advance(s, { kind: 'intent', intent: { kind: 'select', ids: [1], via: 'click' } }, 999);
    expect(after).toBe(s);
  });

  it('advances at most one step per input', () => {
    // Two steps both awaiting `select` must not both clear on one click, or a
    // single action skips a lesson the player never saw.
    const twoSelects: StepJson[] = [
      { id: 'a', await: { kind: 'intent', intent: 'select' } },
      { id: 'b', await: { kind: 'intent', intent: 'select' } },
    ];
    let s = initTutorial(twoSelects, 0);
    s = advance(s, { kind: 'intent', intent: { kind: 'select', ids: [1], via: 'click' } }, 0);
    expect(s.index).toBe(1);
    expect(s.done).toBe(false);
  });

  it('satisfies all_of only when every child has been seen, in any order', () => {
    const steps: StepJson[] = [
      {
        id: 'both',
        await: {
          kind: 'all_of',
          of: [
            { kind: 'sim', event: 'contact' },
            { kind: 'intent', intent: 'overlay' },
          ],
        },
      },
    ];
    let s = initTutorial(steps, 0);
    s = advance(s, { kind: 'intent', intent: { kind: 'overlay', on: true } }, 10);
    expect(s.index).toBe(0);
    s = advance(s, { kind: 'sim', event: { kind: 'contact', tick: 1, side: 0, target: 4, level: 'identified', confidence: 0, observer: -1 }, sideOf: () => 1 }, 20);
    expect(s.index).toBe(1);
  });

  it('satisfies all_of in the reverse order too', () => {
    // Order-independence is the entire justification for accumulating in
    // `advance` rather than checking both children against one input.
    const steps: StepJson[] = [
      {
        id: 'both',
        await: {
          kind: 'all_of',
          of: [
            { kind: 'sim', event: 'contact' },
            { kind: 'intent', intent: 'overlay' },
          ],
        },
      },
    ];
    let s = initTutorial(steps, 0);
    s = advance(s, { kind: 'sim', event: { kind: 'contact', tick: 1, side: 0, target: 4, level: 'identified', confidence: 0, observer: -1 }, sideOf: () => 1 }, 10);
    expect(s.index).toBe(0);
    s = advance(s, { kind: 'intent', intent: { kind: 'overlay', on: true } }, 20);
    expect(s.index).toBe(1);
  });

  it('is done immediately for an empty step list', () => {
    const s = initTutorial([], 0);
    expect(s.done).toBe(true);
  });

  it('satisfies elapsed_s from when the step opened, not from mission start', () => {
    const steps: StepJson[] = [
      { id: 'a', await: { kind: 'intent', intent: 'select' } },
      { id: 'beat', await: { kind: 'elapsed_s', seconds: 5 } },
    ];
    let s = initTutorial(steps, 0);
    s = advance(s, { kind: 'intent', intent: { kind: 'select', ids: [1], via: 'click' } }, 30_000);
    s = advance(s, { kind: 'tick' }, 34_000);
    expect(s.index).toBe(1);
    s = advance(s, { kind: 'tick' }, 35_001);
    expect(s.index).toBe(2);
  });
});

describe('matches', () => {
  // Direct, table-driven coverage of predicate features that `advance`'s
  // scenario tests above never exercise: narrowing fields on non-order/select
  // intents, `by_unit`, `loaded`, `mission`, and `any_of`. Each has a positive
  // and a negative case so a silent mismatch in the field checked cannot pass.
  const cases: Array<{ name: string; pred: PredicateJson; input: TutorialInput; expected: boolean }> = [
    {
      name: 'via matches a select with the same via',
      pred: { kind: 'intent', intent: 'select', via: 'box' },
      input: { kind: 'intent', intent: { kind: 'select', ids: [1], via: 'box' } },
      expected: true,
    },
    {
      name: 'via rejects a select with a different via',
      pred: { kind: 'intent', intent: 'select', via: 'box' },
      input: { kind: 'intent', intent: { kind: 'select', ids: [1], via: 'click' } },
      expected: false,
    },
    {
      name: 'action matches a group with the same action',
      pred: { kind: 'intent', intent: 'group', action: 'assign' },
      input: { kind: 'intent', intent: { kind: 'group', slot: 1, action: 'assign' } },
      expected: true,
    },
    {
      name: 'action rejects a group with a different action',
      pred: { kind: 'intent', intent: 'group', action: 'assign' },
      input: { kind: 'intent', intent: { kind: 'group', slot: 1, action: 'recall' } },
      expected: false,
    },
    {
      name: 'by_unit matches when the killer resolves to the named type',
      pred: { kind: 'sim', event: 'destroyed', by_unit: 'sniper' },
      input: {
        kind: 'sim',
        event: { kind: 'destroyed', tick: 1, entity: 5, by: 9 },
        sideOf: () => 0,
        typeIdOf: (id) => (id === 9 ? 'sniper' : 'rifleman'),
      },
      expected: true,
    },
    {
      name: 'by_unit rejects when the killer resolves to a different type',
      pred: { kind: 'sim', event: 'destroyed', by_unit: 'sniper' },
      input: {
        kind: 'sim',
        event: { kind: 'destroyed', tick: 1, entity: 5, by: 9 },
        sideOf: () => 0,
        typeIdOf: () => 'rifleman',
      },
      expected: false,
    },
    {
      name: 'loaded matches a transport event with loaded true',
      pred: { kind: 'sim', event: 'transport', loaded: true },
      input: {
        kind: 'sim',
        event: { kind: 'transport', tick: 1, entity: 2, carrier: 3, loaded: true },
        sideOf: () => 0,
      },
      expected: true,
    },
    {
      name: 'loaded rejects a transport event with loaded false',
      pred: { kind: 'sim', event: 'transport', loaded: true },
      input: {
        kind: 'sim',
        event: { kind: 'transport', tick: 1, entity: 2, carrier: 3, loaded: false },
        sideOf: () => 0,
      },
      expected: false,
    },
    {
      name: 'mission matches a mission event of the named kind',
      pred: { kind: 'mission', event: 'trigger' },
      input: { kind: 'mission', event: { kind: 'trigger', tick: 1, id: 'x' } },
      expected: true,
    },
    {
      name: 'mission rejects a mission event of a different kind',
      pred: { kind: 'mission', event: 'trigger' },
      input: { kind: 'mission', event: { kind: 'objective', tick: 1, id: 'x', status: 'active' } },
      expected: false,
    },
    {
      name: 'any_of matches when one child matches',
      pred: {
        kind: 'any_of',
        of: [
          { kind: 'intent', intent: 'select' },
          { kind: 'intent', intent: 'halt' },
        ],
      },
      input: { kind: 'intent', intent: { kind: 'halt', ids: [1] } },
      expected: true,
    },
    {
      name: 'any_of rejects when no child matches',
      pred: {
        kind: 'any_of',
        of: [
          { kind: 'intent', intent: 'select' },
          { kind: 'intent', intent: 'halt' },
        ],
      },
      input: { kind: 'intent', intent: { kind: 'order', verb: 'move', ids: [1], x: 0, y: 0, append: false } },
      expected: false,
    },
  ];

  for (const { name, pred, input, expected } of cases) {
    it(name, () => {
      expect(matches(pred, input, 0, 0)).toBe(expected);
    });
  }
});

describe('append narrowing', () => {
  const QUEUE_STEPS: StepJson[] = [
    {
      id: 'move_as_one',
      await: { kind: 'intent', intent: 'order', append: true },
    },
  ];

  it('matches only a shift-queued order', () => {
    let s = initTutorial(QUEUE_STEPS, 0);
    s = advance(s, { kind: 'intent', intent: { kind: 'order', verb: 'attackMove', ids: [1], x: 0, y: 0, append: false } }, 10);
    expect(s.index).toBe(0); // a plain order must not clear the lesson
    s = advance(s, { kind: 'intent', intent: { kind: 'order', verb: 'attackMove', ids: [1], x: 0, y: 0, append: true } }, 20);
    expect(s.index).toBe(1);
    expect(s.done).toBe(true);
  });

  it('rejects a non-order intent even when append is asked for', () => {
    let s = initTutorial(QUEUE_STEPS, 0);
    s = advance(s, { kind: 'intent', intent: { kind: 'select', ids: [1, 2], via: 'box' } }, 10);
    expect(s.index).toBe(0);
  });
});

const hover = (entity: number, structure = -1): TutorialInput =>
  ({ kind: 'hover', entity, structure, sideOf: (e) => (e >= 100 ? 1 : 0) });

describe('the hover predicate', () => {
  it('matches a hover over an enemy and not over one of your own', () => {
    const p = { kind: 'hover', target: 'enemy' } as PredicateJson;
    expect(matches(p, hover(101), 0, 0)).toBe(true);
    expect(matches(p, hover(1), 0, 0)).toBe(false);
    expect(matches(p, hover(-1), 0, 0)).toBe(false);
  });
  it('matches a hover over a building when asked for one', () => {
    const p = { kind: 'hover', target: 'structure' } as PredicateJson;
    expect(matches(p, hover(-1, 4), 0, 0)).toBe(true);
    expect(matches(p, hover(-1, -1), 0, 0)).toBe(false);
  });
  it('`any` takes either, and the default is `any`', () => {
    expect(matches({ kind: 'hover', target: 'any' } as PredicateJson, hover(1), 0, 0)).toBe(true);
    expect(matches({ kind: 'hover' } as PredicateJson, hover(-1, 4), 0, 0)).toBe(true);
    expect(matches({ kind: 'hover' } as PredicateJson, hover(-1, -1), 0, 0)).toBe(false);
  });
  it('no other input kind satisfies it', () => {
    expect(matches({ kind: 'hover' } as PredicateJson, { kind: 'tick' }, 0, 0)).toBe(false);
  });
  it('a hover input satisfies no other predicate kind', () => {
    expect(matches({ kind: 'intent', intent: 'select' } as PredicateJson, hover(101), 0, 0)).toBe(false);
    expect(matches({ kind: 'sim', event: 'fire' } as PredicateJson, hover(101), 0, 0)).toBe(false);
  });
});

// GH-345: the three predicates the nine-beat ladder needs.
describe('the camera predicate', () => {
  const p = { kind: 'camera', tiles: 6 } as PredicateJson;
  it('matches once the view has moved far enough, and not before', () => {
    expect(matches(p, { kind: 'camera', tilesFromStart: 5.9 }, 0, 0)).toBe(false);
    expect(matches(p, { kind: 'camera', tilesFromStart: 6 }, 0, 0)).toBe(true);
  });
  it('is satisfied by no other input kind', () => {
    expect(matches(p, { kind: 'tick' }, 0, 0)).toBe(false);
    expect(matches({ kind: 'intent', intent: 'select' } as PredicateJson, { kind: 'camera', tilesFromStart: 99 }, 0, 0)).toBe(false);
  });
});

describe('hover.projection', () => {
  const at = (entity: number, projection: FireState | null): TutorialInput =>
    ({ kind: 'hover', entity, structure: -1, sideOf: (e) => (e >= 100 ? 1 : 0), projection });
  it('matches only the named projection, and only over an enemy', () => {
    const p = { kind: 'hover', target: 'enemy', projection: 'cover' } as PredicateJson;
    expect(matches(p, at(101, 'cover'), 0, 0)).toBe(true);
    expect(matches(p, at(101, 'moving'), 0, 0)).toBe(false);
    expect(matches(p, at(101, null), 0, 0)).toBe(false);
    // Your own unit cannot be "in cover" for this lesson.
    expect(matches(p, at(1, 'cover'), 0, 0)).toBe(false);
  });
  it('an all_of of four projections clears only when all four have been hovered', () => {
    const steps: StepJson[] = [
      {
        id: 'read',
        await: {
          kind: 'all_of',
          of: (['unidentified', 'cover', 'moving', 'out_of_reach'] as const).map((projection) => ({
            kind: 'hover' as const,
            target: 'enemy' as const,
            projection,
          })),
        },
      },
      { id: 'next', await: { kind: 'elapsed_s', seconds: 1 } },
    ];
    let s = initTutorial(steps, 0);
    s = advance(s, at(101, 'unidentified'), 1);
    s = advance(s, at(102, 'cover'), 2);
    s = advance(s, at(103, 'moving'), 3);
    expect(s.index).toBe(0);
    s = advance(s, at(103, 'shot'), 4);
    expect(s.index).toBe(0);
    s = advance(s, at(104, 'out_of_reach'), 5);
    expect(s.index).toBe(1);
  });
});

describe('a `built` await (R-F4-1)', () => {
  const p = { kind: 'mission', event: 'built' } as PredicateJson;
  it('is satisfied by our own purchase and not by the enemy\'s', () => {
    expect(matches(p, { kind: 'mission', event: { kind: 'built', tick: 1, unit: 'inf_squad', side: 0 } }, 0, 0)).toBe(true);
    expect(matches(p, { kind: 'mission', event: { kind: 'built', tick: 1, unit: 'sarim_rifles', side: 1 } }, 0, 0)).toBe(false);
  });
});

describe('mission.id', () => {
  it('matches a trigger or objective by its authored id', () => {
    const p = { kind: 'mission', event: 'trigger', id: 'enter_ground' } as PredicateJson;
    expect(matches(p, { kind: 'mission', event: { kind: 'trigger', tick: 1, id: 'enter_ground' } }, 0, 0)).toBe(true);
    expect(matches(p, { kind: 'mission', event: { kind: 'trigger', tick: 1, id: 'other' } }, 0, 0)).toBe(false);
    const o = { kind: 'mission', event: 'objective', id: 'evac' } as PredicateJson;
    expect(
      matches(o, { kind: 'mission', event: { kind: 'objective', tick: 1, id: 'evac', status: 'complete' } }, 0, 0)
    ).toBe(true);
  });
  it('without an id, any event of the kind still matches', () => {
    const p = { kind: 'mission', event: 'trigger' } as PredicateJson;
    expect(matches(p, { kind: 'mission', event: { kind: 'trigger', tick: 1, id: 'x' } }, 0, 0)).toBe(true);
  });
});

describe('production (GH-184)', () => {
  const line = (over: Partial<TutorialLineView> = {}): TutorialLineView => ({
    alive: true,
    current: null,
    queued: 0,
    contested: false,
    rally: null,
    ...over,
  });
  const state = (bought: number, rally = false): TutorialInput => ({ kind: 'production', bought, rally, edge: null });

  it('counts every purchase: the deployed, the one building and the ones waiting, on every living line', () => {
    const { inputs } = productionInputs([], [line({ current: 'inf_squad', queued: 1 }), line({ current: 'jeep_shoded' })], 2);
    expect(inputs).toEqual([state(5)]);
    expect(matches({ kind: 'production', bought: 5 }, inputs[0], 0, 0)).toBe(true);
    expect(matches({ kind: 'production', bought: 6 }, inputs[0], 0, 0)).toBe(false);
  });

  it('two clicks fifteen seconds apart are two purchases, though the line never held both', () => {
    // The review's stall: the first squad walked out before the second click.
    const first = productionInputs([], [line({ current: 'inf_squad' })], 0).inputs[0];
    const second = productionInputs([], [line({ current: 'inf_squad' })], 1).inputs[0];
    expect(matches({ kind: 'production', bought: 2 }, first, 0, 0)).toBe(false);
    expect(matches({ kind: 'production', bought: 2 }, second, 0, 0)).toBe(true);
  });

  it('ignores a lost line, its queue and its rally', () => {
    const { inputs } = productionInputs([], [line({ alive: false, current: 'inf_squad', queued: 3, rally: [0, 0] })]);
    expect(inputs).toEqual([state(0)]);
  });

  it('reads a rally on any living line', () => {
    const { inputs } = productionInputs([], [line(), line({ rally: [1, 2] })]);
    expect(matches({ kind: 'production', rally: true }, inputs[0], 0, 0)).toBe(true);
    expect(matches({ kind: 'production', rally: true }, state(2), 0, 0)).toBe(false);
  });

  it('reports the contested edges, once each, and nothing while it holds', () => {
    let prev: boolean[] = [];
    const edges: (string | null)[] = [];
    for (const contested of [false, true, true, false, false]) {
      const read = productionInputs(prev, [line({ current: 'inf_squad', contested })]);
      prev = read.contested;
      for (const i of read.inputs) if (i.kind === 'production' && i.edge !== null) edges.push(i.edge);
    }
    expect(edges).toEqual(['paused', 'resumed']);
  });

  it('a predicate that names nothing matches nothing', () => {
    expect(matches({ kind: 'production' }, state(5, true), 0, 0)).toBe(false);
  });

  it('an all_of of paused and resumed cannot be marked out of order', () => {
    const steps: StepJson[] = [
      {
        id: 'gate',
        await: { kind: 'all_of', of: [{ kind: 'production', edge: 'paused' }, { kind: 'production', edge: 'resumed' }] },
      },
    ];
    let s = initTutorial(steps, 0);
    // Building, uncontested, for a while: no edge, nothing marked.
    let prev: boolean[] = [];
    const feed = (contested: boolean, t: number): void => {
      const read = productionInputs(prev, [line({ current: 'inf_squad', contested })]);
      prev = read.contested;
      for (const i of read.inputs) s = advance(s, i, t);
    };
    feed(false, 1);
    feed(false, 2);
    expect(s.seen).toEqual([false, false]);
    feed(true, 3);
    expect(s.done).toBe(false);
    feed(false, 4);
    expect(s.done).toBe(true);
  });
});

describe('the field predicate (GH-1408)', () => {
  const none: PredicateJson = { kind: 'field', enemies: 'none', spawned: 5 };
  const census = (alive: number, spawned: number): TutorialInput => ({ kind: 'field', alive, spawned });

  it('matches only an empty field that was fielded in full', () => {
    expect(matches(none, census(0, 5), 0, 0)).toBe(true);
    expect(matches(none, census(0, 9), 0, 0)).toBe(true);
    expect(matches(none, census(1, 5), 0, 0)).toBe(false);
    expect(matches(none, census(0, 4), 0, 0)).toBe(false);
  });

  it('defaults to one enemy fielded, and matches nothing that names nothing', () => {
    expect(matches({ kind: 'field', enemies: 'none' }, census(0, 1), 0, 0)).toBe(true);
    expect(matches({ kind: 'field', enemies: 'none' }, census(0, 0), 0, 0)).toBe(false);
    expect(matches({ kind: 'field' }, census(0, 9), 0, 0)).toBe(false);
  });

  it('hears only a field input', () => {
    expect(matches(none, { kind: 'tick' }, 0, 1e9)).toBe(false);
  });

  it('fieldCensus counts side 1 only, and a dead man still counts as fielded', () => {
    // Entities: 0 ours alive, 1 enemy alive, 2 enemy dead, 3 civilian (side 2) alive, 4 enemy alive.
    const side = [0, 1, 1, 2, 1];
    const alive = [1, 1, 0, 1, 1];
    expect(fieldCensus(side, alive, 5)).toEqual({ kind: 'field', alive: 2, spawned: 3 });
    // `count` bounds the scan: the column may be longer than the entities in use.
    expect(fieldCensus(side, alive, 2)).toEqual({ kind: 'field', alive: 1, spawned: 1 });
    expect(fieldCensus([], [], 0)).toEqual({ kind: 'field', alive: 0, spawned: 0 });
  });

  it('fieldCensus does not count a man who is down as alive: he is out of the fight, though he still counts as fielded (GH-2683)', () => {
    // Entities: 0 ours, 1 enemy fighting, 2 enemy down (wounded, `sim.isDown`), 3 enemy dead.
    const side = [0, 1, 1, 1];
    const alive = [1, 1, 1, 0];
    const down = (i: number): boolean => i === 2;
    expect(fieldCensus(side, alive, 4, down)).toEqual({ kind: 'field', alive: 1, spawned: 3 });
    // Only a down man left: the field is empty of anyone who can be fired on.
    expect(fieldCensus([1, 1], [1, 0], 2, (i) => i === 0)).toEqual({ kind: 'field', alive: 0, spawned: 2 });
    // A down man of the player's own side is no business of the census.
    expect(fieldCensus([0, 1], [1, 1], 2, (i) => i === 0)).toEqual({ kind: 'field', alive: 1, spawned: 1 });
  });

  it('fieldCensus counts each zone by who stands or lies in it, the far edge outside (GH-1408)', () => {
    // yard is x 4..7, y 10..11. Entities: 0 ours in it, 1 enemy on its first tile, 2 enemy dead on its last, 3 enemy down in it,
    // 4 enemy one tile past the right edge, 5 enemy one tile past the bottom edge.
    const x = [5, 4, 7, 5, 8, 5];
    const y = [10, 10, 11, 11, 10, 12];
    const census = fieldCensus([0, 1, 1, 1, 1, 1], [1, 1, 0, 1, 1, 1], 6, (i) => i === 3, {
      zones: { yard: [4, 10, 4, 2], empty: [20, 20, 3, 3] },
      tileX: (i) => x[i],
      tileY: (i) => y[i],
    });
    expect(census).toEqual({
      kind: 'field',
      alive: 3,
      spawned: 5,
      zones: { yard: { alive: 1, spawned: 3 }, empty: { alive: 0, spawned: 0 } },
    });
  });

  it('a predicate that names a zone reads that zone alone, and a zone nobody counted never matches (GH-1408)', () => {
    const yard: PredicateJson = { kind: 'field', enemies: 'none', zone: 'yard', spawned: 2 };
    const at = (alive: number, spawned: number, zoneAlive: number, zoneSpawned: number): TutorialInput => ({
      kind: 'field',
      alive,
      spawned,
      zones: { yard: { alive: zoneAlive, spawned: zoneSpawned } },
    });
    expect(matches(yard, at(3, 7, 0, 2), 0, 0)).toBe(true);
    expect(matches(yard, at(3, 7, 1, 2), 0, 0)).toBe(false);
    expect(matches(yard, at(3, 7, 0, 1), 0, 0)).toBe(false);
    // An empty map says nothing about a zone the census did not count.
    expect(matches(yard, census(0, 9), 0, 0)).toBe(false);
    // And the other way: a predicate with no zone still reads the whole field.
    expect(matches(none, at(3, 7, 0, 2), 0, 0)).toBe(false);
  });
});

describe('an all_of child the field census marked is re-read on every census, not latched (GH-2683)', () => {
  const steps: StepJson[] = [
    {
      id: 'beat',
      await: {
        kind: 'all_of',
        of: [
          { kind: 'intent', intent: 'halt' },
          { kind: 'any_of', of: [{ kind: 'mission', event: 'roe' }, { kind: 'field', enemies: 'none', spawned: 2 }] },
        ],
      },
    },
    { id: 'next', await: { kind: 'elapsed_s', seconds: 999 } },
  ];
  const census = (alive: number, spawned: number): TutorialInput => ({ kind: 'field', alive, spawned });
  const halt: TutorialInput = { kind: 'intent', intent: { kind: 'halt', ids: [1] } };

  it('a later spawn that puts an enemy back takes the field mark away, so the halt that follows does not release', () => {
    let s = initTutorial(steps, 0);
    s = advance(s, census(0, 2), 100);
    s = advance(s, census(1, 3), 200); // a later spawn: one enemy alive again
    s = advance(s, halt, 300);
    expect(s.index).toBe(0);
    // Field empty again: released on that census, the halt having latched.
    s = advance(s, census(0, 3), 400);
    expect(s.index).toBe(1);
  });

  it('a field mark still holds across the inputs between two censuses, so the halt after an empty census releases', () => {
    let s = initTutorial(steps, 0);
    s = advance(s, census(0, 2), 100);
    s = advance(s, { kind: 'tick' }, 150);
    s = advance(s, halt, 200);
    expect(s.index).toBe(1);
  });

  it('a mark the roe event set is latched as before: a census with an enemy alive does not take it away', () => {
    let s = initTutorial(steps, 0);
    s = advance(s, { kind: 'mission', event: { kind: 'roe', tick: 1, penalty: 4, reason: 'x', score: 96 } }, 100);
    s = advance(s, census(3, 5), 200);
    s = advance(s, halt, 300);
    expect(s.index).toBe(1);
  });
});

// GH-2077 (Onboarding D5a): the "take command" beat. A cold tester's play found that the beat cleared on a click that took command of
// nothing, or of the recon drone: it awaited ANY `select` intent, and a click on empty ground is a `select` of no one. Run here on the
// SHIPPED step data and the real tutorial world (the ids and types the boot builds), so the exact input the battlefield feeds is the one tested.
describe('the shipped "take command" beat (GH-2077)', () => {
  const tutorial = tutorials.beit_sahwan_0 as unknown as { steps: StepJson[] };
  const world = buildMissionWorld({ missionId: 'beit_sahwan_0_tutorial', seed: 1, inputs: plainInputs() });
  const typeOf = (id: number): string => world.sim.unitTypes[world.sim.state.typeIdx[id]].id;
  const ids = (type: string): number[] => world.side0.filter((i) => typeOf(i) === type);
  const [squad] = ids('inf_squad');
  const [drone] = ids('recon_drone');
  const at = (index: number) => ({ ...initTutorial(tutorial.steps, 0), index });
  const click = (selected: number[]): TutorialInput => ({ kind: 'intent', intent: { kind: 'select', ids: selected, via: 'click' }, typeIdOf: typeOf });

  it('stands on the real world: one rifle squad and the recon drone, both ours', () => {
    expect(tutorial.steps[1].id).toBe('take_command');
    expect(squad).toBeDefined();
    expect(drone).toBeDefined();
    expect(squad).not.toBe(drone);
  });

  it('is cleared by selecting the rifle squad, alone or with the drone (a box)', () => {
    expect(advance(at(1), click([squad]), 1000).index).toBe(2);
    expect(advance(at(1), click([squad, drone]), 1000).index).toBe(2);
  });

  it('is NOT cleared by a click on empty ground (no one selected)', () => {
    expect(advance(at(1), click([]), 1000).index).toBe(1);
  });

  it('is NOT cleared by selecting the recon drone alone', () => {
    expect(advance(at(1), click([drone]), 1000).index).toBe(1);
  });

  it('is not cleared when the caller cannot say what was selected (no type lookup): a gate that cannot tell does not open', () => {
    const blind: TutorialInput = { kind: 'intent', intent: { kind: 'select', ids: [squad], via: 'click' } };
    expect(advance(at(1), blind, 1000).index).toBe(1);
  });

  it('a wrong click does not spend the beat: the squad is still awaited, and the next right click clears it', () => {
    let s = advance(at(1), click([]), 1000);
    s = advance(s, click([drone]), 2000);
    expect(s.index).toBe(1);
    expect(advance(s, click([squad]), 3000).index).toBe(2);
  });
});
