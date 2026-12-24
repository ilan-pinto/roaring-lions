/**
 * GH-3175: every rigged unit that is a machine and not men has a fall of its own (`units/machine-fall.ts`), and nobody else.
 *
 * The list is not kept by hand here. It is every type the app loads as a RIGGED mesh (`RIGGED_UNIT_MESHES`: a tank is not
 * one, its death is `mesh-vehicle-death.ts`) whose unit data gives it a role men do not have. A machine added without a fall
 * would be tipped over its own feet like a man, half of it under the ground.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RIGGED_UNIT_MESHES } from '../../packages/app/src/mesh-catalogue';
import { MACHINE_FALLS } from '../../packages/render/src/three/units/machine-fall';

const UNITS = fileURLToPath(new URL('../../data/units/', import.meta.url));

/** The roles of units that are people. A new role is a machine's until it is written here. */
const PEOPLE = new Set(['infantry', 'at_team', 'artillery', 'engineer', 'sniper', 'support', 'aa', 'wounded', 'civilian']);

function roles(): Map<string, string> {
  const out = new Map<string, string>();
  for (const entry of readdirSync(UNITS, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const unit = JSON.parse(readFileSync(`${entry.parentPath}/${entry.name}`, 'utf8')) as { id?: string; role?: string };
    if (unit.id) out.set(unit.id, unit.role ?? '');
  }
  return out;
}

describe('which units fall as machines (GH-3175)', () => {
  it("exactly the rigged units of the catalogue whose role is not a man's", () => {
    const role = roles();
    const rigged = Object.keys(RIGGED_UNIT_MESHES);
    expect(rigged.length).toBeGreaterThan(20);
    const unknown = rigged.filter((id) => !role.has(id));
    expect(unknown).toEqual([]);
    const machines = rigged.filter((id) => !PEOPLE.has(role.get(id) ?? '')).sort();
    expect(machines).toEqual(Object.keys(MACHINE_FALLS).sort());
    expect(machines).toContain('ugv_recon_dog');
  });
});
