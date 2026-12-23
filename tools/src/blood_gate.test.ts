// GH-3103: no civilian type can ever bleed, over the WHOLE unit catalogue.
//
// The oracle is the unit data (`faction` in data/units/**.json, read straight off disk, not through the code under test) and the mesh
// catalogue's own faction column. The gate is `bloodAllowed`. Three claims, each with its own failing input in the commit message:
//   1. every unit the DATA calls a civilian is refused on every side, at every strength;
//   2. the data and the catalogue agree: a unit the data calls a civilian must be `civilian` in the catalogue (the gate keys on the
//      catalogue, so a civilian entered there as `kdf` would bleed on side 0 or 1 -- this is the claim that catches that mistake);
//   3. not vacuous: the soldiers ARE allowed (every rigged soldier type, both sides), and there is at least one civilian to refuse.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RIGGED_UNIT_MESHES } from '../../packages/app/src/mesh-catalogue';
import { bloodAllowed, type BloodStrength } from '../../packages/render/src/three/units/blood-gate';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const UNITS = path.join(HERE, '..', '..', 'data', 'units');

interface UnitFile {
  id: string;
  faction?: string;
  hull?: { wounds?: { type?: string } };
}

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.name.endsWith('.json')) out.push(p);
  }
  return out;
}

const units: UnitFile[] = walk(UNITS).map((f) => JSON.parse(readFileSync(f, 'utf8')) as UnitFile);
const byId = new Map(units.map((u) => [u.id, u]));
const STRENGTHS: readonly BloodStrength[] = [0, 1, 2];
const SIDES = [0, 1, 2, 3];

/** A unit the data calls a civilian, or whose wound type is one (a wounded civilian is a civilian). */
const civilianIds = new Set<string>();
for (const u of units) {
  if (u.faction === 'civilian') civilianIds.add(u.id);
  const w = u.hull?.wounds?.type;
  if (w !== undefined && byId.get(w)?.faction === 'civilian') civilianIds.add(u.id);
}

const factionInCatalogue = (id: string): string | undefined => RIGGED_UNIT_MESHES[id]?.faction;

describe('no civilian type can ever bleed', () => {
  it('has civilians to refuse (not vacuous), and the data has more than one unit type', () => {
    expect(civilianIds.size).toBeGreaterThan(0);
    expect(units.length).toBeGreaterThan(40);
  });

  it('refuses every data-civilian on every side at every strength, whatever the catalogue says', () => {
    for (const id of civilianIds) {
      for (const strength of STRENGTHS) {
        for (const side of SIDES) {
          // Through the catalogue's faction (what the renderer reads)...
          expect(bloodAllowed(strength, factionInCatalogue(id), side), `${id} side ${side} strength ${strength}`).toBe(false);
        }
      }
    }
  });

  it('the data and the catalogue agree: every data-civilian is `civilian` there, and no soldier is', () => {
    for (const id of civilianIds) {
      const c = RIGGED_UNIT_MESHES[id];
      if (c !== undefined) expect(c.faction, `${id}: the data says civilian`).toBe('civilian');
    }
    for (const [id, entry] of Object.entries(RIGGED_UNIT_MESHES)) {
      if (entry.faction === 'civilian') expect(civilianIds.has(id), `${id}: the catalogue says civilian`).toBe(true);
    }
  });

  it('is not vacuous the other way: every rigged soldier type bleeds on its own side at strength 1 and 2', () => {
    let soldiers = 0;
    for (const [id, entry] of Object.entries(RIGGED_UNIT_MESHES)) {
      if (civilianIds.has(id)) continue;
      soldiers += 1;
      const side = entry.faction === 'enemy' ? 1 : 0;
      for (const strength of [1, 2] as const) expect(bloodAllowed(strength, entry.faction, side), `${id}`).toBe(true);
      expect(bloodAllowed(0, entry.faction, side), `${id} off`).toBe(false);
    }
    expect(soldiers).toBeGreaterThan(10);
  });

  it('side 2 never bleeds even for a soldier type, and an unknown faction is not a soldier', () => {
    expect(bloodAllowed(2, 'kdf', 2)).toBe(false);
    expect(bloodAllowed(2, 'enemy', 2)).toBe(false);
    expect(bloodAllowed(2, undefined, 0)).toBe(false);
    expect(bloodAllowed(2, 'civilian', 0)).toBe(false);
  });
});
