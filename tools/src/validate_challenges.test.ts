// GH-1395 slice 1: the cross-file rules tools/validate_challenges.mjs holds over data/challenges/. The shipped files
// pass; each rule has a failing fixture made from a shipped file by one change.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import AjvModule from 'ajv/dist/2020.js';
import { applyOps } from '@lions/data';
import { challengeFailures, identityOn, restrictionFailure } from '../validate_challenges.mjs';

const ROOT = join(__dirname, '..', '..');
const readJson = (p: string): unknown => JSON.parse(readFileSync(join(ROOT, p), 'utf8'));
const library = readJson('data/challenges/amendments.json') as { amendments: { id: string; ops: Record<string, unknown>[] }[] };
const missions: Record<string, unknown> = {};
for (const f of readdirSync(join(ROOT, 'data/missions'))) {
  const m = readJson(`data/missions/${f}`) as { id: string };
  missions[m.id] = m;
}
type Doc = { mission: string; offers: string[]; own?: { id: string; label: string; blurb: string; ops: Record<string, unknown>[] }[]; challenge: { id: string; amendments: string[]; label: string; blurb: string; win: Record<string, unknown> } };
const shipped = readdirSync(join(ROOT, 'data/challenges'))
  .filter((f) => f !== 'amendments.json')
  .map((f) => ({ file: `data/challenges/${f}`, doc: readJson(`data/challenges/${f}`) as Doc }));
const bs1 = (): { file: string; doc: Doc } => structuredClone(shipped.find((s) => s.doc.mission === 'beit_sahwan_1_recon') as { file: string; doc: Doc });
const bs2 = (): { file: string; doc: Doc } => structuredClone(shipped.find((s) => s.doc.mission === 'beit_sahwan_2_foothold') as { file: string; doc: Doc });
const run = (o: { lib?: unknown; files?: { file: string; doc: unknown }[] } = {}) => challengeFailures({ library: o.lib ?? library, files: o.files ?? shipped, missions });

describe('challengeFailures', () => {
  it('the shipped files are clean', () => {
    expect(shipped.length).toBe(6);
    expect(run()).toEqual([]);
  });
  it('refuses a ratio of 1 or more (rule A1)', () => {
    const lib = structuredClone(library);
    const purse = lib.amendments.find((a) => a.id === 'thin_purse');
    expect(purse?.ops[0]).toEqual({ op: 'scale_resources', num: 1, den: 2 });
    (purse?.ops[0] as { num: number }).num = 5;
    expect(run({ lib }).some((f) => /thin_purse: scale_resources 5\/2 is not below 1/.test(f))).toBe(true);
  });
  // The lead's ruling on PR 1524: Tight clock is dropped, on every mission. No amendment, in the library or a mission's
  // own, may move the clock, in either direction; the clock is a difficulty posture's lever alone.
  it('refuses any clock operation in an amendment, shortening included, and the shipped catalogue has none', () => {
    expect(library.amendments.map((a) => a.id)).not.toContain('tight_clock');
    const all = [...library.amendments, ...shipped.flatMap((s) => s.doc.own ?? [])];
    expect(all.flatMap((a) => a.ops.map((o) => o.op))).not.toContain('scale_time_limit');
    const lib = structuredClone(library);
    lib.amendments.push({ id: 'tight_clock', label: 'Tight clock', blurb: 'Less time.', ops: [{ op: 'scale_time_limit', num: 3, den: 4 }] } as (typeof lib.amendments)[number]);
    expect(run({ lib }).some((f) => /tight_clock: scale_time_limit moves the clock/.test(f))).toBe(true);
    const recon = structuredClone(shipped.find((s) => s.doc.mission === 'beit_sahwan_1_recon') as { file: string; doc: Doc });
    (recon.doc.own ?? [])[0].ops = [{ op: 'scale_time_limit', num: 3, den: 4 }];
    expect(run({ files: [recon] }).some((f) => /recon_no_drone: scale_time_limit moves the clock/.test(f))).toBe(true);
  });
  it('refuses an operation that only adds, in the library or a mission\'s own', () => {
    const lib = structuredClone(library);
    lib.amendments[0].ops = [{ op: 'uncarry' }];
    expect(run({ lib }).some((f) => /not a restriction/.test(f))).toBe(true);
    const breach = structuredClone(shipped.find((s) => s.doc.mission === 'beit_sahwan_breach') as { file: string; doc: Doc });
    (breach.doc.own ?? [])[0].ops = [{ op: 'reinforce_player', at_seconds: 30, label_key: 'x', units: [{ unit: 'inf_squad', count: 1 }] }];
    expect(run({ files: [breach] }).some((f) => /not a restriction/.test(f))).toBe(true);
  });
  it('refuses an offer that is not in the library nor the mission\'s own', () => {
    const f = bs2();
    f.doc.offers[2] = 'double_pay';
    expect(run({ files: [f] }).some((x) => /double_pay/.test(x))).toBe(true);
  });
  it('refuses a challenge that needs an amendment the mission does not offer', () => {
    const f = bs2();
    f.doc.challenge.amendments = ['no_eyes'];
    expect(run({ files: [f] }).some((x) => /does not offer/.test(x))).toBe(true);
  });
  it('refuses an offer that changes nothing on its mission (Clean hands on a mission with no fail_below)', () => {
    const f = bs2();
    f.doc.offers[1] = 'clean_hands';
    expect(run({ files: [f] }).some((x) => /changes nothing/.test(x))).toBe(true);
  });
  it('refuses a file named for another mission, an unknown mission, and the tutorial', () => {
    const named = bs2();
    named.file = 'data/challenges/beit_sahwan_1_recon.json';
    expect(run({ files: [named] }).some((x) => /but the file is/.test(x))).toBe(true);
    const tut = bs2();
    tut.doc.mission = 'beit_sahwan_0_tutorial';
    tut.file = 'data/challenges/beit_sahwan_0_tutorial.json';
    tut.doc.offers = ['light_order', 'no_medic', 'thin_purse'];
    tut.doc.challenge.amendments = ['light_order'];
    expect(run({ files: [tut] }).some((x) => /produces no ledger key/.test(x))).toBe(true);
  });
  it('refuses a duplicate challenge id, an empty label, and the word "withdrawn" (PA-01)', () => {
    const a = bs2();
    const b = structuredClone(shipped.find((s) => s.doc.mission === 'beit_sahwan_3_clearance') as { file: string; doc: Doc });
    b.doc.challenge.id = a.doc.challenge.id;
    expect(run({ files: [a, b] }).some((x) => /is also/.test(x))).toBe(true);
    const k = bs2();
    k.doc.challenge.label = ' ';
    expect(run({ files: [k] }).some((x) => /no label text/.test(x))).toBe(true);
    const w = bs2();
    w.doc.challenge.blurb = 'Hold until the column is withdrawn.';
    expect(run({ files: [w] }).some((x) => /PA-01/.test(x))).toBe(true);
  });
  // The lead's ruling on PR 1568: Whole Picture needs only the ATGM pair, a secondary of Beit Sahwan I.
  it('objective_done: Whole Picture names hvt_seen, a secondary of its mission, and is clean', () => {
    expect(bs1().doc.challenge.win).toEqual({ objective_done: 'hvt_seen' });
    expect(run({ files: [bs1()] })).toEqual([]);
  });
  it('objective_done: refuses an id the mission does not have, and one of another mission', () => {
    const none = bs1();
    none.doc.challenge.win = { objective_done: 'hvt_sighted' };
    expect(run({ files: [none] })).toEqual(['data/challenges/beit_sahwan_1_recon.json: challenge "whole_picture" needs objective "hvt_sighted", which beit_sahwan_1_recon does not have']);
    const other = bs2();
    const bs3obj = (missions.beit_sahwan_3_clearance as { objectives: { id: string }[] }).objectives.map((o) => o.id);
    const foothold = (missions.beit_sahwan_2_foothold as { objectives: { id: string }[] }).objectives.map((o) => o.id);
    const foreign = bs3obj.find((id) => !foothold.includes(id)) as string;
    other.doc.challenge.win = { ...other.doc.challenge.win, objective_done: foreign };
    expect(run({ files: [other] }).some((x) => /does not have/.test(x))).toBe(true);
  });
  it('objective_done: refuses the primary (a win completes it anyway, so the term would restrict nothing)', () => {
    const f = bs1();
    f.doc.challenge.win = { objective_done: 'picture' };
    expect(run({ files: [f] })).toEqual(['data/challenges/beit_sahwan_1_recon.json: challenge "whole_picture" needs objective "picture", a primary of beit_sahwan_1_recon: objective_done names a secondary']);
  });
  it('refuses an own amendment that shadows a library id or is not offered', () => {
    const breach = structuredClone(shipped.find((s) => s.doc.mission === 'beit_sahwan_breach') as { file: string; doc: Doc });
    (breach.doc.own ?? [])[0].id = 'light_order';
    expect(run({ files: [breach] }).some((x) => /shadows the library/.test(x))).toBe(true);
    const unoffered = structuredClone(shipped.find((s) => s.doc.mission === 'beit_sahwan_breach') as { file: string; doc: Doc });
    unoffered.doc.offers = ['light_order', 'no_medic', 'thin_purse'];
    expect(run({ files: [unoffered] }).some((x) => /is not offered/.test(x))).toBe(true);
  });
});

// PM review of PR 1504 (hand-off 2): the schema's `ratio` allows 1..16 for both terms, so a schema-valid amendment could
// scale the purse x16/1 or the waves x1/16. `restrictionFailure` is the per-operation direction check, for every
// operation of the closed set (the clock refused either way since the lead dropped Tight clock), and the shipped
// catalogue passes it.
describe('restrictionFailure: every operation of the closed set has a written direction', () => {
  const schema = readJson('data/schemas/overlay_ops.schema.json') as { $defs: { op: { oneOf: { properties: { op: { const: string } } }[] } } };
  const ops = schema.$defs.op.oneOf.map((o) => o.properties.op.const).sort();
  const wave = { at_seconds: 60, units: [{ unit: 'sarim_rifles', count: 2 }] };
  const restricting: Record<string, unknown> = {
    scale_resources: { op: 'scale_resources', num: 1, den: 2 },
    scale_waves: { op: 'scale_waves', num: 5, den: 4, skip_tagged: true },
    shift_waves: { op: 'shift_waves', seconds: -15 },
    raise_fail_below: { op: 'raise_fail_below', by: 10 },
    remove_starting: { op: 'remove_starting', unit: 'inf_squad', count: 1 },
    set_intel_start: { op: 'set_intel_start', value: 0 },
    add_wave: { op: 'add_wave', wave },
  };
  const easing: Record<string, unknown> = {
    scale_time_limit: { op: 'scale_time_limit', num: 3, den: 4 },
    scale_resources: { op: 'scale_resources', num: 2, den: 1 },
    scale_waves: { op: 'scale_waves', num: 1, den: 16, skip_tagged: true },
    shift_waves: { op: 'shift_waves', seconds: 30 },
    raise_fail_below: { op: 'raise_fail_below', by: 0 },
    remove_starting: { op: 'remove_starting', unit: 'inf_squad', count: 0 },
    set_intel_start: { op: 'set_intel_start', value: -1 },
    add_wave: { op: 'add_wave', wave: { at_seconds: 60, units: [] } },
    reinforce_player: { op: 'reinforce_player', at_seconds: 90, label_key: 'k', units: [{ unit: 'inf_squad', count: 1 }] },
    uncarry: { op: 'uncarry' },
  };
  it('the table covers the schema: every operation has an easing case, and none is unknown', () => {
    expect(Object.keys(easing).sort()).toEqual(ops);
    for (const op of ops) expect(restrictionFailure(easing[op]), op).not.toBeNull();
    expect(restrictionFailure({ op: 'set_any_path' })).toMatch(/no written direction/);
  });
  it.each(Object.keys(restricting))('%s the restricting way passes', (op) => {
    expect(restrictionFailure(restricting[op])).toBeNull();
  });
  it('a ratio of exactly 1 is not a restriction either way', () => {
    expect(restrictionFailure({ op: 'scale_resources', num: 4, den: 4 })).not.toBeNull();
    expect(restrictionFailure({ op: 'scale_waves', num: 4, den: 4, skip_tagged: true })).not.toBeNull();
  });
  it('the shipped library and every own amendment pass it', () => {
    const all = [...library.amendments, ...shipped.flatMap((s) => s.doc.own ?? [])];
    expect(all.length).toBe(7);
    for (const a of all) for (const op of a.ops) expect(restrictionFailure(op), `${a.id} ${String(op.op)}`).toBeNull();
  });
  it('validate:data refuses a library x16/1 purse, and a clock either way', () => {
    const lib = structuredClone(library);
    lib.amendments[0].ops = [{ op: 'scale_resources', num: 16, den: 1 }];
    expect(run({ lib }).some((f) => /not below 1, so it is not a restriction/.test(f))).toBe(true);
    for (const [num, den] of [[16, 1], [1, 2]]) {
      lib.amendments[0].ops = [{ op: 'scale_time_limit', num, den }];
      expect(run({ lib }).some((f) => /moves the clock, which no amendment does/.test(f))).toBe(true);
    }
  });
});

// Hand-off 3: `add_wave.wave` is mission.schema.json's wave shape by $ref, so a malformed wave in a mission's `own`
// amendment is refused at the schema, before any overlay applies it.
describe('add_wave carries mission.schema.json\'s wave shape', () => {
  const schemaOf = (f: string): object => readJson(`data/schemas/${f}`) as object;
  const Ajv2020 = (AjvModule as unknown as { default?: typeof AjvModule }).default ?? AjvModule;
  const ajv = new (Ajv2020 as unknown as new (o: object) => {
    addSchema: (s: object) => unknown;
    compile: (s: object) => (d: unknown) => boolean;
  })({ allErrors: true, strict: false });
  for (const f of ['common.schema.json', 'mission.schema.json', 'overlay_ops.schema.json', 'amendments.schema.json']) ajv.addSchema(schemaOf(f));
  const validate = ajv.compile(schemaOf('challenge.schema.json'));
  const withWave = (wave: unknown) => {
    const f = structuredClone(shipped.find((s) => s.doc.mission === 'beit_sahwan_breach') as { file: string; doc: Doc });
    (f.doc.own ?? [])[0].ops = [{ op: 'add_wave', wave }];
    return f.doc;
  };
  it('the shipped files pass the schema', () => {
    for (const s of shipped) expect(validate(s.doc), s.file).toBe(true);
  });
  it('objective_done is closed: an objective id string passes; a number, an empty string or a true does not', () => {
    const withWin = (win: unknown): Doc => {
      const f = bs1();
      f.doc.challenge.win = win as Record<string, unknown>;
      return f.doc;
    };
    expect(validate(withWin({ objective_done: 'hvt_seen' }))).toBe(true);
    expect(validate(withWin({ objective_done: 'hvt_seen', lost_at_most: 2 }))).toBe(true);
    expect(validate(withWin({ objective_done: 2 }))).toBe(false);
    expect(validate(withWin({ objective_done: '' }))).toBe(false);
    expect(validate(withWin({ objective_done: true }))).toBe(false);
    expect(validate(withWin({ objective_done_all: true }))).toBe(false);
  });
  it('a wave in the mission shape passes; one with no at_seconds, or a field the mission schema does not know, does not', () => {
    expect(validate(withWave({ at_seconds: 60, units: [{ unit: 'sarim_rifles', count: 2 }] }))).toBe(true);
    expect(validate(withWave({ units: [{ unit: 'sarim_rifles', count: 2 }] }))).toBe(false);
    expect(validate(withWave({ at_seconds: 60, units: [], double_pay: true }))).toBe(false);
  });
});

// GH-2563: an own amendment that scales or shifts waves on a mission it cannot touch changes nothing, so it is refused like
// the other identity offers. The missions are literals; only the one offer's "changes nothing" line is read.
describe('a wave amendment on a mission whose waves it cannot touch is refused as the identity', () => {
  type Wave = { at_seconds: number; to: string; trigger?: string; units: { unit: string; count: number; from: string; tag?: string }[] };
  const withWaves = (waves: Wave[] | undefined): unknown => ({
    id: 'beit_sahwan_1_recon', ledger: { produces: ['x'] }, objectives: [], ...(waves === undefined ? {} : { enemy: { waves } }),
  });
  const offering = (op: Record<string, unknown>) => {
    const s = bs1();
    s.doc.own = [{ id: 'own_waves', label: 'Heavier waves', blurb: 'More of them, sooner.', ops: [op] }];
    s.doc.offers = [...s.doc.offers, 'own_waves'];
    return s;
  };
  const identity = (op: Record<string, unknown>, waves: Wave[] | undefined): string[] =>
    challengeFailures({ library, files: [offering(op)], missions: { ...missions, beit_sahwan_1_recon: withWaves(waves) } })
      .filter((f: string) => f.includes('"own_waves", which changes nothing'));
  const SCALE = { op: 'scale_waves', num: 3, den: 2, skip_tagged: true };
  const SHIFT = { op: 'shift_waves', seconds: -30 };
  const wave = (at: number, units: Wave['units'], trigger?: string): Wave => ({ at_seconds: at, to: 'm', ...(trigger ? { trigger } : {}), units });
  const u = (count: number, tag?: string) => ({ unit: 'militia_cell', count, from: 'e', ...(tag ? { tag } : {}) });

  it('a mission with no waves refuses both', () => {
    expect(identity(SCALE, undefined)).toEqual([
      'data/challenges/beit_sahwan_1_recon.json: offers "own_waves", which changes nothing on beit_sahwan_1_recon: it has no enemy wave',
    ]);
    expect(identity(SHIFT, [])).toEqual([
      'data/challenges/beit_sahwan_1_recon.json: offers "own_waves", which changes nothing on beit_sahwan_1_recon: it has no enemy wave',
    ]);
  });
  it('scale_waves: one untagged wave unit it grows is accepted; waves of tagged units only are refused', () => {
    expect(identity(SCALE, [wave(60, [u(2)])])).toEqual([]);
    expect(identity(SCALE, [wave(60, [u(3, 'hvt')])])).toEqual([
      'data/challenges/beit_sahwan_1_recon.json: offers "own_waves", which changes nothing on beit_sahwan_1_recon: its waves have no untagged body it would add to',
    ]);
  });
  it('scale_waves: a ratio that rounds every untagged entry back to its own count is refused (one body at x5/4 stays one)', () => {
    expect(identity({ ...SCALE, num: 5, den: 4 }, [wave(60, [u(1)])])).toEqual([
      'data/challenges/beit_sahwan_1_recon.json: offers "own_waves", which changes nothing on beit_sahwan_1_recon: its waves have no untagged body it would add to',
    ]);
    expect(identity({ ...SCALE, num: 5, den: 4 }, [wave(60, [u(1), u(1)]), wave(90, [u(2)])])).toEqual([]);
  });
  it('shift_waves: a mission whose only wave is keyed to a trigger refuses it; one untriggered wave accepts it', () => {
    expect(identity(SHIFT, [wave(60, [u(2)], 'gate_opens')])).toEqual([
      'data/challenges/beit_sahwan_1_recon.json: offers "own_waves", which changes nothing on beit_sahwan_1_recon: every wave is keyed to a trigger or already at 0 s',
    ]);
    expect(identity(SHIFT, [wave(60, [u(2)], 'gate_opens'), wave(45, [u(1)])])).toEqual([]);
  });
  it('shift_waves: an untriggered wave already at 0 s cannot come sooner, so it is refused', () => {
    expect(identity(SHIFT, [wave(0, [u(2)])])).toEqual([
      'data/challenges/beit_sahwan_1_recon.json: offers "own_waves", which changes nothing on beit_sahwan_1_recon: every wave is keyed to a trigger or already at 0 s',
    ]);
  });
});

// GH-2563: `identityOn` restates two cases of overlays.ts's applier in plain JS (validate_data.mjs cannot import TypeScript).
// The real applier is the oracle: over a grid of literal wave shapes and the restricting ops, `identityOn` says "changes
// nothing" exactly when `applyOps` returns a mission equal to the one it was given.
describe('identityOn agrees with the applier on the wave ops', () => {
  // 'hvt' adds a tagged unit, '' a unit whose tag is the empty string: the applier tests `tag !== undefined`, so an empty
  // tag is still a tag (and an empty `trigger` still a trigger). The ops are the restricting ones an amendment may carry
  // (num > den, seconds < 0), so the floor of 1 never decides a result here; restrictionFailure refuses the others.
  const units = [[], [1], [2], [1, 1], [1, 'hvt'], [3, 'hvt'], [2, ''], [1, 2, 3], [5]] as const;
  const waveSets: unknown[][] = [[]];
  for (const us of units) {
    const list = us.filter((x) => typeof x === 'number').map((count) => ({ unit: 'militia_cell', count, from: 'e' }));
    const tagged = (us as readonly (number | string)[]).filter((x) => typeof x === 'string').map((tag) => ({ unit: 'militia_cell', count: 1, from: 'e', tag }));
    for (const at of [0, 30]) {
      for (const trigger of [undefined, 'gate', '']) {
        const w = { at_seconds: at, to: 'm', ...(trigger !== undefined ? { trigger } : {}), units: [...list, ...tagged] };
        waveSets.push([w], [w, { at_seconds: 90, to: 'm', trigger: 'late', units: [{ unit: 'militia_cell', count: 1, from: 'e' }] }]);
      }
    }
  }
  const ops = [
    { op: 'scale_waves', num: 3, den: 2, skip_tagged: true },
    { op: 'scale_waves', num: 5, den: 4, skip_tagged: true },
    { op: 'scale_waves', num: 9, den: 8, skip_tagged: true },
    { op: 'scale_waves', num: 2, den: 1, skip_tagged: true },
    { op: 'shift_waves', seconds: -10 },
    { op: 'shift_waves', seconds: -60 },
  ];
  it('on every mission of the grid, for every op', () => {
    let identities = 0;
    let bites = 0;
    for (const waves of waveSets) {
      const m = { id: 'x', objectives: [], ...(waves.length ? { enemy: { waves } } : {}) };
      for (const op of ops) {
        const unchanged = JSON.stringify(applyOps(m as never, [op as never])) === JSON.stringify(m);
        expect(identityOn(m, op) !== null, `${JSON.stringify(op)} on ${JSON.stringify(waves)}`).toBe(unchanged);
        if (unchanged) identities++;
        else bites++;
      }
    }
    // both answers occur, so the agreement is not one-sided
    expect(identities).toBeGreaterThan(20);
    expect(bites).toBeGreaterThan(20);
  });
});
