/**
 * GH-3088: every shipped weapon is on one of the three steps a hit on a building is drawn at
 * (`structure_hits` in `data/vfx/munitions.json`), and the steps are sized by the cube-root rule.
 *
 * Oracles are literals: the weapon list is read off the unit JSON the sim loads, the step names and the three
 * sizes are typed here, never read back from `munitions.ts`'s own arithmetic.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MUNITIONS, structureHitScale, structureHitStepOf, type MunitionsTable } from './munitions';

const UNITS_DIR = new URL('../../../../data/units/', import.meta.url);

/** Every distinct weapon id on the roster, with the `type` it is authored under. */
function rosterWeaponTypes(): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (dir: URL): void => {
    for (const ent of readdirSync(dir, { withFileTypes: true })) {
      if (ent.isDirectory()) walk(new URL(`${ent.name}/`, dir));
      else if (ent.name.endsWith('.json')) {
        const u = JSON.parse(readFileSync(new URL(ent.name, dir), 'utf8')) as { weapons?: { id: string; type: string }[] };
        for (const w of u.weapons ?? []) out.set(w.id, w.type);
      }
    }
  };
  walk(UNITS_DIR);
  return out;
}

/** The weapon classes whose direct round throws masonry from the hit face (`HIT_FACE_CLASSES`, GH-1197 P3), as authored `type`s. */
const EXPLOSIVE_DIRECT = ['apfsds', 'autocannon', 'atgm', 'rpg', 'heat', 'he'];
/** The classes that carry no explosive at all. */
const NO_EXPLOSIVE = ['small_arms', 'hmg', 'directed_energy'];

describe('every shipped weapon is on a step (GH-3088)', () => {
  const roster = rosterWeaponTypes();

  it('the roster is the 38 weapons the table was written against (a guard against an empty walk)', () => {
    expect(roster.size).toBe(38);
  });

  it('no shipped weapon is missing from `structure_hits.weapons`, and none is listed that does not ship', () => {
    const listed = Object.keys(MUNITIONS.structure_hits.weapons).sort();
    const missing = [...roster.keys()].filter((id) => structureHitStepOf(id) === null);
    expect(missing).toEqual([]);
    expect(listed).toEqual([...roster.keys()].sort());
  });

  it('an explosive direct round is on a step that throws a burst, and a round with no explosive on the one that does not', () => {
    for (const [id, type] of roster) {
      const step = structureHitStepOf(id);
      if (step === null) continue; // reported by the test above
      if (EXPLOSIVE_DIRECT.includes(type)) expect(step.burst, `${id} (${type})`).toBe(true);
      if (NO_EXPLOSIVE.includes(type)) expect(step.burst, `${id} (${type})`).toBe(false);
    }
  });

  it('the named weapons sit where the lead reads them: a rifle, a 30 mm gun, a Kornet and the 120 mm', () => {
    const at = (id: string): string | undefined => (MUNITIONS.structure_hits.weapons as Record<string, string>)[id];
    expect(at('rifles')).toBe('small_arms');
    expect(at('pkm')).toBe('small_arms');
    expect(at('cannon_30')).toBe('light_he');
    expect(at('chain_gun_30')).toBe('light_he');
    expect(at('zu23_twin')).toBe('light_he');
    expect(at('gl_40')).toBe('light_he');
    expect(at('bomblet_dive')).toBe('light_he'); // GH-3298: a 0.5-tile grenade, though it arrives on a drone
    expect(at('kornet')).toBe('warhead');
    expect(at('gun_120')).toBe('warhead');
    expect(at('howitzer_155')).toBe('warhead');
  });
});

describe('the steps are sized by the cube-root rule (GH-3088)', () => {
  it('a step that throws no burst scales to 0, the warhead is the reference (1), a 30 mm round (0.03 kg against 1.3 kg) is 0.2847', () => {
    expect(structureHitScale(MUNITIONS.structure_hits.steps.small_arms)).toBe(0);
    expect(structureHitScale(MUNITIONS.structure_hits.steps.warhead)).toBe(1);
    // literal: (0.03 / 1.3) ** (1 / 3) = 0.28470
    expect(structureHitScale(MUNITIONS.structure_hits.steps.light_he)).toBeCloseTo(0.2847, 4);
  });

  it('the sizes and how well each is known are the ones written down (a change here is a decision, not a tidy-up)', () => {
    const s = MUNITIONS.structure_hits.steps;
    expect([s.small_arms.w_kg_tnt, s.small_arms.basis]).toEqual([0, 'none']);
    expect([s.light_he.w_kg_tnt, s.light_he.basis, s.light_he.burst_min_ticks]).toEqual([0.03, 'estimate', 10]);
    expect([s.warhead.w_kg_tnt, s.warhead.basis]).toEqual([1.3, 'derived']);
  });

  it('a table whose warhead is a thousandth the size draws the same step as a thousand times smaller across (cbrt, not linear)', () => {
    const t = JSON.parse(JSON.stringify(MUNITIONS)) as MunitionsTable;
    t.structure_hits.steps.light_he.w_kg_tnt = t.structure_hits.steps.warhead.w_kg_tnt / 1000;
    expect(structureHitScale(t.structure_hits.steps.light_he, t)).toBeCloseTo(0.1, 6);
  });

  it('every small-arms step carries the puff the renderer draws at the face', () => {
    expect(MUNITIONS.structure_hits.steps.small_arms.puff).toEqual({ radius_px: 9, life_frames: 30 });
  });
});
