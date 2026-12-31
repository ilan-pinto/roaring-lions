// GH-3293 (GH-1360 S5c): the body rules validate:data holds a unit file to, and the two literals the validator mirrors.
import { describe, expect, it } from 'vitest';
import { FOOT_RADIUS_MAX, FOOT_ROLES, footprintFailures } from '../validate_footprint.mjs';
import { INFANTRY_SPACING } from '../../packages/sim/src/formation';
import { units } from '@lions/data';
import { unitTypeFromJson, type UnitTypeJson } from '../../packages/sim/src/sim';

type Json = Record<string, unknown>;
const circle = (r: number): Json => ({ half_length_tiles: r, half_width_tiles: r });
const squad = (mobility: Json, patch: Json = {}): Json => ({ id: 'u', role: 'infantry', mobility: { speed_tiles_s: 1, ...mobility }, ...patch });
const fails = (u: Json): string[] => footprintFailures(u, 'u.json');

describe('validate_footprint (GH-3293)', () => {
  it('F1: a ground unit with no footprint is refused; an aircraft needs none', () => {
    expect(fails(squad({}))).toEqual([expect.stringMatching(/^u\.json: u is a ground unit with no "mobility\.footprint"/)]);
    expect(fails(squad({}, { role: 'mbt' }))).toEqual([expect.stringMatching(/ground unit with no "mobility\.footprint"/)]);
    expect(fails(squad({ domain: 'air' }))).toEqual([]);
    expect(fails(squad({ domain: 'ground' }))).toHaveLength(1);
    expect(fails(squad({ footprint: circle(0.45) }))).toEqual([]);
  });
  it('F2: a foot body is a circle; a hull may be a capsule, and may sit off its centre', () => {
    const capsule = { half_length_tiles: 0.45, half_width_tiles: 0.3 };
    expect(fails(squad({ footprint: capsule }))).toEqual([expect.stringMatching(/is on foot and its "mobility\.footprint" is not a circle/)]);
    expect(fails(squad({ footprint: { ...circle(0.4), centre_along_tiles: 0.1 } }))).toEqual([expect.stringMatching(/is not a circle/)]);
    expect(fails(squad({ footprint: { half_length_tiles: 1.03, half_width_tiles: 0.57, centre_along_tiles: -0.22 } }, { role: 'mbt' }))).toEqual([]);
    // "On foot" is the sim's own reading: the authored `wheeled` where there is one, else the role.
    expect(fails(squad({ footprint: capsule, wheeled: true }))).toEqual([]);
    expect(fails(squad({ footprint: capsule, wheeled: false }, { role: 'mbt' }))).toHaveLength(1);
  });
  it('F3: a circle wider than half the infantry spacing is refused, on foot or on wheels', () => {
    expect(fails(squad({ footprint: circle(0.5) }))).toEqual([]);
    expect(fails(squad({ footprint: circle(0.55) }))).toEqual([expect.stringMatching(/is a circle of radius 0\.55, above 0\.5 \(half the infantry spacing\)/)]);
    expect(fails(squad({ footprint: circle(0.55) }, { role: 'technical' }))).toHaveLength(1);
    // A hull that happens to be wider than long is the sim loader's to refuse, not this rule's.
    expect(fails(squad({ footprint: { half_length_tiles: 0.9, half_width_tiles: 0.6 } }, { role: 'mbt' }))).toEqual([]);
  });
  it('the two mirrored literals are the sim\'s', () => {
    expect(FOOT_RADIUS_MAX).toBe(INFANTRY_SPACING / 2);
    // The sim keeps its FOOT_ROLES private, so the mirror is pinned by what it does: "on foot" here is the loaded type's `wheeled`,
    // for the mirror's own roles, every role a shipped unit has, and none.
    const roles = new Set<string | undefined>([...FOOT_ROLES, ...Object.values(units as Record<string, UnitTypeJson>).map((u) => u.role), undefined]);
    expect(roles.size).toBeGreaterThan(12);
    for (const role of roles) {
      const u: UnitTypeJson = { id: 'r', ...(role === undefined ? {} : { role }), hull: { hp: 10, armor: { front: 1, side: 1, rear: 1 } }, mobility: { speed_tiles_s: 1 }, sensors: { optics: 1, sight_tiles: 1, signature: 1 } };
      const capsule = fails({ ...u, mobility: { ...u.mobility, footprint: { half_length_tiles: 0.45, half_width_tiles: 0.3 } } });
      expect(capsule.length === 1, String(role)).toBe(!unitTypeFromJson(u).wheeled);
    }
  });
});
