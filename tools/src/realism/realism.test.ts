// The realism checks (factory design §9.7, step 12). REPORT ONLY. Literal fixtures for the readers and the verdict;
// then the shipped skills and data, with the design's own falsification ("scale one emitter to half its munition's
// table value and show the blast-realism check go red").
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ANCHORS,
  CLASS_ROWS,
  COLUMN_RANGE_ROWS,
  MANUAL_SKILLS,
  FOOT_ROLES,
  MUNITIONS_TABLE_HEADER,
  UNIT_COLUMNS,
  anchor,
  applyExceptions,
  cellOf,
  explosionRows,
  formatRealism,
  infantryRows,
  numberCell,
  quoteProblems,
  recordProblems,
  registerProblems,
  tableAfter,
  tableAfterEmptyFirst,
  vehicleRows,
  verdict,
  type Bound,
  type Exception,
  type MunitionClass,
  type Register,
  type Row,
  type Ruling,
  type UnitDoc,
} from './realism';
import { emitterFireTiles } from './emitter-fire';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');
const emitter = (id: string) => JSON.parse(read(`data/vfx/${id}.json`)) as ReturnType<Parameters<typeof emitterFireTiles>[1]>;

describe('the readers fail closed', () => {
  it('a cell is read only when it is strictly numeric', () => {
    expect(numberCell('6.86')).toEqual([6.86, 6.86]);
    expect(numberCell('**6.1 / 6.5**')).toEqual([6.1, 6.5]);
    expect(numberCell('~4.0')).toEqual([4, 4]);
    expect(numberCell('7.6 / 7.1')).toEqual([7.1, 7.6]);
    for (const prose of ['11.7 fwd / 14.6 rev', '3.6 / 2.3 (much larger if it penetrates)', 'n/s', '60 %', '~1.5 (estimate, 1-2)', '']) expect(numberCell(prose), prose).toBeNull();
  });

  it('a table is found by its exact header, a cell by row and column, and each miss names itself', () => {
    const md = ['text', '| Item | W | Fireball D (m) |', '|---|---|---|', '| A | 1 | 2 / 3 |', '| B | 2 | about 4 |', '', '| other |'].join('\n');
    const t = tableAfter(md, 'Item | W | Fireball D (m)');
    expect(t?.rows.length).toBe(2);
    expect(cellOf(t, 'A', 'Fireball D (m)')).toEqual({ value: [2, 3] });
    expect(cellOf(t, 'B', 'Fireball D (m)')).toEqual({ reason: 'cell "about 4" is not strictly numeric' });
    expect(cellOf(t, 'C', 'Fireball D (m)')).toEqual({ reason: 'row "C" not found' });
    expect(cellOf(t, 'A', 'Crater')).toEqual({ reason: 'column "Crater" not found' });
    expect(cellOf(tableAfter(md, 'Nope'), 'A', 'W')).toEqual({ reason: 'table not found' });
  });

  it('an anchor is one exact pattern: a reworded line is not read', () => {
    expect(anchor('- **Pivot rate:** 15–40°/s (estimate).', ANCHORS.pivot_deg_s)).toEqual([15, 40]);
    expect(anchor('- **Pivot rate:** about 15 to 40 degrees a second.', ANCHORS.pivot_deg_s)).toBeNull();
    expect(anchor('Pivot rate: 15–40°/s', ANCHORS.pivot_deg_s)).toBeNull();
  });
});

describe('the verdict', () => {
  it('in range within the tool band either side, out beyond it, and exactly at the edge is in', () => {
    expect(verdict(1.0, [1, 1])).toBe('in-range');
    expect(verdict(1.25, [1, 1])).toBe('in-range');
    expect(verdict(1.26, [1, 1])).toBe('out-of-range');
    expect(verdict(0.75, [1, 1])).toBe('in-range');
    expect(verdict(0.74, [1, 1])).toBe('out-of-range');
    expect(verdict(5, [1, 4], 0)).toBe('out-of-range');
    expect(verdict(4, [1, 4], 0)).toBe('in-range');
  });
});

describe('explosion rows, literal fixture', () => {
  const md = ['| Item | W (kg TNT) | Fireball D (m) | Dense column (m) [est.] |', '|---|---|---|---|', '| 155 mm M107 | 6.86 | 6.1 / 6.5 | 19 |'].join('\n');
  const table = tableAfter(md, MUNITIONS_TABLE_HEADER);
  const art = (f: number): Record<string, MunitionClass> => ({ heavy_artillery: { fireball_f: f, reference_splash_tiles: 2.4, dust: { column_tiles: 4 } } });

  it('the shipped 155 row reads in range; HALVED it reads out of range (the design falsification)', () => {
    const [fb] = explosionRows(table, art(0.5), 3);
    expect(fb).toMatchObject({ check: 'fireball radius', status: 'in-range', real: [3.05, 3.25] });
    expect(fb.game).toBeCloseTo(3.6, 6);
    const [half] = explosionRows(table, art(0.25), 3);
    expect(half).toMatchObject({ check: 'fireball radius', status: 'out-of-range' });
    expect(half.game).toBeCloseTo(1.8, 6);
  });

  it('a class with no fireball is not in data; one with no row, or an unknown class, is manual', () => {
    const rows = explosionRows(table, { heavy_artillery: { reference_splash_tiles: 2.4, dust: { column_tiles: 4 } }, demolition: {}, brand_new: {} }, 3);
    expect(rows.map((r) => [r.subject, r.check, r.status])).toEqual([
      ['munitions.json heavy_artillery', 'fireball radius', 'not-in-data'],
      ['munitions.json heavy_artillery', 'dense dust column height', 'out-of-range'],
      ['munitions.json demolition', 'fireball and dust', 'manual'],
      ['munitions.json brand_new', 'fireball radius', 'manual'],
    ]);
  });

  it('with no tile size, nothing is converted and nothing reads in range', () => {
    expect(explosionRows(table, art(0.5), null).map((r) => r.status)).toEqual(['not-in-data', 'not-in-data']);
  });
});

describe('a class drawn from an emitter, literal fixture (GH-3288)', () => {
  const md = ['| Item | W (kg TNT) | Fireball D (m) | Dense column (m) [est.] |', '|---|---|---|---|', '| 40 mm HE, M406 | 0.043 | 1.12 / 1.16 | 3.5 |'].join('\n');
  const table = tableAfter(md, MUNITIONS_TABLE_HEADER);
  const classes: Record<string, MunitionClass> = { grenade: { blast_from: 'emitter', fireball_f: 9, reference_splash_tiles: 1 } };
  const fireball = (emitterFire?: Record<string, number>) => explosionRows(table, classes, 3, {}, emitterFire)[0];

  it('reads what the emitter draws, never fireball_f', () => {
    expect(fireball({ grenade: 0.5 })).toMatchObject({ game: 1.5, real: [0.56, 0.58], status: 'out-of-range' });
  });

  it('with no drawn size for it, says so rather than falling back to fireball_f', () => {
    expect(fireball()).toMatchObject({ game: null, status: 'manual' });
    expect(fireball().note).toContain('EMITTER_LANDINGS');
  });
});

describe('the dense-column range, literal fixture', () => {
  const md = ['| Item | W (kg TNT) | Fireball D (m) | Dense column (m) [est.] |', '|---|---|---|---|', '| 155 mm M107 | 6.86 | 6.1 / 6.5 | 19 |', '| 40 mm HE, M406 | 0.043 | 1.12 / 1.16 | 6 |'].join('\n');
  const table = tableAfter(md, MUNITIONS_TABLE_HEADER);
  const classes = (col155: number): Record<string, MunitionClass> => ({ heavy_artillery: { dust: { column_tiles: col155 } }, grenade: { dust: { column_tiles: 0.8 } } });
  const dust = (rows: ReturnType<typeof explosionRows>, cls: string) => rows.find((r) => r.subject === `munitions.json ${cls}` && r.check === 'dense dust column height');

  it('the range applies to its own row only, and the band widens it like any other', () => {
    const rows = explosionRows(table, classes(4), 3, { '155 mm M107': [10, 30] });
    expect(dust(rows, 'heavy_artillery')).toMatchObject({ game: 12, real: [10, 30], status: 'in-range' });
    expect(dust(rows, 'heavy_artillery')?.note).toContain('in range from 7.5 m');
    expect(dust(rows, 'grenade')).toMatchObject({ real: [6, 6], status: 'out-of-range' });
    expect(dust(explosionRows(table, classes(2.4), 3, { '155 mm M107': [10, 30] }), 'heavy_artillery')?.status).toBe('out-of-range');
  });

  it('with no range read, the row keeps the [est.] point and reads out of range', () => {
    expect(dust(explosionRows(table, classes(4), 3), 'heavy_artillery')).toMatchObject({ game: 12, real: [19, 19], status: 'out-of-range' });
  });

  it('the anchor is one exact pattern, across the line break the skill wraps it with', () => {
    expect(anchor('for a 155, the fast central fraction\nreaches roughly 10-30 m within 1-2 s and falls back', ANCHORS.dense_column_155_m)).toEqual([10, 30]);
    expect(anchor('for a 155 the column reaches 10-30 m', ANCHORS.dense_column_155_m)).toBeNull();
  });
});

describe('vehicle and infantry rows, literal fixture', () => {
  const skill = [
    '- **Acceleration:** an MBT does 0–32 km/h in 7–9 s, about 1.2 m/s², or 0.4 tiles/s².',
    '- **Pivot rate:** 15–40°/s (estimate; no measured military figure exists).',
    '| | Merkava 4 | D9R |',
    '|---|---|---|',
    '| Road / cross-country km/h | 64 / 55 | 11.7 fwd / 14.6 rev |',
  ].join('\n');
  const tank: UnitDoc = { id: 'mbt_lavi', role: 'mbt', mobility: { footprint: {}, speed_tiles_s: 1.1, turn_rate_deg_s: 60 } };
  const truck: UnitDoc = { id: 'jeep_shoded', role: 'apc', mobility: { footprint: {}, gear: 'wheels', turn_rate_deg_s: 160 } };

  it('tracked vehicles only get the pivot check; a wheeled one does not', () => {
    const rows = vehicleRows(skill, [tank, truck], 3).filter((r) => r.check === 'pivot rate (tracked)');
    expect(rows.map((r) => [r.subject, r.status])).toEqual([['mbt_lavi', 'out-of-range']]);
  });

  it('speed is a ratio, never a verdict, and a prose cell is manual', () => {
    const rows = vehicleRows(skill, [tank, { id: 'dozer_d9', role: 'engineer', mobility: { footprint: {}, speed_tiles_s: 0.6 } }], 3).filter((r) => r.check.startsWith('speed'));
    expect(rows.find((r) => r.subject === 'mbt_lavi')).toMatchObject({ status: 'compressed', real: [55, 64] });
    expect(rows.find((r) => r.subject === 'dozer_d9')).toMatchObject({ status: 'manual', note: 'cell "11.7 fwd / 14.6 rev" is not strictly numeric' });
  });

  it('with the pivot line reworded, every pivot row is manual', () => {
    const rows = vehicleRows(skill.replace('**Pivot rate:**', '**Pivot:**'), [tank], 3).filter((r) => r.check === 'pivot rate (tracked)');
    expect(rows.map((r) => r.status)).toEqual(['manual']);
  });

  it('soldiers are checked between march and sprint; the air, a robot and a casualty are not soldiers', () => {
    const inf = ['- Road-march pace: 30 in at 106 steps/min, about 1.35 m/s while moving, 4.0 km/h with halts.', '- A 30 m sprint takes 6.2 s unloaded and 8.2 s with 21.6 kg.'].join('\n');
    const units: UnitDoc[] = [
      { id: 'sq', role: 'infantry', mobility: { speed_tiles_s: 0.9 } },
      { id: 'fast', role: 'infantry', mobility: { speed_tiles_s: 1.9 } },
      { id: 'pm', role: 'support', mobility: { speed_tiles_s: 2.8, domain: 'air' } },
      { id: 'dog', role: 'drone', mobility: { speed_tiles_s: 1.3, wheeled: false } },
      { id: 'hurt', role: 'wounded', mobility: { speed_tiles_s: 0.12, wheeled: false } },
      { id: 'manpad', role: 'aa', mobility: { speed_tiles_s: 0.75, wheeled: false } },
      { id: 'truck', role: 'aa', mobility: { speed_tiles_s: 2 } },
    ];
    const rows = infantryRows(inf, units, 3).filter((r) => r.check.startsWith('moving pace'));
    expect(rows.map((r) => [r.subject, r.status])).toEqual([
      ['fast', 'out-of-range'],
      ['manpad', 'in-range'],
      ['sq', 'in-range'],
    ]);
    expect(rows[0].real?.[1]).toBeCloseTo(30 / 6.2, 6);
  });
});

describe('the shipped skills and data', () => {
  const munitions = JSON.parse(read('data/vfx/munitions.json')) as { classes: Record<string, MunitionClass> };
  const vskill = read('.claude/skills/vehicle-movement/SKILL.md');
  const iskill = read('.claude/skills/infantry-movement/SKILL.md');
  const table = tableAfter(read('.claude/skills/explosion-physics/references/munitions-table.md'), MUNITIONS_TABLE_HEADER);

  it('every anchor is found in the shipped skills, and the tile is 3 m', () => {
    expect(anchor(vskill, ANCHORS.tile_m)).toEqual([3]);
    expect(anchor(vskill, ANCHORS.pivot_deg_s)).toEqual([15, 40]);
    expect(anchor(vskill, ANCHORS.accel_tiles_s2)).toEqual([0.4]);
    expect(anchor(iskill, ANCHORS.march_m_s)).toEqual([1.35]);
    expect(anchor(iskill, ANCHORS.sprint_30m_s)).toEqual([6.2, 8.2]);
    expect(anchor(read('.claude/skills/explosion-physics/references/physics.md'), ANCHORS.dense_column_155_m)).toEqual([10, 30]);
    for (const row of Object.values(COLUMN_RANGE_ROWS)) expect(table?.rows.some((r) => r[0] === row), row).toBe(true);
  });

  it('every class in munitions.json is named in CLASS_ROWS, and every named row is in the table', () => {
    expect(Object.keys(munitions.classes).sort()).toEqual(Object.keys(CLASS_ROWS).sort());
    for (const row of Object.values(CLASS_ROWS)) if (row) expect(table?.rows.some((r) => r[0] === row), row).toBe(true);
  });

  it('the 155 and the mortar bomb fireballs both read in range (the mortar was about 1.5x until GH-3292)', () => {
    const rows = explosionRows(table, munitions.classes, 3, {}, emitterFireTiles(munitions.classes, emitter));
    const fb = (cls: string) => rows.find((r) => r.subject === `munitions.json ${cls}` && r.check === 'fireball radius');
    expect(fb('heavy_artillery')?.status).toBe('in-range');
    expect(fb('mortar')?.status).toBe('in-range');
  });

  // GH-3275's approved sizes (GH-3292): grenade 0.72 m, mortar bomb 1.26 m, air strike kept at 4.12 m, against a 40 mm
  // round, an 82 mm bomb and a Mk 82.
  it('the emitter-drawn fireballs read the drawn sizes (GH-3288)', () => {
    const rows = explosionRows(table, munitions.classes, 3, {}, emitterFireTiles(munitions.classes, emitter));
    const fb = (cls: string) => rows.find((r) => r.subject === `munitions.json ${cls}` && r.check === 'fireball radius')!;
    for (const [cls, metres, times, status] of [
      ['grenade', 0.719, 1.26, 'in-range'],
      ['mortar', 1.257, 1.03, 'in-range'],
      ['air_strike', 4.12, 0.55, 'out-of-range'],
      ['direct_he', 1.611, 0.85, 'in-range'],
    ] as const) {
      const { game, real } = fb(cls);
      expect(game, cls).toBeCloseTo(metres, 2);
      expect(game! / ((real![0] + real![1]) / 2), cls).toBeCloseTo(times, 2);
      expect(fb(cls).status, cls).toBe(status);
    }
    expect(fb('grenade').source).toContain('row "40 mm HE, M406"');
    expect(table?.rows.some((r) => r[0] === 'M67 grenade')).toBe(true);
  });

  // GH-3275's table: grenade 1.51 m, mortar bomb 1.82 m, air strike 4.12 m, against a 40 mm round, an 82 mm bomb and a Mk 82.
  it('the emitter-drawn fireballs read the drawn sizes (GH-3288)', () => {
    const rows = explosionRows(table, munitions.classes, 3, {}, emitterFireTiles(munitions.classes, emitter));
    const fb = (cls: string) => rows.find((r) => r.subject === `munitions.json ${cls}` && r.check === 'fireball radius')!;
    for (const [cls, metres, times, status] of [
      ['grenade', 1.507, 2.64, 'out-of-range'],
      ['mortar', 1.82, 1.49, 'out-of-range'],
      ['air_strike', 4.12, 0.55, 'out-of-range'],
      ['direct_he', 1.611, 0.85, 'in-range'],
    ] as const) {
      const { game, real } = fb(cls);
      expect(game, cls).toBeCloseTo(metres, 2);
      expect(game! / ((real![0] + real![1]) / 2), cls).toBeCloseTo(times, 2);
      expect(fb(cls).status, cls).toBe(status);
    }
    expect(fb('grenade').source).toContain('row "40 mm HE, M406"');
    expect(table?.rows.some((r) => r[0] === 'M67 grenade')).toBe(true);
  });

  it('every unit and column the vehicle map names exists', () => {
    const t = tableAfterEmptyFirst(vskill, 'Merkava 4');
    const ids = new Set(readdirSync(join(ROOT, 'data/units'), { withFileTypes: true }).filter((d) => d.isDirectory()).flatMap((d) => readdirSync(join(ROOT, 'data/units', d.name)).map((f) => f.replace(/\.json$/, ''))));
    for (const [id, col] of Object.entries(UNIT_COLUMNS)) {
      expect(ids.has(id), id).toBe(true);
      expect(t?.header.includes(col), col).toBe(true);
    }
  });

  it("FOOT_ROLES is the sim's", () => {
    const sim = read('packages/sim/src/sim.ts');
    const m = /const FOOT_ROLES = new Set\(\[([^\]]*)\]\)/.exec(sim);
    expect(m?.[1].split(',').map((s) => s.trim().replace(/'/g, ''))).toEqual(FOOT_ROLES);
  });

  it('cli.ts writes nothing but --out', () => {
    const cli = read('tools/src/realism/cli.ts');
    expect([...cli.matchAll(/writeFileSync\(/g)].length).toBe(1);
    expect(cli).toContain('if (out) writeFileSync(out, text);');
  });
});

// --- the exceptions register (exceptions.json) ---------------------------------------------------------------------------
// Literal fixtures only: the oracle never reads the register or the data it judges.

const RULING: Ruling = { issue: 'GH-1', by: 'the lead', date: '2026-12-01', summary: 'approved', records: [{ issue: 'GH-1', comment_at: '2026-12-01T07:26:17Z', excerpt: 'F2 sets the dust column' }] };
const exc = (over: Partial<Exception> = {}): Exception => ({
  id: 'X1',
  skill: 'explosion-physics',
  check: 'dense dust column height',
  subject: 'munitions.json tank_gun',
  ruled: { value: 5.4, unit: 'm', as_shipped: 'tank_gun dust.column_tiles 1.8' },
  ruling: RULING,
  reason: 'stacking',
  ...over,
});
const row = (over: Partial<Row> = {}): Row => ({
  skill: 'explosion-physics',
  check: 'dense dust column height',
  subject: 'munitions.json tank_gun',
  game: 5.4,
  real: [11, 11],
  unit: 'm',
  source: 'munitions-table.md',
  status: 'out-of-range',
  ...over,
});

describe('the exceptions register, literal fixture', () => {
  it('a ruled row that still ships the ruled value reads exception, with its numbers kept', () => {
    const { rows, unmatched } = applyExceptions([row()], [exc()]);
    expect(rows[0].status).toBe('exception');
    expect(rows[0].game).toBe(5.4);
    expect(rows[0].real).toEqual([11, 11]);
    expect(rows[0].note).toContain('X1, ruled 2026-12-01 (GH-1)');
    expect(unmatched).toEqual([]);
  });

  it('the value is pinned: a moved number lapses the ruling and the row reads as before', () => {
    for (const game of [5.5, 3.6, null]) {
      const { rows } = applyExceptions([row({ game })], [exc()]);
      expect(rows[0].status, String(game)).toBe('out-of-range');
      expect(rows[0].note, String(game)).toContain('X1 lapsed: ruled at 5.4 m');
    }
    expect(applyExceptions([row({ unit: 'km' })], [exc()]).rows[0].status).toBe('out-of-range');
  });

  it('a match is the whole row: another subject, check or skill with the same value is untouched', () => {
    const others = [row({ subject: 'munitions.json direct_he' }), row({ check: 'fireball radius' }), row({ skill: 'vehicle-movement' })];
    const { rows, unmatched } = applyExceptions(others, [exc()]);
    expect(rows.map((r) => r.status)).toEqual(['out-of-range', 'out-of-range', 'out-of-range']);
    expect(rows.every((r) => r.note === undefined)).toBe(true);
    expect(unmatched.map((e) => e.id)).toEqual(['X1']);
  });

  it('an exception never lands on a row that is not out of range', () => {
    for (const status of ['in-range', 'compressed', 'manual'] as const) {
      const { rows } = applyExceptions([row({ status })], [exc()]);
      expect(rows[0].status, status).toBe(status);
      expect(rows[0].note, status).toContain('X1 not applied');
    }
  });

  it('the report counts ruled rows apart from in range, and lists waiting rulings and bounds', () => {
    const text = formatRealism(applyExceptions([row(), row({ subject: 'b', status: 'in-range' })], [exc()]).rows, {
      awaiting: [exc({ id: 'X2', awaits: 'its class' })],
      bounds: [{ id: 'B1', ruling: RULING, text: 'dust alpha at most 0.55', source: { file: 'f', quote: 'q' } }],
    });
    expect(text).toContain('2 rows: 1 in range, 0 out of range, 1 by ruling,');
    expect(text).toContain('| 5.4 m | 11 m | 0.49x | exception |');
    expect(text).toContain('- X2 (GH-1, ruled 2026-12-01): dense dust column height, munitions.json tank_gun, ruled at 5.4 m. Waits for: its class.');
    expect(text).toContain('- B1 (GH-1, ruled 2026-12-01): dust alpha at most 0.55');
  });

  it('a malformed register names each problem', () => {
    const good: Register = { exceptions: [exc()], bounds: [{ id: 'B1', ruling: RULING, text: 't', source: { file: 'f', quote: 'q' } }] };
    expect(registerProblems(good)).toEqual([]);
    const bad = (e: Partial<Exception>) => registerProblems({ ...good, exceptions: [exc(e)] });
    expect(bad({ subject: '' }).join()).toContain('never a check alone');
    expect(bad({ ruled: { value: Number.NaN, unit: 'm', as_shipped: 'x' } }).join()).toContain('ruled must pin the value');
    expect(bad({ ruling: { ...RULING, issue: '#1930' } }).join()).toContain('GH-NNN');
    expect(bad({ ruling: { ...RULING, date: '1 Dec' } }).join()).toContain('YYYY-MM-DD');
    expect(bad({ ruling: { ...RULING, summary: '' } }).join()).toContain('ruling.summary must say');
    expect(bad({ ruling: { ...RULING, records: [] } }).join()).toContain('ruling.records must point');
    expect(bad({ ruling: { ...RULING, records: [{ ...RULING.records[0], comment_at: '2026-12-01' }] } }).join()).toContain('records[0] needs');
    expect(bad({ ruling: { ...RULING, records: [{ ...RULING.records[0], excerpt: '' }] } }).join()).toContain('records[0] needs');
    expect(bad({ ruling: { ...RULING, quote: { text: '', file: 'f' } } }).join()).toContain('ruling.quote, when present');
    expect(bad({ reason: ' ' }).join()).toContain('reason must say');
    expect(bad({ awaits: '' }).join()).toContain('awaits, when present');
    expect(registerProblems({ ...good, exceptions: [exc(), exc({ id: 'X2' })] }).join()).toContain('a second exception for the same row');
    expect(registerProblems({ ...good, exceptions: [exc(), exc({ subject: 'other' })] }).join()).toContain('"X1" is used twice');
    expect(registerProblems({ ...good, bounds: [{ ...good.bounds[0], source: { file: 'f', quote: '' } }] }).join()).toContain('source, when present, must name');
    const noSource: Bound = { id: 'B2', ruling: { ...RULING, records: [{ ...RULING.records[0], excerpt: 'the limits are raised' }] }, text: 't' };
    expect(registerProblems({ ...good, bounds: [noSource] }).join()).toContain("a record's excerpt must state the cap's numbers");
    const withCap: Bound = { ...noSource, ruling: { ...RULING, records: [{ ...RULING.records[0], excerpt: 'about 7.7% at 2 s' }] } };
    expect(registerProblems({ ...good, bounds: [withCap] })).toEqual([]);
    expect(quoteProblems({ exceptions: [], bounds: [withCap] }, () => null)).toEqual([]);
    expect(registerProblems({ exceptions: [] })).toEqual(['"bounds" must be an array']);
    expect(registerProblems(null)).toEqual(['the register is not an object']);
  });
});

describe('ruling provenance, literal fixture', () => {
  const reg = (ruling = RULING): Register => ({ exceptions: [exc({ ruling })], bounds: [{ id: 'B1', ruling: RULING, text: 't', source: { file: 'spec.md', quote: 'Hit dust peaks at alpha 0.55.' } }] });
  const comments = new Map([['GH-1', [{ created_at: '2026-12-01T07:26:17Z', body: 'The lead ruling: F2 sets the dust column at 1.8 tiles.' }]]]);

  it('a record is found by its exact comment and its excerpt verbatim', () => {
    expect(recordProblems(reg(), comments)).toEqual([]);
    expect(recordProblems(reg({ ...RULING, records: [{ ...RULING.records[0], excerpt: 'F2 sets the dust column at 2.4' }] }), comments)).toEqual(['X1: the GH-1 comment at 2026-12-01T07:26:17Z does not contain "F2 sets the dust column at 2.4"']);
    expect(recordProblems(reg({ ...RULING, records: [{ ...RULING.records[0], comment_at: '2026-12-01T07:26:18Z' }] }), comments)).toEqual(['X1: GH-1 has no comment at 2026-12-01T07:26:18Z']);
    expect(recordProblems(reg(), new Map())).toEqual(["X1: GH-1's comments were not read", "B1: GH-1's comments were not read"]);
  });

  it("a quote of the lead's words must be in its file verbatim, and so must a bound's cap", () => {
    const files: Record<string, string> = { 'spec.md': 'Hit dust peaks at alpha 0.55. Approve as proposed.' };
    const readFile = (f: string) => files[f] ?? null;
    expect(quoteProblems(reg(), readFile)).toEqual([]);
    expect(quoteProblems(reg({ ...RULING, quote: { text: 'Approve as proposed', file: 'spec.md' } }), readFile)).toEqual([]);
    expect(quoteProblems(reg({ ...RULING, quote: { text: 'Approved as proposed', file: 'spec.md' } }), readFile)).toEqual(['X1: spec.md does not contain the lead\'s quote "Approved as proposed"']);
    expect(quoteProblems(reg({ ...RULING, quote: { text: 'Approve as proposed', file: 'chat.md' } }), readFile)).toEqual(['X1: ruling.quote cites chat.md, which does not exist']);
    expect(quoteProblems(reg(), () => 'Hit dust peaks at alpha 0.60.')).toEqual(['B1: spec.md does not contain "Hit dust peaks at alpha 0.55."']);
  });
});

describe('the shipped register', () => {
  const register = JSON.parse(read('tools/src/realism/exceptions.json')) as Register;
  const munitions = JSON.parse(read('data/vfx/munitions.json')) as { classes: Record<string, MunitionClass> };
  const vskill = read('.claude/skills/vehicle-movement/SKILL.md');
  const units: UnitDoc[] = readdirSync(join(ROOT, 'data/units'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .flatMap((d) => readdirSync(join(ROOT, 'data/units', d.name)).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(read(`data/units/${d.name}/${f}`)) as UnitDoc));
  const rows: Row[] = [
    ...explosionRows(tableAfter(read('.claude/skills/explosion-physics/references/munitions-table.md'), MUNITIONS_TABLE_HEADER), munitions.classes, 3, {}, emitterFireTiles(munitions.classes, emitter)),
    ...vehicleRows(vskill, units, 3),
    ...infantryRows(read('.claude/skills/infantry-movement/SKILL.md'), units, 3),
    ...MANUAL_SKILLS,
  ];
  const applied = applyExceptions(rows, register.exceptions);

  it('the air strike coverage caps are GH-1962 (the lead, 1 Dec); GH-1197 keeps every other class', () => {
    const air = register.bounds.find((b) => b.id === 'GH-1962 air strike dust coverage');
    expect(air?.ruling.records.map((r) => r.excerpt)).toContain('**1 s 8.0%, 2 s 8.0%, 4 s 3.4%** of the screen with dust alpha over 0.3');
    expect(air?.text).toContain('at most 8.0% of the screen at 1 s, 8.0% at 2 s and 3.4% at 4 s');
    expect(air?.ruling.records.map((r) => r.comment_at)).toContain('2026-12-02T09:13:44Z');
    expect(register.bounds.find((b) => b.id === 'GH-1197 keep the fight visible: dust coverage')?.text).toContain('superseded by GH-1962');
  });

  it('is well formed, and seeds GH-1930 F2 at 1.8 tiles (5.4 m)', () => {
    expect(registerProblems(register)).toEqual([]);
    const f2 = register.exceptions.find((e) => e.id === 'GH-1930 F2');
    expect(f2?.ruled).toEqual({ value: 5.4, unit: 'm', as_shipped: 'tank_gun dust.column_tiles 1.8' });
  });

  // GH-3275: the lead kept the air strike's fireball at about half a Mk 82's. Mutation: the entry's value moved off 4.120377.
  it("the air strike's kept fireball reads as GH-3275's exception, numbers shown", () => {
    const row = applied.rows.find((r) => r.subject === 'munitions.json air_strike' && r.check === 'fireball radius');
    expect(row?.status).toBe('exception');
    expect(row?.game).toBeCloseTo(4.12, 2);
    expect(row?.note).toContain('(GH-3275)');
  });

  it('every exception either matches a shipped row or says why none exists, never both', () => {
    for (const e of register.exceptions) {
      const matched = !applied.unmatched.includes(e);
      if (e.awaits !== undefined) expect(matched, `${e.id}: its row now exists, so delete its "awaits"`).toBe(false);
      else expect(matched, `${e.id}: no shipped row matches it, and it names nothing it waits for`).toBe(true);
    }
  });

  it('every live exception reads as one: none has lapsed or landed on a row that is not out of range', () => {
    for (const r of applied.rows) expect(r.note ?? '', r.subject).not.toMatch(/ lapsed: | not applied: /);
    const live = register.exceptions.filter((e) => e.awaits === undefined).length;
    expect(applied.rows.filter((r) => r.status === 'exception').length).toBe(live);
  });

  it("every quote of the lead and every bound's cap is in its cited file word for word", () => {
    const readFile = (f: string) => {
      try {
        return read(f);
      } catch {
        return null;
      }
    };
    expect(quoteProblems(register, readFile)).toEqual([]);
    expect(register.bounds.filter((b) => b.source).length).toBeGreaterThan(0);
  });
});
