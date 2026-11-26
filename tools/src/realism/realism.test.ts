// The realism checks (factory design §9.7, step 12). REPORT ONLY. Literal fixtures for the readers and the verdict;
// then the shipped skills and data, with the design's own falsification ("scale one emitter to half its munition's
// table value and show the blast-realism check go red").
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ANCHORS,
  CLASS_ROWS,
  FOOT_ROLES,
  MUNITIONS_TABLE_HEADER,
  UNIT_COLUMNS,
  anchor,
  cellOf,
  explosionRows,
  infantryRows,
  numberCell,
  tableAfter,
  tableAfterEmptyFirst,
  vehicleRows,
  verdict,
  type MunitionClass,
  type UnitDoc,
} from './realism';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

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
  });

  it('every class in munitions.json is named in CLASS_ROWS, and every named row is in the table', () => {
    expect(Object.keys(munitions.classes).sort()).toEqual(Object.keys(CLASS_ROWS).sort());
    for (const row of Object.values(CLASS_ROWS)) if (row) expect(table?.rows.some((r) => r[0] === row), row).toBe(true);
  });

  it('the 155 fireball reads in range and the mortar fireball out (the skill calls it about 1.4x generous)', () => {
    const rows = explosionRows(table, munitions.classes, 3);
    const fb = (cls: string) => rows.find((r) => r.subject === `munitions.json ${cls}` && r.check === 'fireball radius');
    expect(fb('heavy_artillery')?.status).toBe('in-range');
    expect(fb('mortar')?.status).toBe('out-of-range');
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
