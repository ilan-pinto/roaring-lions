// GH-3184: whoever a medic team can take is drawn as himself in their hands. The renderer does that from a row for his figure
// (`OWN_FIGURES`); one without a row goes down standing and turns into the KDF soldier of the medics' own file. So every figure a
// unit JSON can turn into a casualty has its row, or is that soldier.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RIGGED_UNIT_MESHES } from '../../packages/app/src/mesh-catalogue';
import { OWN_FIGURES, ownFigureOf } from '../../packages/render/src/three/units/own-casualty';

const UNITS = fileURLToPath(new URL('../../data/units', import.meta.url));
const SOLDIER = 'wounded_kdf';

/** Every type `hull.wounds` makes of somebody, over the unit files. */
function casualties(): string[] {
  const out = new Set<string>();
  for (const f of readdirSync(UNITS, { recursive: true, encoding: 'utf8' }).filter((n) => n.endsWith('.json'))) {
    const type = (JSON.parse(readFileSync(path.join(UNITS, f), 'utf8')) as { hull?: { wounds?: { type?: string } } }).hull?.wounds?.type;
    if (type !== undefined) out.add(type);
  }
  return [...out].sort();
}

/** The figures of `types` nobody has laid out: no row, and not the soldier. */
function without(types: readonly string[], rows: Readonly<Record<string, unknown>>): string[] {
  return types.filter((t) => t !== SOLDIER).flatMap((t) => (RIGGED_UNIT_MESHES[t]?.files ?? [`${t}: no mesh`]).filter((f) => !(ownFigureOf(f) in rows)));
}

describe('every casualty has a way to lie in the medics\' hands (GH-3184)', () => {
  it('reads the three kinds of casualty there are', () => {
    expect(casualties()).toEqual(['civilians', 'wounded_kdf', 'wounded_sarim']);
  });

  it('each figure but the soldier has its row', () => {
    expect(without(casualties(), OWN_FIGURES)).toEqual([]);
  });

  it('control: a figure whose row is missing is named, and so is a new kind of casualty', () => {
    const rest = Object.fromEntries(Object.entries(OWN_FIGURES).filter(([name]) => name !== 'farm_worker'));
    expect(without(casualties(), rest)).toEqual(['civilians/farm_worker.glb']);
    expect(without(['inf_squad'], OWN_FIGURES)).toEqual(['inf_squad.glb']);
  });

  it('knows a figure by the address a build gives its file', () => {
    expect(ownFigureOf('/assets/civilian_child-Bx3_k9Qz.glb')).toBe('civilian_child');
    expect(ownFigureOf('https://x.example/assets/meshes/wounded_sarim.glb?v=2')).toBe('wounded_sarim');
    expect(ownFigureOf('/assets/civilian_childhood.glb')).toBe('civilian_childhood.glb');
  });
});
