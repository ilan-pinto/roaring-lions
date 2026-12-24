// tools/validate_tags.mjs: the tags a `tag_killed` trigger and the `intel.marked_positions` contract may name (GH-298 rule 6;
// GH-2829, the first mission to tag a device). Every expected message is a literal.
import { missions } from '@lions/data/content';
import { describe, expect, it } from 'vitest';
import { groupDownFailures, intelTagFailures, markableTags, tagIdentifiedFailures, tagKilledFailures, unitTags } from '../validate_tags.mjs';

type Over = Record<string, unknown>;
const leader = { unit: 'militia_cell', count: 1, at: [9, 9], tag: 'observer' };
/** One tagged enemy (`observer`), one tagged device (`belt_1`), and a trigger on `tag`. */
const mission = (tag: string, over: Over = {}): Over => ({
  ledger: { requires: [], produces: [] },
  starting_force: [{ unit: 'inf_squad', count: 1, at: [2, 2] }],
  enemy: { garrison: [leader] },
  devices: [{ type: 'roadside_charge', at: [14, 14], tag: 'belt_1' }],
  triggers: [{ id: 'cue', label: 'Their observer is down', on: { kind: 'tag_killed', tag }, do: { kind: 'commit', group: 'g', to: 'm' } }],
  ...over,
});
const killed = (tag: string, over: Over = {}): string[] => tagKilledFailures(mission(tag, over), 'm.json');

describe('a tag_killed trigger names a tag some unit carries', () => {
  it('passes on a unit\'s tag, a passenger\'s included', () => {
    expect(killed('observer')).toEqual([]);
    const riding = { garrison: [{ unit: 'technical_hmg', count: 1, at: [9, 9], passengers: [{ unit: 'militia_cell', count: 1, tag: 'rider' }] }] };
    expect(killed('rider', { enemy: riding })).toEqual([]);
  });

  it('refuses a tag nothing carries', () => {
    expect(killed('nobody')).toEqual(['m.json: tag_killed trigger "cue" watches tag "nobody", which no placement declares']);
  });

  it('refuses a DEVICE\'s tag: a device is no body, so the trigger would wait for ever', () => {
    expect(killed('belt_1')).toEqual(['m.json: tag_killed trigger "cue" watches tag "belt_1", which no placement declares']);
  });

  it('refuses a tag carried at the start and by a later arrival', () => {
    expect(killed('observer', { enemy: { garrison: [leader], waves: [{ units: [leader] }] } })).toEqual([
      'm.json: tag_killed trigger "cue" watches tag "observer", carried both by placements present at the start and by ones that arrive later -- it would fire before the later ones exist',
    ]);
  });

  it('refuses a tag carried on two sides', () => {
    expect(killed('observer', { starting_force: [{ unit: 'inf_squad', count: 1, at: [2, 2], tag: 'observer' }] })).toEqual([
      'm.json: tag_killed trigger "cue" watches tag "observer", carried on more than one side (0, 1)',
    ]);
  });
});

describe('an intel.marked_positions contract has something to mark', () => {
  const intel = (over: Over): string[] => intelTagFailures(mission('observer', over), 'm.json');
  const consumes = { ledger: { requires: ['intel.marked_positions'], produces: [] } };
  const produces = { ledger: { requires: [], produces: ['intel.marked_positions'] } };
  const noUnitTag = { enemy: { garrison: [{ unit: 'militia_cell', count: 1, at: [9, 9] }] } };
  const REFUSED = ['m.json: declares intel.marked_positions in its ledger contract but no placement or device carries a "tag" — nothing can be marked or matched'];

  it('passes on a tagged unit alone, and on a tagged DEVICE alone', () => {
    expect(intel({ ...consumes, devices: [] })).toEqual([]);
    expect(intel({ ...consumes, ...noUnitTag })).toEqual([]);
    expect(intel({ ...produces, ...noUnitTag })).toEqual([]);
  });

  it('refuses a mission that tags neither, whether it consumes or produces', () => {
    const untagged = { ...noUnitTag, devices: [{ type: 'roadside_charge', at: [14, 14] }] };
    expect(intel({ ...consumes, ...untagged })).toEqual(REFUSED);
    expect(intel({ ...produces, ...untagged })).toEqual(REFUSED);
    expect(intel(untagged)).toEqual([]);
  });
});

describe('the shipped missions', () => {
  it('break neither rule, and the pilot\'s belt is markable but not killable', () => {
    const all = Object.entries(missions) as [string, Over][];
    expect(all.flatMap(([id, m]) => [...tagKilledFailures(m, id), ...intelTagFailures(m, id)])).toEqual([]);
    const pilot = (missions as Record<string, Over>).beit_sahwan_4_subterranean;
    expect([...markableTags(pilot)]).toEqual(expect.arrayContaining(['bs_hvt_atgm', 'bs_technical_patrol']));
    expect(unitTags(pilot).has('bs_hvt_atgm')).toBe(false);
  });
});

// GH-3015: the two triggers added with it, committed as unit tests (they were only hand-checked while the rules lived in the sweep).
const trigger = (on: Over): Over => ({ id: 'cue', label: 'A radio line', on, do: { kind: 'commit', group: 'g', to: 'm' } });
const identified = (tag: string, over: Over = {}): string[] => tagIdentifiedFailures({ ...mission('x'), triggers: [trigger({ kind: 'tag_identified', tag })], ...over }, 'm.json');
const canWound = (u: string): boolean => u === 'militia_cell' || u === 'inf_squad';
const down = (group: string, over: Over = {}): string[] =>
  groupDownFailures({ ...mission('x'), enemy: { garrison: [{ ...leader, group: 'grove' }, { unit: 'technical_hmg', count: 1, at: [9, 9], group: 'cars' }] }, triggers: [trigger({ kind: 'group_down', group })], ...over }, 'm.json', canWound);

describe('a tag_identified trigger names a tag an ENEMY carries (GH-3015)', () => {
  it('passes on an enemy tag', () => {
    expect(identified('observer')).toEqual([]);
  });
  it('refuses a tag nothing carries', () => {
    expect(identified('nobody')).toEqual(['m.json: tag_identified trigger "cue" watches tag "nobody", which no placement declares']);
  });
  it('refuses a tag only the player\'s side carries: only an enemy can be identified', () => {
    const own = { starting_force: [{ unit: 'inf_squad', count: 1, at: [2, 2], tag: 'mine' }] };
    expect(identified('mine', own)).toEqual(['m.json: tag_identified trigger "cue" watches tag "mine", which no enemy placement carries -- only an enemy can be identified']);
  });
  it('ignores the other kinds of trigger', () => {
    expect(identified('nobody', { triggers: [trigger({ kind: 'tag_killed', tag: 'nobody' })] })).toEqual([]);
  });
});

describe('a group_down trigger names a group a wound-capable unit is placed in (GH-3015)', () => {
  it('passes on a group of men', () => {
    expect(down('grove')).toEqual([]);
  });
  it('refuses a group nothing declares', () => {
    expect(down('nowhere')).toEqual(['m.json: group_down trigger "cue" watches group "nowhere", which no placement declares']);
  });
  it('refuses a group of vehicles: nobody in it can go down wounded', () => {
    expect(down('cars')).toEqual(['m.json: group_down trigger "cue" watches group "cars", none of whose unit types can go down wounded (no hull.wounds)']);
  });
  it('passes a group with one man among its vehicles', () => {
    const mixed = { enemy: { garrison: [{ unit: 'technical_hmg', count: 1, at: [9, 9], group: 'mix' }, { unit: 'militia_cell', count: 1, at: [9, 9], group: 'mix' }] } };
    expect(down('mix', mixed)).toEqual([]);
  });
});
