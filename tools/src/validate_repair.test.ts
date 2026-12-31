// GH-10 S1 (the repair design of GH-2792, ruled 20 Dec 2026): the unit schema's `repair` block and the rule `validate:data` holds a
// unit file to (`tools/validate_repair.mjs`): the block and the `repair` ability come together or not at all. The sim reads none of
// this yet (S2). The shipped numbers are the lead's: 30 s a step, 1%/s, a ceiling of 0.85, the same for the engineer and the D9 (D3, D4).
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import AjvModule from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { repairFailures } from '../validate_repair.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const readJson = (...p: string[]): Record<string, unknown> => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8')) as Record<string, unknown>;
const Ajv2020 = (AjvModule as unknown as { default?: typeof AjvModule }).default ?? AjvModule;
const ajv = new (Ajv2020 as unknown as new (o: object) => {
  addSchema: (s: object) => unknown;
  compile: (s: object) => (d: unknown) => boolean;
})({ allErrors: true, strict: false });
ajv.addSchema(readJson('data', 'schemas', 'common.schema.json'));
const validateUnit = ajv.compile(readJson('data', 'schemas', 'unit.schema.json'));

type Json = Record<string, unknown>;
const engineer = (): Json => readJson('data', 'units', 'kdf', 'demo_squad.json');
const dozer = (): Json => readJson('data', 'units', 'kdf', 'dozer_d9.json');
const withRepair = (u: Json, patch: Json): Json => ({ ...u, repair: { ...(u.repair as Json), ...patch } });
const withoutKey = (o: Json, k: string): Json => {
  const rest = { ...o };
  delete rest[k];
  return rest;
};

describe('the shipped repairers carry the ruled block (GH-10 S1, D3 and D4)', () => {
  it('the engineer and the D9 author 30 s a step, 1%/s and a ceiling of 0.85, the same numbers', () => {
    expect(engineer().repair).toEqual({ component_s: 30, hp_per_s: 0.01, hp_cap: 0.85 });
    expect(dozer().repair).toEqual({ component_s: 30, hp_per_s: 0.01, hp_cap: 0.85 });
  });
  it('both files pass the schema and the rule', () => {
    expect(validateUnit(engineer())).toBe(true);
    expect(validateUnit(dozer())).toBe(true);
    expect(repairFailures(engineer(), 'demo_squad.json')).toEqual([]);
    expect(repairFailures(dozer(), 'dozer_d9.json')).toEqual([]);
  });
});

describe('the schema holds the block to its shape', () => {
  it('refuses each missing field', () => {
    for (const k of ['component_s', 'hp_per_s', 'hp_cap']) {
      expect(validateUnit({ ...dozer(), repair: withoutKey(dozer().repair as Json, k) }), k).toBe(false);
    }
  });
  it('refuses an unknown field', () => {
    expect(validateUnit(withRepair(dozer(), { reach_tiles: 1 }))).toBe(false);
  });
  it('holds each number to its bounds, both sides', () => {
    expect(validateUnit(withRepair(dozer(), { component_s: 0.5 }))).toBe(false);
    expect(validateUnit(withRepair(dozer(), { component_s: 601 }))).toBe(false);
    expect(validateUnit(withRepair(dozer(), { component_s: 1 }))).toBe(true);
    expect(validateUnit(withRepair(dozer(), { component_s: 600 }))).toBe(true);
    expect(validateUnit(withRepair(dozer(), { hp_per_s: 0 }))).toBe(false);
    expect(validateUnit(withRepair(dozer(), { hp_per_s: 0.051 }))).toBe(false);
    expect(validateUnit(withRepair(dozer(), { hp_per_s: 0.05 }))).toBe(true);
    expect(validateUnit(withRepair(dozer(), { hp_per_s: 0.001 }))).toBe(true);
    expect(validateUnit(withRepair(dozer(), { hp_cap: 0.69 }))).toBe(false);
    expect(validateUnit(withRepair(dozer(), { hp_cap: 1.01 }))).toBe(false);
    expect(validateUnit(withRepair(dozer(), { hp_cap: 0.7 }))).toBe(true);
    expect(validateUnit(withRepair(dozer(), { hp_cap: 1 }))).toBe(true);
  });
});

describe('validate:data keeps the block and the ability together (tools/validate_repair.mjs)', () => {
  it('R1: the ability without the block fails, naming the unit and the file', () => {
    const out = repairFailures(withoutKey(dozer(), 'repair'), 'data/units/kdf/dozer_d9.json');
    expect(out).toEqual([
      'data/units/kdf/dozer_d9.json: dozer_d9 has the "repair" ability and no "repair" block -- an ordered repair needs component_s, hp_per_s and hp_cap',
    ]);
  });
  it('R2: the block without the ability fails', () => {
    const abilities = (engineer().abilities as string[]).filter((a) => a !== 'repair');
    const out = repairFailures({ ...engineer(), abilities }, 'data/units/kdf/demo_squad.json');
    expect(out).toEqual([
      'data/units/kdf/demo_squad.json: demo_squad declares a "repair" block and has no "repair" ability -- nothing would ever read it',
    ]);
  });
  it('R2 holds on a unit with no abilities at all', () => {
    const out = repairFailures({ ...withoutKey(engineer(), 'abilities') }, 'x.json');
    expect(out).toHaveLength(1);
  });
  it('neither the ability nor the block: nothing to say', () => {
    const abilities = (engineer().abilities as string[]).filter((a) => a !== 'repair');
    expect(repairFailures({ ...withoutKey(engineer(), 'repair'), abilities }, 'x.json')).toEqual([]);
  });
  it('no shipped unit file breaks the rule, and the walk saw both repairers', () => {
    const bad: string[] = [];
    const repairers: string[] = [];
    let files = 0;
    // Every unit file, at any depth, as validate:data walks them: `data/units/civilians.json` sits beside the side folders.
    const walk = (rel: string): void => {
      for (const d of readdirSync(join(ROOT, rel), { withFileTypes: true })) {
        if (d.isDirectory()) walk(`${rel}/${d.name}`);
        else if (d.name.endsWith('.json')) {
          const u = readJson(rel, d.name);
          files++;
          bad.push(...repairFailures(u, `${rel}/${d.name}`));
          if (u.repair !== undefined) repairers.push(String(u.id));
        }
      }
    };
    walk('data/units');
    expect(files).toBeGreaterThan(40);
    expect(repairers.sort()).toEqual(['demo_squad', 'dozer_d9']);
    expect(bad).toEqual([]);
  });
});
