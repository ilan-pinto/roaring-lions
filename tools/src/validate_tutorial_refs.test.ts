// GH-2454: tools/validate_tutorial_refs.mjs, the data gate's check that a tutorial predicate's trigger,
// objective and unit names resolve. An unsatisfied step does not advance, so a name nothing carries
// stalls the tutorial with no error. The fixtures below are literals; the last case reads the shipped tree.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { tutorialPredicateRefFailures } from '../validate_tutorial_refs.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const UNITS = new Set(['inf_squad', 'sniper_team']);
const MISSION = {
  id: 'drill_ground',
  objectives: [{ id: 'work_up' }, { id: 'bring_them_in' }],
  triggers: [{ id: 'enter_rocks' }, { id: 'contact_east' }, { label: 'No id here' }],
};
const FILE = 'data/tutorial/drill.json';

const run = (steps: unknown[]): string[] =>
  tutorialPredicateRefFailures({ id: 'drill', mission: 'drill_ground', steps }, MISSION, UNITS, FILE);

describe('tutorialPredicateRefFailures (GH-2454)', () => {
  it('passes a tutorial whose every name resolves, nested ones included', () => {
    expect(
      run([
        { id: 'pick', await: { kind: 'intent', intent: 'select', unit: 'inf_squad' } },
        { id: 'rocks', await: { kind: 'mission', event: 'trigger', id: 'enter_rocks' } },
        { id: 'done', await: { kind: 'mission', event: 'objective', id: 'bring_them_in' } },
        { id: 'kill', await: { kind: 'sim', event: 'destroyed', by_unit: 'sniper_team' } },
        { id: 'any', await: { kind: 'mission', event: 'roe' } },
        {
          id: 'both',
          await: {
            kind: 'all_of',
            of: [
              { kind: 'any_of', of: [{ kind: 'mission', event: 'trigger', id: 'contact_east' }, { kind: 'elapsed_s', seconds: 9 }] },
              { kind: 'intent', intent: 'select', unit: 'sniper_team' },
            ],
          },
        },
      ]),
    ).toEqual([]);
  });

  it('refuses a misspelt trigger id at the top level', () => {
    expect(run([{ id: 'use_the_ground', await: { kind: 'mission', event: 'trigger', id: 'enter_rock' } }])).toEqual([
      'data/tutorial/drill.json: step "use_the_ground" trigger id "enter_rock" is not a trigger of mission "drill_ground"',
    ]);
  });

  it('refuses a misspelt trigger id inside any_of', () => {
    expect(
      run([
        {
          id: 'use_the_ground',
          await: {
            kind: 'any_of',
            of: [
              { kind: 'sim', event: 'garrison' },
              { kind: 'mission', event: 'trigger', id: 'enter_rockz' },
              { kind: 'elapsed_s', seconds: 60 },
            ],
          },
        },
      ]),
    ).toEqual(['data/tutorial/drill.json: step "use_the_ground" trigger id "enter_rockz" is not a trigger of mission "drill_ground"']);
  });

  it('refuses a bad name inside an any_of inside an all_of', () => {
    expect(
      run([
        {
          id: 'deep',
          await: {
            kind: 'all_of',
            of: [
              { kind: 'elapsed_s', seconds: 5 },
              { kind: 'any_of', of: [{ kind: 'camera', tiles: 3 }, { kind: 'intent', intent: 'select', unit: 'inf_sqaud' }] },
            ],
          },
        },
      ]),
    ).toEqual(['data/tutorial/drill.json: step "deep" unit "inf_sqaud" is not a unit in data/units']);
  });

  it('refuses an objective id the mission lacks, and does not take a trigger id for one', () => {
    expect(
      run([
        { id: 'a', await: { kind: 'mission', event: 'objective', id: 'work_upp' } },
        { id: 'b', await: { kind: 'mission', event: 'objective', id: 'enter_rocks' } },
        { id: 'c', await: { kind: 'mission', event: 'trigger', id: 'work_up' } },
      ]),
    ).toEqual([
      'data/tutorial/drill.json: step "a" objective id "work_upp" is not an objective of mission "drill_ground"',
      'data/tutorial/drill.json: step "b" objective id "enter_rocks" is not an objective of mission "drill_ground"',
      'data/tutorial/drill.json: step "c" trigger id "work_up" is not a trigger of mission "drill_ground"',
    ]);
  });

  it('refuses an id on a mission event that carries none (the runtime compares it on trigger and objective only)', () => {
    expect(run([{ id: 'evac', await: { kind: 'mission', event: 'evacuated', id: 'bring_them_in' } }])).toEqual([
      'data/tutorial/drill.json: step "evac" id "bring_them_in" on mission event "evacuated", which carries no authored id, so the step can never advance',
    ]);
  });

  it('refuses an unknown unit and an unknown by_unit', () => {
    expect(
      run([
        { id: 'pick', await: { kind: 'intent', intent: 'select', unit: 'inf_platoon' } },
        { id: 'kill', await: { kind: 'sim', event: 'destroyed', by_unit: 'sniper' } },
      ]),
    ).toEqual([
      'data/tutorial/drill.json: step "pick" unit "inf_platoon" is not a unit in data/units',
      'data/tutorial/drill.json: step "kill" by_unit "sniper" is not a unit in data/units',
    ]);
  });

  it('takes a trigger with no id by the id it fires under, trigger_<index>, and nothing else', () => {
    expect(
      run([
        { id: 'x', await: { kind: 'mission', event: 'trigger', id: 'trigger_2' } },
        { id: 'y', await: { kind: 'mission', event: 'trigger', id: 'No id here' } },
        { id: 'z', await: { kind: 'mission', event: 'trigger', id: 'trigger_0' } },
      ]),
    ).toEqual([
      'data/tutorial/drill.json: step "y" trigger id "No id here" is not a trigger of mission "drill_ground"',
      'data/tutorial/drill.json: step "z" trigger id "trigger_0" is not a trigger of mission "drill_ground"',
    ]);
  });

  it('refuses a field zone the map lacks, nested too, and resolves none when the map is unknown (GH-1408)', () => {
    const steps = [
      { id: 'a', await: { kind: 'field', enemies: 'none', zone: 'z_yard' } },
      { id: 'b', await: { kind: 'any_of', of: [{ kind: 'mission', event: 'roe' }, { kind: 'field', enemies: 'none', zone: 'z_yrad' }] } },
    ];
    const check = (zones?: Set<string>): string[] =>
      tutorialPredicateRefFailures({ id: 'drill', mission: 'drill_ground', steps }, MISSION, UNITS, FILE, zones);
    const bad = 'data/tutorial/drill.json: step "b" zone "z_yrad" is not a zone on the map of mission "drill_ground"';
    expect(check(new Set(['z_yard']))).toEqual([bad]);
    expect(check()).toEqual(['data/tutorial/drill.json: step "a" zone "z_yard" is not a zone on the map of mission "drill_ground"', bad]);
  });

  it('checks only the fields the runtime reads on that kind', () => {
    expect(
      run([
        { id: 'a', await: { kind: 'sim', event: 'destroyed', unit: 'not_read_on_sim' } },
        { id: 'b', await: { kind: 'intent', intent: 'select', by_unit: 'not_read_on_intent' } },
        { id: 'c', await: { kind: 'mission', event: 'roe', of: [{ kind: 'mission', event: 'trigger', id: 'not_read' }] } },
      ]),
    ).toEqual([]);
  });

  it('passes every shipped tutorial against its mission and data/units', () => {
    const jsonUnder = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? jsonUnder(join(dir, e.name)) : e.name.endsWith('.json') ? [join(dir, e.name)] : [],
      );
    const units = new Set<string>();
    for (const f of jsonUnder(join(ROOT, 'data/units'))) {
      const u = JSON.parse(readFileSync(f, 'utf8')) as { id?: unknown };
      if (typeof u.id === 'string') units.add(u.id);
    }
    const tutorials = jsonUnder(join(ROOT, 'data/tutorial'));
    expect(tutorials.length).toBeGreaterThan(0);
    for (const f of tutorials) {
      const tu = JSON.parse(readFileSync(f, 'utf8')) as { mission: string };
      const mission = JSON.parse(readFileSync(join(ROOT, 'data/missions', `${tu.mission}.json`), 'utf8')) as { map: { file: string } };
      const map = JSON.parse(readFileSync(join(ROOT, 'data/maps', `${mission.map.file}.json`), 'utf8')) as { zones?: Record<string, unknown> };
      expect(tutorialPredicateRefFailures(tu, mission, units, f, new Set(Object.keys(map.zones ?? {})))).toEqual([]);
    }
  });
});
