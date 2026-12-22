// GH-298 (officers build plan GH-2796, slice S2): the `on.kind: tag_killed` DATA CONTRACT. A whole mission goes through
// the JSON schema (the gate `validate:data` runs): `tag_killed` needs `tag` and takes no `group`, `zone` or `value`; no
// other kind takes a `tag`; and the kinds before it keep their own contracts. The runtime half is
// `packages/sim/src/mission.test.ts`, "tag_killed". Validator rule 6 (a tag no placement declares) lives inside
// validate_data.mjs's import-time sweep, so it is falsified through `validate:data` itself (the commit message).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const load = (rel: string): object => JSON.parse(readFileSync(join(ROOT, rel), 'utf8')) as object;

const validate = (() => {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  ajv.addSchema(load('data/schemas/common.schema.json'));
  return ajv.compile(load('data/schemas/mission.schema.json'));
})();

function mission(on: Record<string, unknown>): object {
  return {
    id: 'tag_killed_contract',
    town: 'beit_sahwan',
    phase: 'breach',
    map: { file: 'none' },
    ledger: { requires: [], produces: [] },
    time_limit_s: 900,
    starting_force: [{ unit: 'inf_squad', count: 1, at: [2, 2] }],
    enemy: { garrison: [{ unit: 'militia_cell', count: 1, at: [9, 9], group: 'grove', tag: 'observer' }] },
    objectives: [{ id: 'hold', type: 'survive_until', primary: true, seconds: 300, text: 'Hold' }],
    triggers: [{ id: 'cue', label: 'Their observer is down', on, do: { kind: 'commit', group: 'grove', to: 'm' } }],
  };
}
const ok = (on: Record<string, unknown>): boolean => validate(mission(on)) === true;

describe('on.kind tag_killed: the schema', () => {
  it('accepts it with a tag', () => {
    expect(ok({ kind: 'tag_killed', tag: 'observer' })).toBe(true);
  });
  it('refuses it without a tag', () => {
    expect(ok({ kind: 'tag_killed' })).toBe(false);
  });
  it('refuses a group, a zone or a value on it (none is read)', () => {
    expect(ok({ kind: 'tag_killed', tag: 'observer', group: 'grove' })).toBe(false);
    expect(ok({ kind: 'tag_killed', tag: 'observer', zone: 'yard' })).toBe(false);
    expect(ok({ kind: 'tag_killed', tag: 'observer', value: 1 })).toBe(false);
  });
  it('refuses a tag on every other kind', () => {
    expect(ok({ kind: 'timer_s', value: 10, tag: 'observer' })).toBe(false);
    expect(ok({ kind: 'group_fired', group: 'grove', tag: 'observer' })).toBe(false);
    expect(ok({ kind: 'group_in_zone', group: 'grove', zone: 'yard', tag: 'observer' })).toBe(false);
  });
  it('leaves the kinds before it as they were', () => {
    expect(ok({ kind: 'timer_s', value: 10 })).toBe(true);
    expect(ok({ kind: 'group_fired', group: 'grove' })).toBe(true);
    expect(ok({ kind: 'group_fired', group: 'grove', zone: 'yard' })).toBe(false);
    expect(ok({ kind: 'group_in_zone', group: 'grove', zone: 'yard' })).toBe(true);
    expect(ok({ kind: 'group_in_zone', group: 'grove' })).toBe(false);
  });
});
