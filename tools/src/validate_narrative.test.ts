// The data gate's narrative-layer guards (2026-09-03 spec): `remove`
// triggers, the story voice's 240-character ceiling, and commander.json's
// rank ordering.
//
// These live in their own module for the same reason tools/validate_map_grid.mjs's
// elevationFailures does: validate_data.mjs runs its whole sweep at import time
// and exits the process -- a test cannot import it. See map_grid.test.ts for
// the same idiom against the map gate's own elevation check.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildEnglishChallenges,
  buildEnglishCommander,
  buildEnglishRegionText,
  buildEnglishStructures,
  buildEnglishUnits,
  challengeOverlayFailures,
  commanderOverlayFailures,
  commanderRankFailures,
  englishCommanderFailures,
  englishChallengeFailures,
  englishRegionTextFailures,
  englishStructureFailures,
  englishUnitFailures,
  englishMissionText,
  narrativeIdFailures,
  narrativeTextFailures,
  objectiveRepeatFailures,
  overlayFailures,
  regionTextOverlayFailures,
  sourceHash,
  structureOverlayFailures,
  unitOverlayFailures,
  removeTriggerFailures,
  triggerLabelFailures,
  whenGoneFailures,
} from '../validate_narrative.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('remove trigger guards', () => {
  const mission = (overrides: Record<string, unknown>) => ({
    starting_force: [{ unit: 'inf', count: 1, group: 'alpha' }],
    civilians: { groups: [{ unit: 'civ', count: 4, at: [1, 1], group: 'family' }] },
    triggers: [],
    ...overrides,
  });

  it('passes a remove naming a real, non-whole-force group', () => {
    const m = mission({
      triggers: [{ id: 'take_family', on: { kind: 'timer_s', value: 1 }, do: { kind: 'remove', group: 'family' } }],
    });
    expect(removeTriggerFailures(m, 'm.json')).toEqual([]);
  });

  it('refuses an unknown group, by trigger name', () => {
    const m = mission({
      triggers: [{ id: 'take_ghost', on: { kind: 'timer_s', value: 1 }, do: { kind: 'remove', group: 'nobody' } }],
    });
    const out = removeTriggerFailures(m, 'm.json');
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('take_ghost');
    expect(out[0]).toContain('"nobody"');
    expect(out[0]).toContain('no placement declares');
  });

  it('refuses a remove whose group covers every starting_force entry', () => {
    const m = mission({
      triggers: [{ id: 'wipe', on: { kind: 'timer_s', value: 1 }, do: { kind: 'remove', group: 'alpha' } }],
    });
    const out = removeTriggerFailures(m, 'm.json');
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('wipe');
    expect(out[0]).toContain('mission wipe');
  });

  it('allows a remove covering only SOME starting_force entries', () => {
    const m = mission({
      starting_force: [
        { unit: 'inf', count: 1, group: 'alpha' },
        { unit: 'inf', count: 1, group: 'bravo' },
      ],
      triggers: [{ id: 'take_alpha', on: { kind: 'timer_s', value: 1 }, do: { kind: 'remove', group: 'alpha' } }],
    });
    expect(removeTriggerFailures(m, 'm.json')).toEqual([]);
  });

  it('is silent when "group" itself is missing -- the schema if/then already requires it', () => {
    const m = mission({
      triggers: [{ id: 'broken', on: { kind: 'timer_s', value: 1 }, do: { kind: 'remove' } }],
    });
    expect(removeTriggerFailures(m, 'm.json')).toEqual([]);
  });

  it('ignores non-remove triggers entirely', () => {
    const m = mission({
      triggers: [{ id: 'pull_back', on: { kind: 'timer_s', value: 1 }, do: { kind: 'withdraw_to', group: 'nobody', to: 'rally' } }],
    });
    expect(removeTriggerFailures(m, 'm.json')).toEqual([]);
  });
});

describe('the 240-character story-voice limit', () => {
  // G12 (2026-09-06): a wave can speak, so its line is checked like a
  // trigger's -- text and speaker -- named by its clock, since a wave has no id.
  it('checks a wave say: over 240 characters fails, and so does an unknown speaker', () => {
    const tooLong = 'w'.repeat(241);
    const long = narrativeTextFailures(
      { enemy: { waves: [{ at_seconds: 90, units: [], say: { speaker: 'idit', text: tooLong } }] } },
      'm.json'
    );
    expect(long).toEqual([`m.json: wave @90s say.text is 241 characters, over the 240 limit`]);
    const who = narrativeTextFailures(
      { enemy: { waves: [{ at_seconds: 200, units: [], say: { speaker: 'narrator', text: 'fine' } }] } },
      'm.json'
    );
    expect(who).toHaveLength(1);
    expect(who[0]).toContain('wave @200s say.speaker is "narrator"');
    const ok = narrativeTextFailures(
      { enemy: { waves: [{ at_seconds: 90, units: [], say: { speaker: 'net', text: 'Movement north.' } }] } },
      'm.json'
    );
    expect(ok).toEqual([]);
  });

  const LONG = 'x'.repeat(241);
  const OK = 'x'.repeat(240);

  it('passes short dispatch/aftermath and a short victory+defeat debrief and short say text', () => {
    const m = {
      dispatch: OK,
      aftermath: OK,
      debrief: { victory: { speaker: 'shai', text: OK }, defeat: { speaker: 'idit', text: OK } },
      triggers: [{ id: 't1', on: { kind: 'timer_s', value: 1 }, do: { kind: 'spawn' }, say: { speaker: 'shai', text: OK } }],
      objectives: [{ id: 'o1', type: 'destroy_all', primary: true, say: { speaker: 'idit', text: OK }, say_on_fail: { speaker: 'net', text: OK } }],
    };
    expect(narrativeTextFailures(m, 'm.json')).toEqual([]);
  });

  it('rejects an over-length dispatch', () => {
    const out = narrativeTextFailures({ dispatch: LONG }, 'm.json');
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('dispatch');
    expect(out[0]).toContain('241 characters');
  });

  it('rejects an over-length aftermath', () => {
    const out = narrativeTextFailures({ aftermath: LONG }, 'm.json');
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('aftermath');
  });

  describe('debrief.victory / debrief.defeat (G11)', () => {
    it('passes a mission with only one variant declared', () => {
      const m = { debrief: { victory: { speaker: 'shai', text: OK } } };
      expect(narrativeTextFailures(m, 'm.json')).toEqual([]);
    });

    it('passes a mission with no debrief at all', () => {
      expect(narrativeTextFailures({}, 'm.json')).toEqual([]);
    });

    it('rejects an over-length victory and defeat text independently', () => {
      const m = { debrief: { victory: { speaker: 'shai', text: LONG }, defeat: { speaker: 'idit', text: LONG } } };
      const out = narrativeTextFailures(m, 'm.json');
      expect(out).toHaveLength(2);
      expect(out.some((f) => f.includes('debrief.victory.text'))).toBe(true);
      expect(out.some((f) => f.includes('debrief.defeat.text'))).toBe(true);
    });

    it('rejects an illegal speaker on either variant, independently', () => {
      const m = {
        debrief: {
          victory: { speaker: 'commander', text: OK },
          defeat: { speaker: 'idit', text: OK },
        },
      };
      const out = narrativeTextFailures(m, 'm.json');
      expect(out).toHaveLength(1);
      expect(out[0]).toContain('debrief.victory.speaker');
      expect(out[0]).toContain('"commander"');
      expect(out[0]).toContain('shai/idit/net/enemy');
    });
  });

  it('rejects an over-length trigger say.text, naming the trigger', () => {
    const m = {
      triggers: [{ id: 'radio_call', on: { kind: 'timer_s', value: 1 }, do: { kind: 'spawn' }, say: { speaker: 'shai', text: LONG } }],
    };
    const out = narrativeTextFailures(m, 'm.json');
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('radio_call');
    expect(out[0]).toContain('say.text');
  });

  it('rejects an over-length objective say and say_on_fail independently, naming the objective', () => {
    const m = {
      objectives: [
        { id: 'hold', type: 'hold_for', primary: true, say: { speaker: 'idit', text: LONG }, say_on_fail: { speaker: 'net', text: LONG } },
      ],
    };
    const out = narrativeTextFailures(m, 'm.json');
    expect(out).toHaveLength(2);
    expect(out.every((f) => f.includes('hold'))).toBe(true);
    expect(out.some((f) => f.includes('say_on_fail.text'))).toBe(true);
  });
});

describe('commander.json rank ordering', () => {
  const world = {
    regions: [
      { towns: [{ missions: ['m1', 'm2'] }] },
      { towns: [{ missions: ['m3'] }, { missions: ['m4', 'm5'] }] },
    ],
  };

  const goodCommander = {
    ranks: [
      { rank: 'Captain', stars: 2, until_mission: 'm2' },
      { rank: 'Major', stars: 3, until_mission: 'm4' },
      { rank: 'Colonel', stars: 5 },
    ],
  };

  it('passes ranks in ascending campaign order with a bare default last entry', () => {
    expect(commanderRankFailures(goodCommander, world, 'commander.json')).toEqual([]);
  });

  it('rejects an until_mission that names no real mission', () => {
    const bad = { ranks: [{ rank: 'Captain', stars: 2, until_mission: 'nope' }, { rank: 'Colonel', stars: 5 }] };
    const out = commanderRankFailures(bad, world, 'commander.json');
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('"nope"');
    expect(out[0]).toContain('not a mission listed');
  });

  it('rejects ranks out of campaign order', () => {
    const bad = {
      ranks: [
        { rank: 'Major', stars: 3, until_mission: 'm4' },
        { rank: 'Captain', stars: 2, until_mission: 'm2' },
        { rank: 'Colonel', stars: 5 },
      ],
    };
    const out = commanderRankFailures(bad, world, 'commander.json');
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('Captain');
    expect(out[0]).toContain('not later in campaign order');
  });

  it('rejects a last entry that still declares until_mission', () => {
    const bad = { ranks: [{ rank: 'Colonel', stars: 5, until_mission: 'm5' }] };
    const out = commanderRankFailures(bad, world, 'commander.json');
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('last entry');
    expect(out[0]).toContain('must have none');
  });

  it('rejects a non-last entry that omits until_mission', () => {
    const bad = {
      ranks: [
        { rank: 'Captain', stars: 2 },
        { rank: 'Colonel', stars: 5 },
      ],
    };
    const out = commanderRankFailures(bad, world, 'commander.json');
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('Captain');
    expect(out[0]).toContain('only the final');
  });
});

describe('objectiveRepeatFailures (GH-2075)', () => {
  const m = (text: string) => ({ objectives: [{ id: 'six_out', text }] });
  // Falsify (run, watched red, reverted): `validate:data` on the PR head before the copy fix refused the three
  // doubled timers; and dropping `seen.add(phrase)` turns the first case green.
  it('refuses a phrase said twice: the timer doubled in three shipped objectives', () => {
    expect(objectiveRepeatFailures(m('Walk six residents out to the refuge inside five minutes inside five minutes'), 'a.json')).toEqual([
      'a.json: objective "six_out" says "inside five minutes" twice: "Walk six residents out to the refuge inside five minutes inside five minutes"',
    ]);
  });
  it('folds case and punctuation', () => {
    expect(objectiveRepeatFailures(m('Hold the gate. hold THE GATE'), 'a.json')).toHaveLength(1);
  });
  it('passes a word repeated alone, a two-word repeat, and the fixed line', () => {
    expect(objectiveRepeatFailures(m('Take out the guard on the west block'), 'a.json')).toEqual([]);
    expect(objectiveRepeatFailures(m('Hold the gate, then hold the roof'), 'a.json')).toEqual([]);
    expect(objectiveRepeatFailures(m('Walk six residents out to the refuge inside five minutes'), 'a.json')).toEqual([]);
  });
  it('reads every shipped objective clean', () => {
    const dir = join(ROOT, 'data/missions');
    const failures = readdirSync(dir).filter((f) => f.endsWith('.json'))
      .flatMap((f) => objectiveRepeatFailures(JSON.parse(readFileSync(join(dir, f), 'utf8')), f));
    expect(failures).toEqual([]);
  });
});

describe('narrativeIdFailures (GH-2455)', () => {
  const on = { kind: 'timer_s', value: 5 };
  it('refuses a labelled trigger with no id, which the English catalogue drops', () => {
    const mission = {
      objectives: [{ id: 'hold', text: 'Hold the gate' }],
      triggers: [
        { id: 'a', on, do: { kind: 'commit', group: 'g' }, label: 'Enemy commits' },
        { on, do: { kind: 'spawn', units: [] }, label: 'A second wave moves' },
      ],
    };
    expect(narrativeIdFailures(mission, 'm.json')).toEqual([
      'm.json: trigger "trigger_1" (spawn) has a label and no id; the locale catalogue drops text with no id',
    ]);
    // the defect it guards: the line is not in the catalogue at all
    expect(englishMissionText(mission).triggers).toEqual({ a: 'Enemy commits' });
  });
  it('refuses a trigger with a say line and no id, whatever its kind', () => {
    const mission = {
      objectives: [{ id: 'hold' }],
      triggers: [{ on, do: { kind: 'remove', group: 'g' }, say: { speaker: 'net', text: 'They are pulling back' } }],
    };
    expect(narrativeIdFailures(mission, 'm.json')).toEqual([
      'm.json: trigger "trigger_0" (remove) has a say line and no id; the locale catalogue drops text with no id',
    ]);
  });
  it('refuses a labelled remove trigger with no id: the feed shows its label too', () => {
    const mission = {
      objectives: [{ id: 'hold' }],
      triggers: [{ on, do: { kind: 'remove', group: 'g' }, label: 'Families walked off' }],
    };
    expect(narrativeIdFailures(mission, 'm.json')).toEqual([
      'm.json: trigger "trigger_0" (remove) has a label and no id; the locale catalogue drops text with no id',
    ]);
  });
  it('passes a trigger with no id that carries no text, silent removes', () => {
    const mission = {
      objectives: [{ id: 'hold' }],
      triggers: [
        { on, do: { kind: 'remove', group: 'g' } },
        { on, do: { kind: 'remove', group: 'h' } },
      ],
    };
    expect(narrativeIdFailures(mission, 'm.json')).toEqual([]);
  });
  it('refuses two objectives with one id, which the catalogue merges into the last', () => {
    const mission = {
      objectives: [
        { id: 'hold', text: 'Hold the gate' },
        { id: 'clear', text: 'Clear the market' },
        { id: 'hold', text: 'Hold the second line' },
        { id: 'hold', text: 'Hold the third line' },
      ],
      triggers: [],
    };
    expect(narrativeIdFailures(mission, 'm.json')).toEqual([
      'm.json: objective id "hold" is used twice; the locale catalogue keys objectives by id and keeps only the last',
    ]);
    expect(englishMissionText(mission).objectives).toEqual({ hold: 'Hold the third line', clear: 'Clear the market' });
  });
  it('refuses two triggers with one id', () => {
    const mission = {
      objectives: [{ id: 'hold' }],
      triggers: [
        { id: 'wave', on, do: { kind: 'spawn', units: [] }, label: 'The first wave moves' },
        { id: 'wave', on, do: { kind: 'spawn', units: [] }, label: 'A second wave moves' },
      ],
    };
    expect(narrativeIdFailures(mission, 'm.json')).toEqual([
      "m.json: trigger id \"wave\" is used twice; the locale catalogue keys triggers by id and keeps only the last, and the feed shows the first one's label whichever fires",
    ]);
  });
  it('keeps objective and trigger ids in separate tables, and reports every repeated id', () => {
    const mission = {
      objectives: [{ id: 'gate' }, { id: 'roof' }, { id: 'roof' }, { id: 'gate' }],
      triggers: [{ id: 'gate', on, do: { kind: 'commit', group: 'g' }, label: 'Enemy commits' }],
    };
    expect(narrativeIdFailures(mission, 'm.json')).toEqual([
      'm.json: objective id "roof" is used twice; the locale catalogue keys objectives by id and keeps only the last',
      'm.json: objective id "gate" is used twice; the locale catalogue keys objectives by id and keeps only the last',
    ]);
  });
  it('throws rather than silently returning [] when the arguments are swapped', () => {
    // @ts-expect-error -- exercising the swapped-argument call the gate must reject
    expect(() => narrativeIdFailures('m.json', { triggers: [] })).toThrow(/expected a mission object/);
  });
  it('reads every shipped mission clean', () => {
    const dir = join(ROOT, 'data/missions');
    const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
    expect(files.length).toBeGreaterThan(40);
    expect(files.flatMap((f) => narrativeIdFailures(JSON.parse(readFileSync(join(dir, f), 'utf8')), f))).toEqual([]);
  });
});

describe('whenGoneFailures (GH-3340)', () => {
  const trigger = (kind: string, over: object = {}) => ({ id: 'a', label: 'x', on: { kind: 'timer_s', value: 5 }, do: { kind, group: 'g' }, ...over });
  const line = { speaker: 'idit', text: 'x' };
  it('passes the four orders, with their own line or another', () => {
    const triggers = ['commit', 'withdraw_to', 'dismount', 'abduct'].map((k) => trigger(k, { say: line, when_gone: { say: true } }));
    triggers.push(trigger('commit', { when_gone: { say: line } }), trigger('commit', { when_gone: { label: true } }), trigger('spawn'));
    expect(whenGoneFailures({ triggers }, 'm.json')).toEqual([]);
  });
  it('refuses an empty line, spoken by either route, and an order that names no group', () => {
    const triggers = [
      trigger('commit', { when_gone: { say: { speaker: 'idit', text: '  ' } } }),
      trigger('commit', { say: { speaker: 'idit', text: '' }, when_gone: { say: true } }),
      { ...trigger('commit', { when_gone: { label: true } }), do: { kind: 'commit' } },
    ];
    expect(whenGoneFailures({ triggers }, 'm.json')).toEqual([
      'm.json: trigger "a" has when_gone.say with an empty text',
      'm.json: trigger "a" has when_gone.say with an empty text',
      'm.json: trigger "a" (commit) has when_gone and names no group, so it is never read',
    ]);
  });
  it('refuses it on a trigger that orders nobody, and say: true with no line', () => {
    const triggers = [trigger('spawn', { when_gone: { label: true } }), trigger('remove', { when_gone: { label: true } }), trigger('commit', { when_gone: { say: true } })];
    expect(whenGoneFailures({ triggers }, 'm.json')).toEqual([
      'm.json: trigger "a" (spawn) has when_gone, which only an order to a group reads',
      'm.json: trigger "a" (remove) has when_gone, which only an order to a group reads',
      'm.json: trigger "a" has when_gone.say true and no say of its own',
    ]);
  });
});

describe('triggerLabelFailures', () => {
  it('names every non-remove trigger without a label', () => {
    const mission = {
      triggers: [
        { id: 'a', on: { kind: 'timer_s', value: 5 }, do: { kind: 'commit', group: 'g' } },
        { id: 'b', on: { kind: 'timer_s', value: 5 }, do: { kind: 'remove', group: 'g' } },
        { id: 'c', on: { kind: 'timer_s', value: 5 }, do: { kind: 'spawn', units: [] }, label: 'Enemy reinforcements arrive' },
      ],
    };
    expect(triggerLabelFailures(mission, 'm.json')).toEqual(['m.json: trigger "a" (commit) has no label']);
  });
  it('rejects a label over 48 characters or with a trailing full stop', () => {
    const mission = {
      triggers: [
        { id: 'a', on: { kind: 'timer_s', value: 5 }, do: { kind: 'commit', group: 'g' }, label: 'x'.repeat(49) },
        { id: 'b', on: { kind: 'timer_s', value: 5 }, do: { kind: 'commit', group: 'g' }, label: 'Enemy commits.' },
      ],
    };
    expect(triggerLabelFailures(mission, 'm.json')).toEqual([
      'm.json: trigger "a" label is 49 characters (max 48)',
      'm.json: trigger "b" label ends in a full stop',
    ]);
  });

  // T1-a (shell-upgrade Phase 0 final review): this function used to take
  // (file, mission), reversing removeTriggerFailures/narrativeTextFailures's
  // (mission, label) order -- and the one call site (validate_data.mjs) is
  // plain JS, untypechecked, so a swap there degraded to `mission.triggers`
  // read off a STRING (`undefined`), `?? []`, and a gate that silently
  // returned []  rather than naming the mismatch. The signature is now
  // (mission, file), matching its siblings, and it throws instead of
  // degrading when the first argument is not a mission-shaped object.
  it('throws rather than silently returning [] when the arguments are swapped', () => {
    const mission = {
      triggers: [{ id: 'a', on: { kind: 'timer_s', value: 5 }, do: { kind: 'commit', group: 'g' } }],
    };
    // @ts-expect-error -- exercising the swapped-argument call the gate must reject
    expect(() => triggerLabelFailures('m.json', mission)).toThrow(/expected a mission object/);
  });
});

describe('overlayFailures', () => {
  const missions = () =>
    new Map([
      [
        'm1',
        {
          id: 'm1',
          objectives: [{ id: 'o1' }, { id: 'o2' }],
          triggers: [{ id: 't1' }, { id: 't2' }],
        },
      ],
    ]);

  it('passes an overlay that names only real mission/objective/trigger ids', () => {
    const overlay = {
      m1: { name: 'X', objectives: { o1: 'Y' }, triggers: { t1: 'Z' } },
    };
    expect(overlayFailures('en.json', overlay, missions())).toEqual([]);
  });

  it('rejects an overlay naming a bogus objective id', () => {
    const overlay = { m1: { objectives: { ghost: 'Y' } } };
    const out = overlayFailures('fr/missions.json', overlay, missions());
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('"ghost"');
    expect(out[0]).toContain('not an objective');
  });

  it('rejects an overlay naming a bogus trigger id', () => {
    const overlay = { m1: { triggers: { ghost: 'Y' } } };
    const out = overlayFailures('fr/missions.json', overlay, missions());
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('"ghost"');
    expect(out[0]).toContain('not a trigger');
  });

  it('rejects an overlay naming a mission that does not exist', () => {
    const out = overlayFailures('fr/missions.json', { ghost_mission: { name: 'X' } }, missions());
    expect(out).toHaveLength(1);
    expect(out[0]).toContain('"ghost_mission"');
    expect(out[0]).toContain('not a mission in data/missions');
  });

  it('rejects a trigger label override over the 48-character cap', () => {
    const overlay = { m1: { triggers: { t1: 'x'.repeat(49) } } };
    const out = overlayFailures('fr/missions.json', overlay, missions());
    expect(out).toEqual(['fr/missions.json: mission "m1" trigger "t1" overlay label is 49 characters (max 48)']);
  });

  it('is silent on an empty overlay', () => {
    expect(overlayFailures('fr/missions.json', {}, missions())).toEqual([]);
  });
});

// The oracle for every hash below is node's own SHA-256, written out here; no expected value is read back from `sourceHash`.
const h8 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 8);

describe('sourceHash (GH-1406 part 5)', () => {
  it('is the first 8 hex of the SHA-256 of the exact text (literal: sha256("abc") starts ba7816bf)', () => {
    expect(sourceHash('abc')).toBe('ba7816bf');
    expect(sourceHash('')).toBe('e3b0c442');
  });
  it('moves on a one-character edit, a trailing space and a case change', () => {
    const base = sourceHash('Hold the ford.');
    for (const edit of ['Hold the ford', 'Hold the ford. ', 'hold the ford.', 'Hold the fords.']) expect(sourceHash(edit), edit).not.toBe(base);
  });
});

describe('unitOverlayFailures (GH-1406)', () => {
  const units = new Map<string, object>([
    ['inf_squad', { id: 'inf_squad', name: 'Rifle Squad', blurb: 'Holds ground.' }],
    ['mbt_lavi', { id: 'mbt_lavi', name: 'Lavi' }],
  ]);
  const fine = { inf_squad: { name: 'Escouade', blurb: 'Tient.', src: { name: h8('Rifle Squad'), blurb: h8('Holds ground.') } } };

  it('passes a well-formed overlay, an empty one, and a null one', () => {
    expect(unitOverlayFailures('fr/units.json', { ...fine, mbt_lavi: { name: 'Lavi', src: { name: h8('Lavi') } } }, units)).toEqual([]);
    expect(unitOverlayFailures('fr/units.json', {}, units)).toEqual([]);
    expect(unitOverlayFailures('fr/units.json', null, units)).toEqual([]);
  });

  it('refuses a unit id that is not in data/units (a typo would otherwise do nothing forever)', () => {
    const out = unitOverlayFailures('fr/units.json', { inf_sqaud: { name: 'x' } }, units);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/inf_sqaud.*not a unit/);
  });

  it('refuses any key but name, blurb and src: an overlay is text, never stats', () => {
    const out = unitOverlayFailures('fr/units.json', { inf_squad: { ...fine.inf_squad, cost: 5 } }, units);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/"cost".*only name, blurb and src/);
  });

  it('refuses an empty, blank or non-string value', () => {
    expect(unitOverlayFailures('f', { inf_squad: { name: '' } }, units).join('\n')).toContain('name must be a non-empty string');
    expect(unitOverlayFailures('f', { inf_squad: { blurb: '   ' } }, units).join('\n')).toContain('blurb must be a non-empty string');
    expect(unitOverlayFailures('f', { inf_squad: { name: 7 } }, units).join('\n')).toContain('name must be a non-empty string');
  });

  it('reports every failure, not the first', () => {
    expect(unitOverlayFailures('f', { nope: { name: 'x' }, inf_squad: { name: '', wat: 1 } }, units)).toHaveLength(3);
  });

  it('refuses a blurb for a unit that has none (applyUnitLocale would drop it)', () => {
    expect(unitOverlayFailures('f', { mbt_lavi: { blurb: 'x', src: { blurb: 'abcdef12' } } }, units).join('\n')).toContain('translates blurb, which the unit does not have');
  });

  describe('the stale-translation guard', () => {
    it('refuses a translated name or blurb with no src hash, naming the hash to copy', () => {
      const out = unitOverlayFailures('f', { inf_squad: { name: 'Escouade', blurb: 'Tient.' } }, units).join('\n');
      expect(out).toContain(`translates name but carries no src hash for it: copy src.name (${h8('Rifle Squad')})`);
      expect(out).toContain(`translates blurb but carries no src hash for it: copy src.blurb (${h8('Holds ground.')})`);
    });
    it('goes red when the English is edited after the translation (a fixture unit whose blurb changed)', () => {
      const edited = new Map(units);
      edited.set('inf_squad', { id: 'inf_squad', name: 'Rifle Squad', blurb: 'Holds ground and garrisons.' });
      expect(unitOverlayFailures('f', fine, units)).toEqual([]);
      const out = unitOverlayFailures('f', fine, edited);
      expect(out).toHaveLength(1);
      expect(out[0]).toContain(`blurb is stale: it was translated from English ${h8('Holds ground.')}, and the English is now ${h8('Holds ground and garrisons.')}`);
    });
    it('refuses a src that names a field the entry does not translate, an unknown field, a malformed hash and a non-object', () => {
      const one = (src: unknown) => unitOverlayFailures('f', { inf_squad: { name: 'E', src } }, units).join('\n');
      expect(one({ name: h8('Rifle Squad'), blurb: h8('Holds ground.') })).toContain('src names blurb, which this entry does not translate');
      expect(one({ name: h8('Rifle Squad'), cost: 'abcdef12' })).toContain('src carries "cost"');
      expect(one({ name: 'ABCDEF12' })).toContain('src.name is not 8 lowercase hex characters');
      expect(one('x')).toContain('src is not an object');
    });
  });
});

describe('the English unit catalogue (GH-1406 part 5)', () => {
  const units = [
    { id: 'b_unit', name: 'Bee', blurb: 'Buzzes.' },
    { id: 'a_unit', name: 'Ay' },
  ];
  const good = () => JSON.parse(JSON.stringify(buildEnglishUnits(units))) as Record<string, Record<string, unknown>>;
  it('is sorted by id, carries each text with its hash, and has no blurb key for a unit with none', () => {
    expect(good()).toEqual({
      a_unit: { name: 'Ay', src: { name: h8('Ay') } },
      b_unit: { name: 'Bee', blurb: 'Buzzes.', src: { name: h8('Bee'), blurb: h8('Buzzes.') } },
    });
    expect(Object.keys(good())).toEqual(['a_unit', 'b_unit']);
  });
  it('passes itself, and fails on an edit to a text, to a hash, a missing and a stale entry', () => {
    expect(englishUnitFailures('en/units.json', good(), units)).toEqual([]);
    const text = good();
    text.b_unit.blurb = 'Buzzes loudly.';
    expect(englishUnitFailures('en/units.json', text, units).join('\n')).toContain('unit "b_unit" blurb differs from the unit file');
    const hash = good();
    (hash.b_unit.src as Record<string, string>).name = '00000000';
    expect(englishUnitFailures('en/units.json', hash, units).join('\n')).toContain('unit "b_unit" src.name is not the hash of the unit file');
    const gone = good();
    delete gone.a_unit;
    expect(englishUnitFailures('en/units.json', gone, units).join('\n')).toContain('no entry for unit "a_unit"');
    expect(englishUnitFailures('en/units.json', { ...good(), ghost: { name: 'x', src: {} } }, units).join('\n')).toContain('"ghost", which is not a unit in data/units (stale)');
    expect(englishUnitFailures('en/units.json', null, units)).toHaveLength(1);
  });
});

describe('structureOverlayFailures (GH-1406)', () => {
  const structures = new Map<string, object>([
    ['sandbag_wall', { id: 'sandbag_wall', name: 'Sandbag Wall' }],
    ['clinic', { id: 'clinic', name: 'Clinic' }],
  ]);
  const fine = { sandbag_wall: { name: 'Mur de sacs', src: { name: h8('Sandbag Wall') } } };

  it('passes a well-formed overlay, an empty one, and a null one', () => {
    expect(structureOverlayFailures('fr/structures.json', { ...fine, clinic: { name: 'Dispensaire', src: { name: h8('Clinic') } } }, structures)).toEqual([]);
    expect(structureOverlayFailures('fr/structures.json', {}, structures)).toEqual([]);
    expect(structureOverlayFailures('fr/structures.json', null, structures)).toEqual([]);
  });
  it('fails a type id that is not in the catalogue (a typo would otherwise ship doing nothing)', () => {
    expect(structureOverlayFailures('f', { sandbag_wal: { name: 'x' } }, structures).join('\n')).toContain('names structure "sandbag_wal", which is not a type in data/structures.json');
  });
  it('fails a key the overlay does not read, and a blurb (a structure has none)', () => {
    expect(structureOverlayFailures('f', { sandbag_wall: { ...fine.sandbag_wall, hp_per_tile: 5 } }, structures).join('\n')).toContain('carries "hp_per_tile"; a structure overlay may carry only name and src');
    expect(structureOverlayFailures('f', { sandbag_wall: { ...fine.sandbag_wall, blurb: 'x' } }, structures).join('\n')).toContain('carries "blurb"');
  });
  it('fails an empty, padded, over-long or non-string name', () => {
    const one = (name: unknown) => structureOverlayFailures('f', { sandbag_wall: { name, src: { name: h8('Sandbag Wall') } } }, structures).join('\n');
    expect(one('')).toContain('name must be a non-empty string');
    expect(one('   ')).toContain('name must be a non-empty string');
    expect(one(7)).toContain('name must be a non-empty string');
    expect(one(' Mur')).toContain('leading or trailing space');
    expect(one('x'.repeat(49))).toContain('49 characters; a structure name is capped at 48');
    expect(one('x'.repeat(48))).toBe('');
  });
  it('fails an entry that is not an object, and an overlay that is not an object', () => {
    expect(structureOverlayFailures('f', { sandbag_wall: 'Mur' }, structures).join('\n')).toContain('overlay is not an object');
    expect(structureOverlayFailures('f', ['Mur'], structures).join('\n')).toContain('is not a JSON object');
  });
  describe('the stale-translation guard', () => {
    it('a translated name with no src hash, or the wrong one, is a failure for a shipped language', () => {
      expect(structureOverlayFailures('f', { sandbag_wall: { name: 'Mur' } }, structures).join('\n')).toContain(`carries no src hash for it: copy src.name (${h8('Sandbag Wall')})`);
      const out = structureOverlayFailures('f', { sandbag_wall: { name: 'Mur', src: { name: h8('Sandbag Wal') } } }, structures).join('\n');
      expect(out).toContain('is stale');
      expect(out).toContain(h8('Sandbag Wall'));
    });
    it('the same fault is LAG, not a failure, for a staged language', () => {
      const lag: string[] = [];
      expect(structureOverlayFailures('f', { sandbag_wall: { name: 'Mur' } }, structures, { staged: true, lag })).toEqual([]);
      expect(lag).toHaveLength(1);
      const stale: string[] = [];
      expect(structureOverlayFailures('f', { sandbag_wall: { name: 'Mur', src: { name: '00000000' } } }, structures, { staged: true, lag: stale })).toEqual([]);
      expect(stale.join('\n')).toContain('is stale');
    });
    it('a malformed src is a failure even for a staged language', () => {
      const one = (src: unknown) => structureOverlayFailures('f', { sandbag_wall: { name: 'Mur', src } }, structures, { staged: true, lag: [] }).join('\n');
      expect(one({ name: 'XYZ' })).toContain('not 8 lowercase hex characters');
      expect(one({ name: h8('Sandbag Wall').toUpperCase() })).toContain('not 8 lowercase hex characters');
      expect(one({ blurb: 'abcdef12', name: h8('Sandbag Wall') })).toContain('src carries "blurb"');
      expect(one('x')).toContain('src is not an object');
    });
    it('a src for a name the entry does not translate is a failure', () => {
      expect(structureOverlayFailures('f', { sandbag_wall: { src: { name: 'abcdef12' } } }, structures).join('\n')).toContain('src names name, which this entry does not translate');
    });
  });
});

describe('the English structure catalogue (GH-1406)', () => {
  const structures = [
    { id: 'b_type', name: 'Bee Hive' },
    { id: 'a_type', name: 'Ay Hut' },
    { id: 'nameless' },
  ];
  const good = () => JSON.parse(JSON.stringify(buildEnglishStructures(structures))) as Record<string, Record<string, unknown>>;
  it('is sorted by id, carries each name with its hash, and skips a type with no name', () => {
    expect(good()).toEqual({
      a_type: { name: 'Ay Hut', src: { name: h8('Ay Hut') } },
      b_type: { name: 'Bee Hive', src: { name: h8('Bee Hive') } },
    });
    expect(Object.keys(good())).toEqual(['a_type', 'b_type']);
  });
  it('passes itself, and fails on an edit to a name, to a hash, an extra key, a missing and a stale entry', () => {
    expect(englishStructureFailures('en/structures.json', good(), structures)).toEqual([]);
    const text = good();
    text.b_type.name = 'Bee House';
    expect(englishStructureFailures('en/structures.json', text, structures).join('\n')).toContain('structure "b_type" name differs from data/structures.json');
    const hash = good();
    (hash.b_type.src as Record<string, string>).name = '00000000';
    expect(englishStructureFailures('en/structures.json', hash, structures).join('\n')).toContain('structure "b_type" src.name is not the hash of the structure file');
    const extra = good();
    extra.b_type.blurb = 'x';
    expect(englishStructureFailures('en/structures.json', extra, structures).join('\n')).toContain('structure "b_type" carries "blurb"');
    const gone = good();
    delete gone.a_type;
    expect(englishStructureFailures('en/structures.json', gone, structures).join('\n')).toContain('no entry for structure "a_type"');
    expect(englishStructureFailures('en/structures.json', { ...good(), ghost: { name: 'x', src: {} } }, structures).join('\n')).toContain('"ghost", which is not a structure type in data/structures.json (stale)');
    expect(englishStructureFailures('en/structures.json', null, structures)).toHaveLength(1);
  });
});

describe('challengeOverlayFailures (GH-1406)', () => {
  const library = { amendments: [{ id: 'light_order', label: 'Light order', blurb: 'One squad fewer.' }, { id: 'no_medic', label: 'Medics stay back', blurb: 'No medics.' }] };
  const missions = [
    { mission: 'm1', own: [{ id: 'own_one', label: 'Own one', blurb: 'Its own.' }], challenge: { id: 'c_one', label: 'Challenge one', blurb: 'Win it.' } },
    { mission: 'm2', challenge: { id: 'c_two', label: 'Challenge two', blurb: 'Win it too.' } },
  ];
  const fine = {
    amendments: { light_order: { label: 'Ordre léger', blurb: 'Un fusil de moins.' }, own_one: { label: 'Le sien' } },
    challenges: { c_one: { label: 'Défi un' } },
    src: {
      'amendments.light_order.label': h8('Light order'),
      'amendments.light_order.blurb': h8('One squad fewer.'),
      'amendments.own_one.label': h8('Own one'),
      'challenges.c_one.label': h8('Challenge one'),
    },
  };
  const check = (o: unknown, opts?: object) => challengeOverlayFailures('fr/challenges.json', o, library, missions, opts).join('\n');

  it('passes a well-formed overlay, a partial one, an empty one and a null one', () => {
    expect(check(fine)).toBe('');
    expect(check({ challenges: {} })).toBe('');
    expect(check({})).toBe('');
    expect(check(null)).toBe('');
  });
  it('fails an id that is in no table: a library or own amendment is looked up by its own id, a challenge by its own', () => {
    expect(check({ amendments: { light_ordr: { label: 'x' } } })).toContain('names amendments "light_ordr", which is not in data/challenges');
    expect(check({ challenges: { c_zero: { label: 'x' } } })).toContain('names challenges "c_zero", which is not in data/challenges');
    expect(check({ challenges: { light_order: { label: 'x' } } })).toContain('names challenges "light_order"'); // an amendment id in the challenge table
    expect(check({ amendments: { c_one: { label: 'x' } } })).toContain('names amendments "c_one"'); // a challenge id in the amendment table
  });
  it('fails a key the overlay does not read, and a field other than label and blurb', () => {
    expect(check({ ...fine, ops: [] })).toContain('overlay carries "ops"; a challenge overlay may carry only amendments, challenges and src');
    expect(check({ amendments: { light_order: { ops: [] } } })).toContain('carries "ops"; a challenge overlay may carry only label and blurb');
  });
  it('fails an empty, padded, over-long or non-string text, and holds the schema caps exactly (label 32, blurb 160)', () => {
    const one = (field: string, v: unknown) => check({ amendments: { light_order: { [field]: v } } });
    expect(one('label', '')).toContain('must be a non-empty string');
    expect(one('label', 7)).toContain('must be a non-empty string');
    expect(one('label', ' x')).toContain('leading or trailing space');
    expect(one('label', 'x'.repeat(33))).toContain('is 33 characters; a label is capped at 32');
    expect(one('label', 'x'.repeat(32))).not.toContain('capped');
    expect(one('blurb', 'x'.repeat(161))).toContain('is 161 characters; a blurb is capped at 160');
    expect(one('blurb', 'x'.repeat(160))).not.toContain('capped');
  });
  it('fails a table or an entry that is not an object, and an overlay that is not an object', () => {
    expect(check({ amendments: [] })).toContain('amendments is not an object');
    expect(check({ amendments: { light_order: 'x' } })).toContain('amendments.light_order is not an object');
    expect(check([])).toContain('is not a JSON object');
  });
  it('fails a translation of a field the source does not have', () => {
    const noBlurb = { amendments: [{ id: 'a', label: 'A' }] };
    expect(challengeOverlayFailures('f', { amendments: { a: { blurb: 'x' } } }, noBlurb, [])[0]).toContain('translates a blurb the source does not have');
  });
  describe('the stale-translation guard', () => {
    it('a translated text with no src hash, or the wrong one, is a failure for a shipped language', () => {
      expect(check({ amendments: { light_order: { label: 'Ordre' } } })).toContain(`carries no src hash for it: copy src.amendments.light_order.label (${h8('Light order')})`);
      const stale = check({ amendments: { light_order: { label: 'Ordre' } }, src: { 'amendments.light_order.label': h8('Light orde') } });
      expect(stale).toContain('is stale');
      expect(stale).toContain(h8('Light order'));
    });
    it('the same faults are LAG for a staged language, collected and not failed', () => {
      const lag: string[] = [];
      expect(check({ amendments: { light_order: { label: 'Ordre' } } }, { staged: true, lag })).toBe('');
      expect(lag).toHaveLength(1);
      const stale: string[] = [];
      expect(check({ challenges: { c_one: { label: 'Défi' } }, src: { 'challenges.c_one.label': '00000000' } }, { staged: true, lag: stale })).toBe('');
      expect(stale.join('\n')).toContain('is stale');
    });
    it('a malformed src, and a src for a text the file does not translate, are failures even for a staged language', () => {
      const staged = (src: unknown) => check({ amendments: { light_order: { label: 'Ordre' } }, src }, { staged: true, lag: [] });
      expect(staged({ 'amendments.light_order.label': 'XYZ' })).toContain('not 8 lowercase hex characters');
      expect(staged({ 'amendments.light_order.label': h8('Light order'), 'amendments.light_order.blurb': 'abcdef12' })).toContain('src names amendments.light_order.blurb, which this file does not translate');
      expect(staged('x')).toContain('src is not an object');
    });
  });
});

describe('the English challenge catalogue (GH-1406)', () => {
  const library = { amendments: [{ id: 'b_am', label: 'Bee', blurb: 'Buzz.' }, { id: 'a_am', label: 'Ay', blurb: 'Eh.' }] };
  const missions = [{ mission: 'm', own: [{ id: 'own', label: 'Own', blurb: 'Mine.' }], challenge: { id: 'ch', label: 'Chal', blurb: 'Win.' } }];
  const good = () => JSON.parse(JSON.stringify(buildEnglishChallenges(library, missions))) as Record<string, Record<string, Record<string, unknown> | string>>;
  it('lists the library in file order then each mission\'s own, then the challenges, each text with its hash', () => {
    const c = good();
    expect(Object.keys(c.amendments)).toEqual(['b_am', 'a_am', 'own']);
    expect(Object.keys(c.challenges)).toEqual(['ch']);
    expect(c.src['amendments.own.label']).toBe(h8('Own'));
    expect(c.src['challenges.ch.blurb']).toBe(h8('Win.'));
    expect(Object.keys(c.src)).toHaveLength(8);
  });
  it('passes itself, and fails on an edit to a text, a hash, an extra key, a missing and a stale entry, and a duplicate id', () => {
    expect(englishChallengeFailures('en/challenges.json', good(), library, missions)).toEqual([]);
    const text = good();
    (text.amendments.own as Record<string, string>).label = 'Own!';
    expect(englishChallengeFailures('en/challenges.json', text, library, missions).join('\n')).toContain('amendments "own" label differs from the data file');
    const hash = good();
    (hash.src as Record<string, string>)['challenges.ch.label'] = '00000000';
    expect(englishChallengeFailures('en/challenges.json', hash, library, missions).join('\n')).toContain('src.challenges.ch.label is not the hash of its English text');
    const extra = good();
    (extra.challenges.ch as Record<string, unknown>).win = {};
    expect(englishChallengeFailures('en/challenges.json', extra, library, missions).join('\n')).toContain('challenges "ch" carries "win"');
    const gone = good();
    delete gone.amendments.a_am;
    expect(englishChallengeFailures('en/challenges.json', gone, library, missions).join('\n')).toContain('no entry for amendments "a_am"');
    expect(englishChallengeFailures('en/challenges.json', { ...good(), challenges: { ...good().challenges, ghost: { label: 'x', blurb: 'y' } } }, library, missions).join('\n')).toContain('has challenges "ghost"');
    expect(englishChallengeFailures('en/challenges.json', good(), { amendments: [...library.amendments, { id: 'own', label: 'Dup', blurb: 'Dup.' }] }, missions).join('\n')).toContain('amendment "own" is declared twice');
    expect(englishChallengeFailures('en/challenges.json', null, library, missions)).toHaveLength(1);
  });
});

describe('commanderOverlayFailures (GH-1406)', () => {
  const commander = {
    ranks: [
      { rank: 'Captain', stars: 2, until_mission: 'm1' },
      { rank: 'Major', stars: 3, promotion_line: { speaker: 'idit', text: 'Third star.' } },
    ],
    villains: { marj: { name: 'Nadir', lines: { at_large: 'At large.', captured: 'Taken.', killed: 'Killed.' } }, sur: { name: 'Karim' } },
  };
  const fine = {
    ranks: { '2': { rank: 'Capitaine' }, '3': { promotion_line: 'Troisième étoile.' } },
    villains: { marj: { killed: 'Tué.' } },
    src: { 'ranks.2.rank': h8('Captain'), 'ranks.3.promotion_line': h8('Third star.'), 'villains.marj.killed': h8('Killed.') },
  };
  const check = (o: unknown, opts?: object) => commanderOverlayFailures('fr/commander.json', o, commander, opts).join('\n');

  it('passes a well-formed overlay, an empty one and a null one', () => {
    expect(check(fine)).toBe('');
    expect(check({})).toBe('');
    expect(check(null)).toBe('');
  });
  it('fails a rank that is not in the file (by its stars), and a villain that is not a region with lines', () => {
    expect(check({ ranks: { '9': { rank: 'x' } } })).toContain('names rank "9", which is not in data/campaign/commander.json');
    expect(check({ villains: { naharin: { killed: 'x' } } })).toContain('names villain "naharin"');
    expect(check({ villains: { sur: { killed: 'x' } } })).toContain('names villain "sur"'); // a villain with no lines has nothing to translate
  });
  it('fails a key the overlay does not read, and a field of the wrong table', () => {
    expect(check({ ...fine, people: {} })).toContain('carries "people"; a commander overlay may carry only ranks, villains and src');
    expect(check({ ranks: { '2': { name: 'x' } } })).toContain('carries "name"; a rank overlay may carry only rank, promotion_line');
    expect(check({ villains: { marj: { rank: 'x' } } })).toContain('carries "rank"; a villain overlay may carry only at_large, captured, killed');
  });
  it('fails a promotion line for a rank that has none', () => {
    expect(check({ ranks: { '2': { promotion_line: 'x' } } })).toContain('ranks.2.promotion_line translates a text the source does not have');
  });
  it('fails an empty, padded, over-long or non-string text, and holds the caps exactly (a rank 32, a line 240)', () => {
    const rank = (v: unknown) => check({ ranks: { '2': { rank: v } } });
    expect(rank('')).toContain('must be a non-empty string');
    expect(rank(7)).toContain('must be a non-empty string');
    expect(rank(' x')).toContain('leading or trailing space');
    expect(rank('x'.repeat(33))).toContain('is 33 characters; a rank is capped at 32');
    expect(rank('x'.repeat(32))).not.toContain('capped');
    const line = (v: string) => check({ villains: { marj: { killed: v } } });
    expect(line('x'.repeat(241))).toContain('is 241 characters; a line is capped at 240');
    expect(line('x'.repeat(240))).not.toContain('capped');
  });
  it('fails a table or an entry that is not an object, and an overlay that is not an object', () => {
    expect(check({ ranks: [] })).toContain('ranks is not an object');
    expect(check({ ranks: { '2': 'x' } })).toContain('ranks.2 is not an object');
    expect(check([])).toContain('is not a JSON object');
  });
  describe('the stale-translation guard', () => {
    it('a translated text with no src hash, or the wrong one, is a failure for a shipped language, per path', () => {
      expect(check({ ranks: { '2': { rank: 'Capitaine' } } })).toContain(`carries no src hash for it: copy src.ranks.2.rank (${h8('Captain')})`);
      const stale = check({ villains: { marj: { killed: 'Tué.' } }, src: { 'villains.marj.killed': h8('Killed') } });
      expect(stale).toContain('villains.marj.killed is stale');
      expect(stale).toContain(h8('Killed.'));
    });
    it('the same faults are LAG for a staged language, collected and not failed', () => {
      const lag: string[] = [];
      expect(check({ ranks: { '2': { rank: 'Capitaine' } } }, { staged: true, lag })).toBe('');
      expect(lag).toHaveLength(1);
      const stale: string[] = [];
      expect(check({ ranks: { '2': { rank: 'Capitaine' } }, src: { 'ranks.2.rank': '00000000' } }, { staged: true, lag: stale })).toBe('');
      expect(stale.join('\n')).toContain('is stale');
    });
    it('a malformed src, and a src for a text the file does not translate, are failures even for a staged language', () => {
      const staged = (src: unknown) => check({ ranks: { '2': { rank: 'Capitaine' } }, src }, { staged: true, lag: [] });
      expect(staged({ 'ranks.2.rank': 'XYZ' })).toContain('not 8 lowercase hex characters');
      expect(staged({ 'ranks.2.rank': h8('Captain'), 'ranks.3.rank': 'abcdef12' })).toContain('src names ranks.3.rank, which this file does not translate');
      expect(staged('x')).toContain('src is not an object');
    });
  });
});

describe('the English commander catalogue (GH-1406)', () => {
  const commander = {
    ranks: [{ rank: 'Captain', stars: 2 }, { rank: 'Major', stars: 3, promotion_line: { speaker: 'idit', text: 'Third star.' } }],
    villains: { marj: { lines: { at_large: 'At large.', captured: 'Taken.', killed: 'Killed.' } }, sur: { name: 'No lines' } },
  };
  const good = () => JSON.parse(JSON.stringify(buildEnglishCommander(commander))) as Record<string, Record<string, Record<string, unknown> | string>>;
  it('lists ranks by stars and villains with lines, each text with its hash, and skips a villain with no lines', () => {
    const c = good();
    expect(c.ranks).toEqual({ '2': { rank: 'Captain' }, '3': { rank: 'Major', promotion_line: 'Third star.' } });
    expect(Object.keys(c.villains)).toEqual(['marj']);
    expect(Object.keys(c.src)).toEqual(['ranks.2.rank', 'ranks.3.rank', 'ranks.3.promotion_line', 'villains.marj.at_large', 'villains.marj.captured', 'villains.marj.killed']);
    expect(c.src['ranks.3.promotion_line']).toBe(h8('Third star.'));
  });
  it('passes itself, and fails on an edit to a text, a hash, an extra key, a missing and a stale entry, and a duplicate star count', () => {
    expect(englishCommanderFailures('en/commander.json', good(), commander)).toEqual([]);
    const text = good();
    (text.ranks['3'] as Record<string, string>).rank = 'Maj.';
    expect(englishCommanderFailures('en/commander.json', text, commander).join('\n')).toContain('ranks "3" rank differs from commander.json');
    const hash = good();
    (hash.src as Record<string, string>)['villains.marj.killed'] = '00000000';
    expect(englishCommanderFailures('en/commander.json', hash, commander).join('\n')).toContain('src.villains.marj.killed is not the hash of its English text');
    const extra = good();
    (extra.ranks['2'] as Record<string, string>).stars = '2';
    expect(englishCommanderFailures('en/commander.json', extra, commander).join('\n')).toContain('ranks "2" carries "stars"');
    const gone = good();
    delete gone.villains.marj;
    expect(englishCommanderFailures('en/commander.json', gone, commander).join('\n')).toContain('no entry for villains "marj"');
    expect(englishCommanderFailures('en/commander.json', { ...good(), ranks: { ...good().ranks, '9': { rank: 'x' } } }, commander).join('\n')).toContain('has ranks "9"');
    expect(englishCommanderFailures('en/commander.json', good(), { ...commander, ranks: [...commander.ranks, { rank: 'Dup', stars: 3 }] }).join('\n')).toContain('a rank with 3 stars is declared twice');
    expect(englishCommanderFailures('en/commander.json', null, commander)).toHaveLength(1);
  });
});

describe('regionTextOverlayFailures (GH-1406)', () => {
  const world = { regions: [{ id: 'marj', faction: 'Ashwar Front', doctrine: 'tunnels, IEDs' }, { id: 'sur', faction: 'Sarim Brigades', doctrine: 'rockets' }] };
  const fine = { marj: { faction: 'Front Ashwar', doctrine: 'tunnels, EEI', src: { faction: h8('Ashwar Front'), doctrine: h8('tunnels, IEDs') } } };
  const check = (o: unknown, opts?: object) => regionTextOverlayFailures('fr/regions.json', o, world, opts).join('\n');

  it('passes a well-formed overlay, a partial one, an empty one and a null one', () => {
    expect(check(fine)).toBe('');
    expect(check({ marj: { faction: 'Front Ashwar', src: { faction: h8('Ashwar Front') } } })).toBe('');
    expect(check({})).toBe('');
    expect(check(null)).toBe('');
  });
  it('fails a region id that is not in world.json (a typo would otherwise ship doing nothing)', () => {
    expect(check({ marj_: { faction: 'x' } })).toContain('names region "marj_", which is not in data/campaign/world.json');
  });
  it('fails a key the overlay does not read: a name belongs to places.json, a blurb is not shown', () => {
    expect(check({ marj: { ...fine.marj, name: 'x' } })).toContain('carries "name"; a region overlay may carry only faction, doctrine and src');
    expect(check({ marj: { ...fine.marj, blurb: 'x' } })).toContain('carries "blurb"');
  });
  it('fails an empty, padded, over-long or non-string text, and holds the caps exactly (faction 32, doctrine 80)', () => {
    const one = (f: string, v: unknown) => check({ marj: { [f]: v } });
    expect(one('faction', '')).toContain('must be a non-empty string');
    expect(one('doctrine', 7)).toContain('must be a non-empty string');
    expect(one('faction', ' x')).toContain('leading or trailing space');
    expect(one('faction', 'x'.repeat(33))).toContain('is 33 characters; a region faction is capped at 32');
    expect(one('faction', 'x'.repeat(32))).not.toContain('capped');
    expect(one('doctrine', 'x'.repeat(81))).toContain('is 81 characters; a region doctrine is capped at 80');
    expect(one('doctrine', 'x'.repeat(80))).not.toContain('capped');
  });
  it('fails an entry and an overlay that are not objects', () => {
    expect(check({ marj: 'x' })).toContain('overlay is not an object');
    expect(check([])).toContain('is not a JSON object');
  });
  describe('the stale-translation guard', () => {
    it('a translated text with no src hash, or the wrong one, is a failure for a shipped language, per field', () => {
      expect(check({ marj: { faction: 'Front' } })).toContain(`carries no src hash for it: copy src.faction (${h8('Ashwar Front')})`);
      const stale = check({ marj: { doctrine: 'EEI', src: { doctrine: h8('tunnels, IED') } } });
      expect(stale).toContain('overlay doctrine is stale');
      expect(stale).toContain(h8('tunnels, IEDs'));
    });
    it('the same faults are LAG for a staged language, collected and not failed', () => {
      const lag: string[] = [];
      expect(check({ marj: { faction: 'Front' } }, { staged: true, lag })).toBe('');
      expect(lag).toHaveLength(1);
      const stale: string[] = [];
      expect(check({ marj: { faction: 'Front', src: { faction: '00000000' } } }, { staged: true, lag: stale })).toBe('');
      expect(stale.join('\n')).toContain('is stale');
    });
    it('a malformed src, and a src for a text the entry does not translate, are failures even for a staged language', () => {
      const staged = (src: unknown) => check({ marj: { faction: 'Front', src } }, { staged: true, lag: [] });
      expect(staged({ faction: 'XYZ' })).toContain('not 8 lowercase hex characters');
      expect(staged({ faction: h8('Ashwar Front'), doctrine: 'abcdef12' })).toContain('src names doctrine, which this entry does not translate');
      expect(staged({ faction: h8('Ashwar Front'), name: 'abcdef12' })).toContain('src carries "name"');
      expect(staged('x')).toContain('src is not an object');
    });
  });
});

describe('the English region-text catalogue (GH-1406)', () => {
  const world = { regions: [{ id: 'b', faction: 'Bee', doctrine: 'buzz' }, { id: 'a', faction: 'Ay', doctrine: 'eh' }, { id: 'half', faction: 'Only a faction' }] };
  const good = () => JSON.parse(JSON.stringify(buildEnglishRegionText(world))) as Record<string, Record<string, unknown>>;
  it('lists regions in file order with both texts and their hashes, and skips a region with only one', () => {
    expect(good()).toEqual({
      b: { faction: 'Bee', doctrine: 'buzz', src: { faction: h8('Bee'), doctrine: h8('buzz') } },
      a: { faction: 'Ay', doctrine: 'eh', src: { faction: h8('Ay'), doctrine: h8('eh') } },
    });
  });
  it('passes itself, and fails on an edit to a text, a hash, an extra key, a missing and a stale entry', () => {
    expect(englishRegionTextFailures('en/regions.json', good(), world)).toEqual([]);
    const text = good();
    text.b.doctrine = 'buzzing';
    expect(englishRegionTextFailures('en/regions.json', text, world).join('\n')).toContain('region "b" doctrine differs from world.json');
    const hash = good();
    (hash.b.src as Record<string, string>).faction = '00000000';
    expect(englishRegionTextFailures('en/regions.json', hash, world).join('\n')).toContain('region "b" src.faction is not the hash of world.json');
    const extra = good();
    extra.b.name = 'x';
    expect(englishRegionTextFailures('en/regions.json', extra, world).join('\n')).toContain('region "b" carries "name"');
    const gone = good();
    delete gone.a;
    expect(englishRegionTextFailures('en/regions.json', gone, world).join('\n')).toContain('no entry for region "a"');
    expect(englishRegionTextFailures('en/regions.json', { ...good(), ghost: { faction: 'x' } }, world).join('\n')).toContain('region "ghost", which is not in data/campaign/world.json (stale)');
    expect(englishRegionTextFailures('en/regions.json', null, world)).toHaveLength(1);
  });
});

// GH-1406 part 3: the overlay validator on the rest of the mission text. Each case is one constructed fault and the sentence that names it.
describe('overlayFailures: dispatch, aftermath, hostages_place, debrief, sections and radio lines', () => {
  const say = (text: string) => ({ speaker: 'idit', text });
  const rich = () =>
    new Map([
      [
        'm1',
        {
          id: 'm1',
          dispatch: 'The dispatch.',
          aftermath: 'The aftermath.',
          hostages_place: 'the ford',
          debrief: { victory: say('Won.'), defeat: say('Lost.') },
          briefing: 'A one. A two.',
          briefing_sections: [
            { id: 'situation', text: 'A one.' },
            { id: 'mission', text: 'A two.' },
          ],
          objectives: [{ id: 'o1', say: say('Held.'), say_on_fail: say('Gone.') }, { id: 'o2' }],
          triggers: [{ id: 't1', say: say('They come.') }, { id: 't2' }],
          enemy: { waves: [{ say: say('First.') }, {}] },
        },
      ],
    ]);
  const bare = () => new Map([['m1', { id: 'm1', objectives: [{ id: 'o1' }], triggers: [{ id: 't1' }] }]]);
  // The English of `rich()` by path, written out by hand: `stamp` adds the src block an up-to-date translation of it would carry.
  const ENGLISH: Record<string, string> = {
    dispatch: 'The dispatch.', aftermath: 'The aftermath.', hostages_place: 'the ford', 'debrief.victory': 'Won.', 'debrief.defeat': 'Lost.',
    briefing: 'A one. A two.', 'sections.situation': 'A one.', 'sections.mission': 'A two.',
    'objective_say.o1': 'Held.', 'objective_say_on_fail.o1': 'Gone.', 'trigger_say.t1': 'They come.', 'wave_say.0': 'First.',
  };
  const stamp = (entry: Record<string, unknown>): Record<string, unknown> => {
    const src: Record<string, string> = {};
    for (const [key, v] of Object.entries(entry)) {
      if (typeof v === 'string') {
        if (key in ENGLISH) src[key] = h8(ENGLISH[key]);
      } else if (v !== null && typeof v === 'object') {
        for (const k of Object.keys(v)) if (`${key}.${k}` in ENGLISH) src[`${key}.${k}`] = h8(ENGLISH[`${key}.${k}`]);
      }
    }
    return { ...entry, src };
  };
  const run = (entry: Record<string, unknown>, missions: Map<string, object> = rich()) => overlayFailures('fr/missions.json', { m1: entry }, missions);

  it('passes a full, consistent translation of every field', () => {
    expect(
      run(stamp({
        name: 'N', briefing: 'Un. Deux.', sections: { situation: 'Un.', mission: 'Deux.' },
        dispatch: 'D', aftermath: 'A', hostages_place: 'le gué', debrief: { victory: 'V', defeat: 'L' },
        objectives: { o1: 'O' }, objective_say: { o1: 'S' }, objective_say_on_fail: { o1: 'F' },
        triggers: { t1: 'T' }, trigger_say: { t1: 'TS' }, wave_say: { '0': 'W' },
      }))
    ).toEqual([]);
  });
  it('rejects a key the overlay does not read (a typo would no-op for ever)', () => {
    expect(run({ dispach: 'x' }).join('\n')).toContain('carries "dispach", which the overlay does not read');
  });
  it('rejects a dispatch, aftermath or hostages_place the mission does not have', () => {
    const out = overlayFailures('fr/missions.json', { m1: { dispatch: 'x', aftermath: 'x', hostages_place: 'x' } }, bare()).join('\n');
    expect(out).toContain('translates dispatch, which the mission does not have');
    expect(out).toContain('translates aftermath, which the mission does not have');
    expect(out).toContain('translates hostages_place, which the mission does not have');
  });
  it('holds the source caps on a translation: 240 for dispatch, aftermath and a radio line, 40 for hostages_place, 48 for a label', () => {
    const long = 'x'.repeat(241);
    const out = run({ dispatch: long, aftermath: long, hostages_place: 'x'.repeat(41), objective_say: { o1: long }, debrief: { victory: long }, triggers: { t1: 'x'.repeat(49) } }).join('\n');
    expect(out).toContain('dispatch is 241 characters (max 240)');
    expect(out).toContain('aftermath is 241 characters (max 240)');
    expect(out).toContain('hostages_place is 41 characters (max 40)');
    expect(out).toContain('objective_say "o1" is 241 characters (max 240)');
    expect(out).toContain('debrief victory is 241 characters (max 240)');
    expect(out).toContain('trigger "t1" overlay label is 49 characters (max 48)');
  });
  it('rejects an empty or non-string value', () => {
    const out = run({ dispatch: '', briefing: 7 as unknown as string, objectives: { o1: ' ' } }).join('\n');
    expect(out).toContain('dispatch is not a non-empty string');
    expect(out).toContain('briefing is not a non-empty string');
    expect(out).toContain('objective "o1" is not a non-empty string');
  });
  it('rejects a radio-line key naming something with no line of that kind', () => {
    const out = run({ objective_say: { o2: 'x', ghost: 'x' }, objective_say_on_fail: { o2: 'x' }, trigger_say: { t2: 'x' }, wave_say: { '1': 'x', '7': 'x', first: 'x' } }).join('\n');
    expect(out).toContain('objective_say names objective "o2", which has no such line');
    expect(out).toContain('objective_say names objective "ghost"');
    expect(out).toContain('objective_say_on_fail names objective "o2"');
    expect(out).toContain('trigger_say names trigger "t2"');
    expect(out).toContain('wave_say names wave index "1"');
    expect(out).toContain('wave_say names wave index "7"');
    expect(out).toContain('wave_say names wave index "first"');
  });
  it('rejects a debrief side that is not victory or defeat, or that the mission lacks', () => {
    expect(run({ debrief: { draw: 'x' } }).join('\n')).toContain('debrief carries "draw"');
    const half = new Map([['m1', { id: 'm1', objectives: [], debrief: { victory: say('Won.') } }]]);
    expect(run({ debrief: { defeat: 'x' } }, half).join('\n')).toContain('translates the defeat debrief line, which the mission does not have');
  });
  it('rejects sections on a mission with none, a section it lacks, and a partial set', () => {
    expect(overlayFailures('fr/missions.json', { m1: { sections: { situation: 'x' } } }, bare()).join('\n')).toContain('translates sections, which the mission does not have');
    expect(run({ briefing: 'x', sections: { notes: 'x' } }).join('\n')).toContain('names section "notes", which is not a section of that mission');
    expect(run({ briefing: 'Un.', sections: { situation: 'Un.' } }).join('\n')).toContain('gives some sections but not "mission": all or none');
  });
  it('rejects sections without a briefing, and sections that do not join to the translated briefing exactly', () => {
    expect(run({ sections: { situation: 'Un.', mission: 'Deux.' } }).join('\n')).toContain('translates the sections but not the briefing');
    expect(run({ briefing: 'Un.  Deux.', sections: { situation: 'Un.', mission: 'Deux.' } }).join('\n')).toContain('do not spell the overlay briefing exactly');
  });

  // GH-1406 part 5: the stale-translation guard. A key says WHICH line; only the hash says which English the translator read.
  describe('the stale-translation guard', () => {
    const waveMission = (texts: string[]) => new Map([['m1', { id: 'm1', objectives: [], enemy: { waves: texts.map((t) => ({ say: say(t) })) } }]]);

    it('goes red when the waves are reordered under a wave_say keyed by index (the case the keys alone cannot see)', () => {
      // translated while the waves read [A, B]; each translation carries the hash of the English at its index
      const translated = { wave_say: { '0': "A'", '1': "B'" }, src: { 'wave_say.0': h8('A. Hold the ford.'), 'wave_say.1': h8('B. Fall back.') } };
      expect(run(translated, waveMission(['A. Hold the ford.', 'B. Fall back.']))).toEqual([]);
      const out = run(translated, waveMission(['B. Fall back.', 'A. Hold the ford.']));
      expect(out).toHaveLength(2);
      expect(out[0]).toContain(`"wave_say.0" is stale: it was translated from English ${h8('A. Hold the ford.')}, and the English is now ${h8('B. Fall back.')}`);
      expect(out[1]).toContain('"wave_say.1" is stale');
    });
    it('goes red when a wave is inserted ahead of a translated one', () => {
      const translated = { wave_say: { '0': "A'" }, src: { 'wave_say.0': h8('A. Hold the ford.') } };
      expect(run(translated, waveMission(['A. Hold the ford.']))).toEqual([]);
      expect(run(translated, waveMission(['New first wave.', 'A. Hold the ford.'])).join('\n')).toContain('"wave_say.0" is stale');
    });
    it('goes red on an edit to any one source line, however small, in every group', () => {
      const entry = stamp({
        briefing: 'Un. Deux.', sections: { situation: 'Un.', mission: 'Deux.' }, dispatch: 'D', aftermath: 'A', hostages_place: 'le gué',
        debrief: { victory: 'V', defeat: 'L' }, objective_say: { o1: 'S' }, objective_say_on_fail: { o1: 'F' }, trigger_say: { t1: 'TS' }, wave_say: { '0': 'W' },
      });
      expect(run(entry)).toEqual([]);
      const base = rich().get('m1') as Record<string, unknown>;
      const edited = (patch: Record<string, unknown>): Map<string, object> => new Map([['m1', { ...base, ...patch }]]);
      const sayEdit = (t: string) => ({ speaker: 'idit', text: t });
      const cases: [string, Map<string, object>][] = [
        ['dispatch', edited({ dispatch: 'The dispatch!' })],
        ['aftermath', edited({ aftermath: 'The aftermath, later.' })],
        ['hostages_place', edited({ hostages_place: 'the ford ' })],
        ['debrief.victory', edited({ debrief: { victory: sayEdit('Won!'), defeat: sayEdit('Lost.') } })],
        ['debrief.defeat', edited({ debrief: { victory: sayEdit('Won.'), defeat: sayEdit('Lost!') } })],
        ['objective_say.o1', edited({ objectives: [{ id: 'o1', say: sayEdit('Held!'), say_on_fail: sayEdit('Gone.') }, { id: 'o2' }] })],
        ['objective_say_on_fail.o1', edited({ objectives: [{ id: 'o1', say: sayEdit('Held.'), say_on_fail: sayEdit('Gone!') }, { id: 'o2' }] })],
        ['trigger_say.t1', edited({ triggers: [{ id: 't1', say: sayEdit('They come!') }, { id: 't2' }] })],
        ['wave_say.0', edited({ enemy: { waves: [{ say: sayEdit('First!') }, {}] } })],
        ['sections.situation', edited({ briefing_sections: [{ id: 'situation', text: 'A one!' }, { id: 'mission', text: 'A two.' }] })],
        ['briefing', edited({ briefing: 'A one. A two!' })],
      ];
      for (const [path, ms] of cases) {
        const out = run(entry, ms).filter((f) => f.includes(`"${path}" is stale`));
        expect(out, path).toHaveLength(1);
      }
    });
    it('goes red for a translated string that has no src hash, and names the hash to copy', () => {
      const out = run({ dispatch: 'D', wave_say: { '0': 'W' } });
      expect(out.join('\n')).toContain(`translates "dispatch" but carries no src hash for it: copy src "dispatch" (${h8('The dispatch.')})`);
      expect(out.join('\n')).toContain(`translates "wave_say.0" but carries no src hash for it: copy src "wave_say.0" (${h8('First.')})`);
    });
    it('needs no hash for a string whose English the mission does not carry (nothing to be stale against)', () => {
      expect(overlayFailures('fr/missions.json', { m1: { objectives: { o1: 'O' }, triggers: { t1: 'T' } } }, bare())).toEqual([]);
    });
    it('refuses a src entry for a path the entry does not translate, a malformed hash, and a src that is not an object', () => {
      const stamped = stamp({ dispatch: 'D' });
      expect(run({ ...stamped, src: { ...(stamped.src as object), aftermath: h8('The aftermath.') } }).join('\n')).toContain('src names "aftermath", which this entry does not translate');
      expect(run({ dispatch: 'D', src: { dispatch: 'XYZ' } }).join('\n')).toContain('is stale');
      // an uppercase copy of the right hash is wrong twice over: stale against the English, and malformed where the English is absent
      expect(run({ dispatch: 'D', src: { dispatch: h8('The dispatch.').toUpperCase() } }).join('\n')).toContain('"dispatch" is stale');
      expect(overlayFailures('fr/missions.json', { m1: { objectives: { o1: 'O' }, src: { 'objectives.o1': 'XYZ' } } }, bare()).join('\n')).toContain('src "objectives.o1" is not 8 lowercase hex characters');
      expect(run({ dispatch: 'D', src: 'abc' }).join('\n')).toContain('overlay src is not an object');
    });
    it('accepts a translation of only some strings, as long as each carries its hash', () => {
      expect(run(stamp({ dispatch: 'D', wave_say: { '0': 'W' } }))).toEqual([]);
    });
  });
});
