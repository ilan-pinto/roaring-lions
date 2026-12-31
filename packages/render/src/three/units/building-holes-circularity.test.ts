/**
 * GH-1947, the lead on RL Old Mac's sheets (1 Dec 2026): "no round cuts, search for real photos on how it should look". The
 * photographs (explosion-physics §7.6.1, S74-S79) show every opening made of straight runs and corners: a wall breach steps
 * course by course, a slab hole is a notched polygon, and none is as compact as a square. So no class may draw a near-circular
 * outline, on any seed.
 *
 * The measure is the isoperimetric quotient Q = 4 pi A / P^2 of the OPENING (the discard), sampled in the hole's own plane:
 * a circle is 1, a square 0.785, a 2:1 ellipse 0.84. The bar, from the photographs (§7.6.1), is Q < 0.70: less compact than a
 * square or any smooth oval up to about 3:1. The opening is measured with the bars switched off: a reinforced slab's bars are
 * left across it, and their gaps would add perimeter that is not the outline.
 */
import { describe, expect, it } from 'vitest';
import { MUNITIONS } from '../munitions';
import type { MunitionClassId } from '../munitions';
import { addHole, holeBasis, holeSpecOf, type Hole } from './building-holes';
import { holeAt } from './building-holes-shapes';

/** The bar: §7.6.1. */
const Q_MAX = 0.7;
const SEEDS = Array.from({ length: 24 }, (_, i) => 37 + i * 157);
const GRID = 120;

/** Marching squares on a binary mask, midpoint interpolation: the outline's length in cells. */
function perimeterCells(m: Uint8Array, n: number): number {
  const at = (i: number, j: number): number => (i < 0 || j < 0 || i >= n || j >= n ? 0 : m[j * n + i]);
  let p = 0;
  for (let j = -1; j < n; j++) {
    for (let i = -1; i < n; i++) {
      const c = at(i, j) + at(i + 1, j) + at(i + 1, j + 1) + at(i, j + 1);
      if (c === 1 || c === 3) p += Math.SQRT1_2;
      else if (c === 2) p += at(i, j) === at(i + 1, j + 1) ? 2 * Math.SQRT1_2 : 1;
    }
  }
  return p;
}

/** The sampling grid's four turns. Marching squares draws every edge at 0, 45 or 90 degrees, so it overstates an oblique
 *  edge (by 5.5% averaged over directions); averaged over these turns the overstatement is the same for every shape, a
 *  polygon or a curve, and that one factor (`KAPPA`, read on a literal disc) is divided out. */
const TURNS = [0, Math.PI / 8, Math.PI / 4, (3 * Math.PI) / 8];

/** The mask of `inside(x, y)` over [-r, r]^2, the grid turned by `a`; its perimeter in cells and its area in cells. */
function sample(inside: (x: number, y: number) => boolean, r: number, a: number): { p: number; area: number } {
  const c = Math.cos(a);
  const s = Math.sin(a);
  const m = new Uint8Array(GRID * GRID);
  let area = 0;
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) {
      const u = (((i + 0.5) / GRID) * 2 - 1) * r;
      const v = (((j + 0.5) / GRID) * 2 - 1) * r;
      const hit = inside(c * u - s * v, s * u + c * v) ? 1 : 0;
      m[j * GRID + i] = hit;
      area += hit;
    }
  }
  return { p: perimeterCells(m, GRID), area };
}

/** The averaged perimeter of a literal disc over its true length, in cells. */
const KAPPA = (() => {
  const r = 0.8;
  let pSum = 0;
  for (const a of TURNS) pSum += sample((x, y) => x * x + y * y < r * r, 1, a).p;
  return pSum / TURNS.length / (2 * Math.PI * r * (GRID / 2));
})();

/** Q and the area (cells) of `inside(x, y)` over [-r, r]^2. */
function measure(inside: (x: number, y: number) => boolean, r: number): { q: number; area: number } {
  let pSum = 0;
  let aSum = 0;
  for (const a of TURNS) {
    const s = sample(inside, r, a);
    pSum += s.p;
    aSum += s.area;
  }
  const p = pSum / TURNS.length / KAPPA;
  const area = aSum / TURNS.length;
  return { q: p > 0 ? (4 * Math.PI * area) / (p * p) : 0, area };
}

/** A hole's opening as an `inside(x, y)` in its own plane. */
function openingOf(h: Hole): (x: number, y: number) => boolean {
  const { t, b } = holeBasis(h.axis);
  return (x, y) => {
    const l = holeAt(h, [h.c[0] + x * t[0] + y * b[0], h.c[1] + x * t[1] + y * b[1], h.c[2] + x * t[2] + y * b[2]]);
    // The sill's rubble (a tank's breach) is inside the outline: it lies IN the opening.
    return l.cut > 0.5 || l.rubble > 0.5;
  };
}

/** Every class row that cuts an opening (a `pitted` hole cuts none), at its authored axis. */
const OPENING_CLASSES = (Object.keys(MUNITIONS.classes) as MunitionClassId[]).filter((cls) => {
  const hole = MUNITIONS.classes[cls]?.hole;
  return hole !== undefined && hole.shape !== 'pitted';
});

function holeOf(cls: MunitionClassId, seed: number): Hole {
  const row = MUNITIONS.classes[cls]?.hole;
  if (row === undefined) throw new Error(`${cls} has no hole row`);
  const axis: [number, number, number] = row.axis === 'roof' ? [0, 1, 0] : [1, 0, 0];
  return addHole([], { c: [10, 2, 10], axis, seed, spec: { ...holeSpecOf(row), rebar: false } })[0];
}

describe('the measure (literals, so it is not the code under test)', { timeout: 60_000 }, () => {
  it('reads a disc at 1, a square at 0.785, a smooth 2:1 oval at 0.84, and a course-stepped breach under the bar', () => {
    expect(Math.abs(measure((x, y) => x * x + y * y < 0.5, 1).q - 1)).toBeLessThan(0.03);
    expect(Math.abs(measure((x, y) => Math.abs(x) < 0.6 && Math.abs(y) < 0.6, 1).q - Math.PI / 4)).toBeLessThan(0.03);
    expect(Math.abs(measure((x, y) => (x / 0.9) ** 2 + (y / 0.45) ** 2 < 1, 1).q - 0.841)).toBeLessThan(0.03);
    // A smooth 2.5:1 oval (0.745) is still over the bar: only a sliver of an oval would pass, never a disc.
    expect(measure((x, y) => (x / 0.9) ** 2 + (y / 0.36) ** 2 < 1, 1).q).toBeGreaterThan(Q_MAX);
    // Five courses, each a different width: the brick breach of S77 in outline.
    const widths = [0.35, 0.55, 0.7, 0.5, 0.3];
    const stairs = (x: number, y: number): boolean => {
      const k = Math.floor((y + 0.75) / 0.3);
      return k >= 0 && k < 5 && Math.abs(x) < widths[k];
    };
    expect(measure(stairs, 1).q).toBeLessThan(Q_MAX);
  });
});

describe('GH-1947: no class draws a round opening (Q < 0.70 on every seed, explosion-physics §7.6.1)', { timeout: 60_000 }, () => {
  it('there are classes to measure: every class that cuts an opening, wall and roof', () => {
    expect(OPENING_CLASSES.length).toBeGreaterThanOrEqual(5);
    const axes = new Set(OPENING_CLASSES.map((c) => MUNITIONS.classes[c]?.hole?.axis));
    expect([...axes].sort()).toEqual(['roof', 'wall']);
  });

  // The plaster flakes round an opening (7.6.1, S78) are no ring either: the patch they and the opening cover, bars off.
  const SPALL_CLASSES = OPENING_CLASSES.filter((c) => (MUNITIONS.classes[c]?.hole?.spall_tiles ?? 0) > 0);
  for (const cls of SPALL_CLASSES) {
    it(`${cls}: every seed's plaster-flake patch is less compact than a square`, () => {
      const qs: number[] = [];
      for (const seed of SEEDS) {
        const h = holeOf(cls, seed);
        const { t, b } = holeBasis(h.axis);
        const patch = (x: number, y: number): boolean => {
          const l = holeAt(h, [h.c[0] + x * t[0] + y * b[0], h.c[1] + x * t[1] + y * b[1], h.c[2] + x * t[2] + y * b[2]]);
          return l.spall > 0.5 || l.cut > 0.5;
        };
        const { q, area } = measure(patch, 1.4 * Math.max(h.spall, 2.4 * Math.max(h.hw, h.hh)));
        expect(area, `${cls} seed ${seed}`).toBeGreaterThan(GRID * GRID * 0.02);
        qs.push(q);
      }
      expect(Math.max(...qs), `${cls}: Q per seed ${qs.map((q) => q.toFixed(2)).join(' ')}`).toBeLessThan(Q_MAX);
    });
  }

  // GH-3031: a charge kind's own opening (`charge_hole`) is no class row, so the sweep above never sees it.
  for (const [kind, row] of Object.entries(MUNITIONS.charge_hole ?? {})) {
    it(`the ${kind} charge's own opening: every seed is less compact than a square`, () => {
      const qs: number[] = [];
      for (const seed of SEEDS) {
        const h = addHole([], { c: [10, 2, 10], axis: [1, 0, 0], seed, spec: { ...holeSpecOf(row), rebar: false } })[0];
        const { q, area } = measure(openingOf(h), 2.6 * Math.max(h.hw, h.hh));
        expect(area, `${kind} seed ${seed} cuts an opening`).toBeGreaterThan(GRID * GRID * 0.02);
        qs.push(q);
      }
      expect(Math.max(...qs), `${kind}: Q per seed ${qs.map((q) => q.toFixed(2)).join(' ')}`).toBeLessThan(Q_MAX);
    });
  }
  it('there is a charge opening to measure (the breach)', () => {
    expect(Object.keys(MUNITIONS.charge_hole ?? {})).toContain('breach');
  });

  for (const cls of OPENING_CLASSES) {
    it(`${cls}: every seed's opening is less compact than a square`, () => {
      const qs: number[] = [];
      for (const seed of SEEDS) {
        const h = holeOf(cls, seed);
        const { q, area } = measure(openingOf(h), 2.6 * Math.max(h.hw, h.hh));
        // A real opening, not an empty mask (an empty one has no perimeter and would read 0).
        expect(area, `${cls} seed ${seed} cuts an opening`).toBeGreaterThan(GRID * GRID * 0.02);
        qs.push(q);
      }
      const worst = Math.max(...qs);
      expect(worst, `${cls}: Q per seed ${qs.map((q) => q.toFixed(2)).join(' ')}`).toBeLessThan(Q_MAX);
    });
  }
});
