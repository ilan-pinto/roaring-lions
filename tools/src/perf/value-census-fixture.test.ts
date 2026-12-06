// The value gate's fixture and report (GH-2048): the committed site table against the map it builds, the class table against the
// shipped roster, and the exit decision. No GPU. Literals, not values read back from the code under test.
//
// Falsified (run red, then put back; in the commit message): a site moved one tile into the next ground class; a unit type
// dropped from the class table; the `--gate` exit made 0 on a LOW cell; a missing read counted as a pass.
import { describe, expect, it } from 'vitest';
import { parseMap, units } from '@lions/data';
import { claimedMeshFiles, hasUnitMesh } from '../../../packages/app/src/mesh-catalogue';
import { worldToScreenThree } from '../../../packages/render/src/three/camera';
import {
  ALL_UNIT_TYPES,
  DEFAULT_ROSTER,
  GROUND_CLASSES,
  ISOLATED_GROUNDS,
  PATCH_H,
  PATCH_W,
  SLOTS_PER_PAGE,
  THEMES,
  UNIT_CLASS_OF,
  UNIT_CLASSES,
  fixtureMapJson,
  pagesFor,
  patchCentre,
  siteOf,
} from './value-census-fixture';
import { classSummary, gateArgsRefusal, labelOf, verdictOf, type CellRecord } from './value-census-report';
import { barsFor, type UnitReading } from './value-gate-metrics';

describe('the fixture map', () => {
  it('is five ground patches wide and one page tall for the default roster, and parses for every theme', () => {
    expect(THEMES).toEqual(['arid', 'highland', 'green', 'wetland']);
    expect(ISOLATED_GROUNDS.map((g) => g.symbol)).toEqual(['.', '1', '2', '3', 'r']);
    expect(PATCH_W).toBe(18);
    expect(PATCH_H).toBe(15);
    for (const theme of THEMES) {
      const json = fixtureMapJson(theme, pagesFor(DEFAULT_ROSTER.length));
      const map = parseMap(json);
      expect([map.width, map.height, map.terrain]).toEqual([90, 15, theme]);
    }
  });

  it('every site sits on its own ground class, with every tile within a unit\'s reach of the same symbol', () => {
    const pages = 2;
    const rows = fixtureMapJson('arid', pages).rows;
    ISOLATED_GROUNDS.forEach((g, gi) => {
      for (let page = 0; page < pages; page++) {
        for (let slot = 0; slot < SLOTS_PER_PAGE; slot++) {
          const s = siteOf(gi, page, slot);
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              expect(rows[Math.floor(s.y) + dy][Math.floor(s.x) + dx], `${g.id} page ${page} slot ${slot} (${dx},${dy})`).toBe(g.symbol);
            }
          }
        }
      }
    });
  });

  it('literal sites: the first and last of the first patch, the second ground, the second page', () => {
    expect(siteOf(0, 0, 0)).toEqual({ x: 3.5, y: 3.5 });
    expect(siteOf(0, 0, 19)).toEqual({ x: 15.5, y: 12.5 });
    expect(siteOf(1, 0, 0)).toEqual({ x: 21.5, y: 3.5 });
    expect(siteOf(0, 1, 0)).toEqual({ x: 3.5, y: 18.5 });
    expect(patchCentre(0, 0)).toEqual({ x: 9.5, y: 8 });
    expect(() => siteOf(0, 0, 20)).toThrow(/outside/);
  });

  it.each([
    [1440, 900],
    [1280, 720],
  ])('every site of a page is in the %i x %i viewport at zoom 1, with 70 px to spare, camera on the patch centre', (w, h) => {
    // The renderer's default camera zoom is 1 (`ThreeRenderer.camera`); the page half reads it, this reads the same literal.
    for (let gi = 0; gi < ISOLATED_GROUNDS.length; gi++) {
      for (let page = 0; page < 2; page++) {
        const c = patchCentre(gi, page);
        for (let slot = 0; slot < SLOTS_PER_PAGE; slot++) {
          const s = siteOf(gi, page, slot);
          const p = worldToScreenThree(s.x, s.y, { x: c.x, y: c.y, zoom: 1 }, { width: w, height: h });
          expect(p.x, `ground ${gi} page ${page} slot ${slot} x`).toBeGreaterThan(70);
          expect(p.x, `ground ${gi} page ${page} slot ${slot} x`).toBeLessThan(w - 70);
          expect(p.y, `ground ${gi} page ${page} slot ${slot} y`).toBeGreaterThan(70);
          expect(p.y, `ground ${gi} page ${page} slot ${slot} y`).toBeLessThan(h - 70);
        }
      }
    }
  });

  it('two sites are never closer than three tiles, so no two annuli share ground', () => {
    const seen: [number, number][] = [];
    for (let slot = 0; slot < SLOTS_PER_PAGE; slot++) {
      const s = siteOf(2, 0, slot);
      for (const [x, y] of seen) expect(Math.hypot(s.x - x, s.y - y)).toBeGreaterThanOrEqual(3);
      seen.push([s.x, s.y]);
    }
  });

  it('a roster longer than a page takes another, and the rock class is named as not isolated', () => {
    expect([pagesFor(1), pagesFor(20), pagesFor(21), pagesFor(45)]).toEqual([1, 1, 2, 3]);
    expect(GROUND_CLASSES.filter((g) => g.symbol === null).map((g) => g.id)).toEqual(['rock']);
  });
});

describe('the unit class table', () => {
  it('names only shipped unit types that have a mesh, and every shipped fighting type is in it', () => {
    const shipped = Object.keys(units);
    for (const id of ALL_UNIT_TYPES) {
      expect(shipped, `${id} is a unit type`).toContain(id);
      expect(hasUnitMesh(id), `${id} has a mesh`).toBe(true);
    }
    // Everything else with a mesh is excluded on purpose, and says why: not a fighting type, or an instanced swarm.
    const EXCLUDED = new Set(['civilians', 'wounded_kdf', 'wounded_sarim', 'drone_swarm']);
    for (const id of shipped) if (hasUnitMesh(id) && !EXCLUDED.has(id)) expect(UNIT_CLASS_OF, `${id} is in the class table`).toHaveProperty(id);
    expect(claimedMeshFiles().size).toBeGreaterThan(0);
  });

  it('the default roster is one page, in the table, with a type per class per faction that fields one', () => {
    expect(DEFAULT_ROSTER).toHaveLength(SLOTS_PER_PAGE);
    expect(new Set(DEFAULT_ROSTER).size).toBe(DEFAULT_ROSTER.length);
    for (const id of DEFAULT_ROSTER) expect(UNIT_CLASS_OF).toHaveProperty(id);
    const factionOf = (id: string): string => (units as Record<string, { faction: string }>)[id].faction === 'kdf' ? 'kdf' : 'enemy';
    const have = new Set(DEFAULT_ROSTER.map((id) => `${UNIT_CLASS_OF[id]}|${factionOf(id)}`));
    const field = new Set(ALL_UNIT_TYPES.map((id) => `${UNIT_CLASS_OF[id]}|${factionOf(id)}`));
    for (const k of field) expect(have.has(k), `the default roster has a ${k}`).toBe(true);
    expect([...new Set(UNIT_CLASSES)]).toHaveLength(6);
  });
});

function cell(over: Partial<CellRecord> & { vBody?: number; vTop?: number }): CellRecord {
  const body: UnitReading | null =
    over.body !== undefined
      ? over.body
      : {
          unitPx: 40,
          groundPx: 400,
          yUnit: 0.3,
          yTop: 0.4,
          yGround: 0.5,
          vBody: over.vBody ?? 0.4,
          vTop: over.vTop ?? 0.5,
          sign: -1,
          unitRgb: [0.3, 0.3, 0.3],
          groundRgb: [0.5, 0.5, 0.5],
          deltaE: 12,
        };
  return { theme: 'arid', type: 'inf_squad', cls: 'infantry', faction: 'kdf', ground: 'open', body, shadow: null, ...over };
}

describe('the report: labels, summary and the exit decision', () => {
  it('prints the cell as V_body/V_top, the sign and the label, and a missing read as a missing read', () => {
    const b = barsFor(null);
    expect(labelOf(cell({ vBody: 0.1 }), b, 'body')).toBe('LOW');
    expect(labelOf(cell({ vBody: 0.2 }), b, 'body')).toBe('MID');
    expect(labelOf(cell({ vBody: 0.3 }), b, 'body')).toBe('OK');
    expect(labelOf(cell({ vBody: 0.1, vTop: 0.6 }), b, 'best')).toBe('OK');
    expect(labelOf(cell({ vBody: 0.1, vTop: 0.6 }), b, 'body')).toBe('LOW');
    expect(labelOf(cell({ body: null }), b, 'body')).toBe('none');
    expect(labelOf(undefined, b, 'body')).toBe('n/a');
  });

  it('report-only: exit 0 with a LOW cell and no --gate; 1 with --gate and a bar; 2 for a missing read, gate or not', () => {
    const cells = [cell({ vBody: 0.05 }), cell({ vBody: 0.4, type: 'mbt_lavi', cls: 'tank' })];
    expect(verdictOf(cells, [], { gate: false, bar: null, basis: 'body' }).exit).toBe(0);
    expect(verdictOf(cells, [], { gate: false, bar: 0.15, basis: 'body' }).exit).toBe(0);
    expect(verdictOf(cells, [], { gate: true, bar: 0.15, basis: 'body' }).exit).toBe(1);
    expect(verdictOf(cells, [], { gate: true, bar: 0.04, basis: 'body' }).exit).toBe(0);
    expect(verdictOf([...cells, cell({ body: null })], [], { gate: false, bar: null, basis: 'body' }).exit).toBe(2);
    expect(verdictOf(cells, ['a page error'], { gate: false, bar: null, basis: 'body' }).exit).toBe(2);
    expect(verdictOf([], [], { gate: true, bar: 0.15, basis: 'body' }).exit).toBe(0);
  });

  it('--gate needs an explicit --bar, and a bar must be a fraction', () => {
    expect(gateArgsRefusal(true, null)).toMatch(/explicit --bar/);
    expect(gateArgsRefusal(false, null)).toBeNull();
    expect(gateArgsRefusal(true, 0.15)).toBeNull();
    expect(gateArgsRefusal(false, Number.NaN)).toMatch(/not a fraction/);
  });

  it('a class summary counts the labels and names the lowest cell', () => {
    const cells = [
      cell({ vBody: 0.05, type: 'inf_squad', ground: 'open' }),
      cell({ vBody: 0.2, type: 'at_team', ground: 'road' }),
      cell({ vBody: 0.5, type: 'at_team', ground: 'open' }),
    ];
    const lines = classSummary('arid', cells, barsFor(null), 'body');
    expect(lines[1]).toContain('infantry');
    expect(lines[1]).toContain('2 type(s)');
    expect(lines[1]).toContain('lowest 0.05 (inf_squad on open)');
    expect(lines[1]).toContain('median 0.20');
    expect(lines[1]).toContain('LOW 1, MID 1, OK 1');
  });
});
