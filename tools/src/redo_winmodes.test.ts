// GH-1796 (part of GH-974): the win modes of the two STAGED redos, held to the staged ground.
//
// `data/versus/modes/<map>.json` was authored for the SHIPPED geometry. Copy a staged map over its data path and the old mode file
// fails `validate:data`: Milh's points mode names `knoll_0` and `knoll_1`, which the redo does not have, and Rujm's two 5x5 flags land
// on its houses and walls. So each redo carries its own mode file beside its map and rules, `docs/campaign/staged_maps/<id>_redo/modes.json`,
// and opening the map is a copy of all three files. This file holds those two files:
//   1. they pass the schema and every rule of `versusModeFailures` (the function `validate:data` runs) on the STAGED map, so the
//      swap leaves `validate:data` green;
//   2. the check can fail: the SHIPPED mode file read against the staged map gives the 2 and 18 failures `validate:data` printed, and
//      each one-line mutation of the staged file (a flag back on a house, a zone name the map lacks, a flag on a seat) goes red;
//   3. each scoring ground and each flag footprint is inside the versus visibility gate (`VERSUS_CAPS`, 92%), and the gate goes red
//      when the cap is raised past what they read;
//   4. the intent is kept: the staged file is the shipped file with exactly the named keys changed, so every rate, hold time and
//      target is the shipped one and the two flags are still point mirrors.
// Nothing here tunes a rate, a hold or a target: the zones and the flags moved, the numbers did not.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import AjvModule from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { parseMap, type MapJson } from '@lions/data';
import { versusModeFailures } from '../validate_versus_modes.mjs';
import { VERSUS_CAPS, measureVersus } from './map_visibility';

const ROOT = join(__dirname, '..', '..');
const read = (p: string): unknown => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

interface Doc {
  id: string;
  map: string;
  flags: { friendly: { at: number[]; size: number[] }; hostile: { at: number[]; size: number[] } };
  flag_setup: unknown;
  modes: { flag: { hold_s: number }; points: { zones: { zone: string; per_min: number }[]; per_value_destroyed: number; target: number } };
}

const ajv = new (AjvModule as unknown as new (o: object) => { compile: (s: object) => ((d: unknown) => boolean) & { errors?: unknown } })({ allErrors: true, strict: false });
const validateSchema = ajv.compile(read('data/schemas/versus_mode.schema.json') as object);

const REDOS = [
  { id: 'milh_flats_l', dir: 'milh_flats_l_redo' },
  { id: 'rujm_sawda', dir: 'rujm_sawda_redo' },
] as const;
const stagedMap = (dir: string) => read(`docs/campaign/staged_maps/${dir}/map.json`) as MapJson;
const stagedModes = (dir: string) => read(`docs/campaign/staged_maps/${dir}/modes.json`) as Doc;
const shippedModes = (id: string) => read(`data/versus/modes/${id}.json`) as Doc;
const failuresOf = (id: string, doc: Doc, map: MapJson): string[] => versusModeFailures([{ file: `modes/${id}.json`, doc }], new Map([[id, map]]));

describe('each staged redo carries a mode file that passes validate:data on the staged ground', () => {
  for (const { id, dir } of REDOS) {
    it(`${id}: the schema, and every rule of versusModeFailures`, () => {
      const doc = stagedModes(dir);
      expect(doc.id).toBe(id);
      expect(doc.map).toBe(id);
      expect(validateSchema(doc), JSON.stringify(validateSchema.errors)).toBe(true);
      expect(failuresOf(id, doc, stagedMap(dir))).toEqual([]);
    });
  }
});

describe('the check can fail: the shipped mode files and one-line mutations go red', () => {
  it('Milh: the shipped file names two points zones the redo does not have', () => {
    expect(failuresOf('milh_flats_l', shippedModes('milh_flats_l'), stagedMap('milh_flats_l_redo'))).toEqual([
      'modes/milh_flats_l.json: points zone "knoll_0" is not a zone of map "milh_flats_l"',
      'modes/milh_flats_l.json: points zone "knoll_1" is not a zone of map "milh_flats_l"',
    ]);
  });

  it('Rujm: the shipped file puts 9 tiles of each flag on a house or a wall', () => {
    const f = failuresOf('rujm_sawda', shippedModes('rujm_sawda'), stagedMap('rujm_sawda_redo'));
    expect(f).toHaveLength(18);
    expect(f.filter((x) => x.includes('friendly flag tile'))).toHaveLength(9);
    expect(f.filter((x) => x.includes('hostile flag tile'))).toHaveLength(9);
    for (const x of f) expect(x).toMatch(/is "[^.]", not open ground/);
  });

  it('a staged flag moved back onto the old site, a zone name the map lacks, and a flag on a seat each fail', () => {
    const rujm = stagedModes('rujm_sawda_redo');
    const rujmMap = stagedMap('rujm_sawda_redo');
    const back = clone(rujm);
    back.flags.friendly.at = [35, 45];
    expect(failuresOf('rujm_sawda', back, rujmMap).some((x) => x.includes('friendly flag tile'))).toBe(true);
    const onSeat = clone(rujm);
    onSeat.flags.friendly.at = [10, 10]; // the friendly anchor is (12,12), inside the 5x5
    expect(failuresOf('rujm_sawda', onSeat, rujmMap).some((x) => x.includes('holds the friendly anchor (12,12)'))).toBe(true);
    const milh = stagedModes('milh_flats_l_redo');
    const lacks = clone(milh);
    lacks.modes.points.zones[3] = { zone: 'knoll_0', per_min: 10 };
    expect(failuresOf('milh_flats_l', lacks, stagedMap('milh_flats_l_redo'))).toEqual(['modes/milh_flats_l.json: points zone "knoll_0" is not a zone of map "milh_flats_l"']);
    const dup = clone(milh);
    dup.modes.points.zones[4] = { zone: 'farm_0', per_min: 10 };
    expect(failuresOf('milh_flats_l', dup, stagedMap('milh_flats_l_redo')).some((x) => x.includes('"farm_0" is listed twice'))).toBe(true);
  });
});

describe('the scoring grounds and the flag footprints are inside the versus visibility gate', () => {
  const measured = async (dir: string, caps?: Record<string, number>) => {
    const map = stagedMap(dir);
    const doc = stagedModes(dir);
    const zones: Record<string, number[]> = { ...(map.zones as Record<string, number[]>) };
    const scoring: string[] = [];
    for (const end of ['friendly', 'hostile'] as const) {
      const f = doc.flags[end];
      zones[`flag_${end}`] = [f.at[0], f.at[1], f.size[0], f.size[1]];
      scoring.push(`flag_${end}`);
    }
    for (const z of doc.modes.points.zones) scoring.push(z.zone);
    return measureVersus(parseMap({ ...map, zones } as MapJson), { towns: ['town'], scoring, caps });
  };

  for (const { id, dir } of REDOS) {
    it(`${id}: every flag and points zone reads at least ${VERSUS_CAPS.corridorAndZones * 100}% visible, no failure`, async () => {
      const r = await measured(dir);
      expect(r.failures).toEqual([]);
      const names = [...stagedModes(dir).modes.points.zones.map((z) => z.zone), 'flag_friendly', 'flag_hostile'];
      for (const n of names) expect(r.facts[`visible_${n}`], n).toBeGreaterThanOrEqual(VERSUS_CAPS.corridorAndZones);
    });

    it(`${id}: the gate goes red when its cap is raised to 100% (a zone that reads under it fails)`, async () => {
      const r = await measured(dir, { corridorAndZones: 1 });
      expect(r.failures.some((x) => /of the zone .* is visible, under 100%/.test(x))).toBe(true);
    });
  }
});

describe('the intent is kept: the staged file is the shipped file with exactly the named keys changed', () => {
  it('Milh: the two knolls became the two farms at the same rates, and the two fords were added at 10 a minute each', () => {
    const expected = clone(shippedModes('milh_flats_l'));
    expected.modes.points.zones = expected.modes.points.zones.map((z) => ({ ...z, zone: z.zone === 'knoll_0' ? 'farm_0' : z.zone === 'knoll_1' ? 'farm_1' : z.zone }));
    expected.modes.points.zones.push({ zone: 'ford_nw', per_min: 10 }, { zone: 'ford_se', per_min: 10 });
    expect(stagedModes('milh_flats_l_redo')).toEqual(expected);
    expect(stagedModes('milh_flats_l_redo').modes.points.zones.map((z) => [z.zone, z.per_min])).toEqual([
      ['bir_milh', 50],
      ['tell_nw', 20],
      ['tell_se', 20],
      ['farm_0', 10],
      ['farm_1', 10],
      ['ford_nw', 10],
      ['ford_se', 10],
    ]);
    // target and every other key are the shipped ones
    expect(stagedModes('milh_flats_l_redo').modes.points.target).toBe(shippedModes('milh_flats_l').modes.points.target);
  });

  it('Rujm: only the two v1 flags moved, each 5x5 as before, and they are still point mirrors on the 80x80 map', () => {
    const expected = clone(shippedModes('rujm_sawda'));
    expected.flags.friendly.at = [32, 47];
    expected.flags.hostile.at = [43, 28];
    const staged = stagedModes('rujm_sawda_redo');
    expect(staged).toEqual(expected);
    const [a, b] = [staged.flags.friendly, staged.flags.hostile];
    expect(a.size).toEqual([5, 5]);
    expect(b.size).toEqual([5, 5]);
    expect([a.at[0] + b.at[0] + b.size[0], a.at[1] + b.at[1] + b.size[1]]).toEqual([80, 80]);
    // The flag_setup flags (the set-up room's, not this raid's) did not move.
    expect(staged.flag_setup).toEqual(shippedModes('rujm_sawda').flag_setup);
  });
});
