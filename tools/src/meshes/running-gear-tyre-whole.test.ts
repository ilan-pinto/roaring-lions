/**
 * GH-3101: the WHOLE tyre rolls.
 *
 * The running-gear pass tags a face as a wheel's only when all three corners lie in the wheel's side-view disc AND its sideways
 * slab (`zIn`..`zOut`, plus `SLAB_MARGIN_M`). A tyre wider than the slab is turned only where it sits inside it: the part outside
 * stands still while the rest rolls. The Shoded jeep was cut that way: its recipe slab started at the rubber's inner edge
 * (0.833 m) while the tyre, texture-painted as one, runs 0.13 m further in (to about 0.70 m), and that inner strip is labelled
 * `hull`, not `rubber`, so nothing else catches it. The pass tags by GEOMETRY and not by label, so the fix is the slab, not a relabel.
 *
 * The oracle is the SHIPPED art file (`art/meshes/vehicles/<id>.glb`, source of record), read with the tags the pass wrote, and the
 * tyre's own surface: vertices on the tread, 0.98 to 1.003 of the wheel's radius from its axle in side view, on the wheel's side.
 * Inboard of the lowest tagged tread vertex, over 0.20 m, a tyre with its whole width tagged has (almost) no tread vertex left
 * untagged. Measured on the eight wheeled models before the fix: seven read 0 to 13 per wheel (body that happens to sit on the
 * radius), the jeep read 106, 48, 111 and 57. The limit sits between them.
 *
 * Thin readings, said plainly: the gun truck's tyre is low-poly (as few as 1 to 8 tagged tread vertices a wheel), so for it this oracle
 * can only catch a large strip. The recipe's own inboard edge is the cross-check there.
 *
 * `rocket_battery` is exempt BY NAME with its reason: its recipe slab runs from the centreline to the outer edge (0 to 1.0 m,
 * `overlapOk`), so no inboard strip can fall outside it, and its tread radius is not where the recipe's axle puts it (two of its
 * six wheels have no tread vertex at 0.98R at all, which would make this oracle read vacuously). The exemption has a demotion
 * assertion: if the model ever gets a narrower slab, this test says so.
 */
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { RG_EXTRAS_KEY, RG_SPIN_VEHICLES, RG_TRACK_VEHICLES, RG_WHEEL_ATTR, type RgExtras } from './running-gear-contract';
import { RUNNING_GEAR_RECIPES } from './running-gear-recipes';

const ART = path.join(fileURLToPath(new URL('../../../', import.meta.url)), 'art', 'meshes', 'vehicles');

/** The wheeled models: every spinning vehicle that has no track (the Namer's road wheels turn inside a track). */
const WHEELED = RG_SPIN_VEHICLES.filter((id) => !RG_TRACK_VEHICLES.includes(id)).filter((id) => id !== 'spg_cluster' && id !== 'spg_long_range' && id !== 'veh_ambulance');
/** Named exemptions, with the reason above. */
const EXEMPT: Record<string, string> = { rocket_battery: 'recipe slab runs from the centreline: nothing can be inboard of it' };
const LIMIT = 25;
const BAND_LO = 0.98;
const BAND_HI = 1.003;
const WINDOW_M = 0.2;

export interface TyreRead {
  readonly wheel: number;
  readonly side: string;
  /** Tread vertices inboard of the lowest tagged one, within WINDOW_M, that no wheel turns. */
  readonly untaggedInboard: number;
  readonly tagged: number;
}

export async function readTyres(id: string): Promise<TyreRead[]> {
  const doc = await new NodeIO().registerExtensions(ALL_EXTENSIONS).read(path.join(ART, `${id}.glb`));
  const ex = doc.getRoot().listScenes()[0].getExtras()[RG_EXTRAS_KEY] as unknown as RgExtras | undefined;
  if (!ex) throw new Error(`${id}: no ${RG_EXTRAS_KEY} extras`);
  const meshes = doc.getRoot().listNodes().filter((n) => n.getName().startsWith('hull_') && n.getMesh());
  return ex.wheels.map((w, k) => {
    const s = w.side === 'r' ? 1 : -1;
    const pts: { z: number; on: boolean }[] = [];
    for (const n of meshes) {
      const prim = n.getMesh()?.listPrimitives()[0];
      const pos = prim?.getAttribute('POSITION')?.getArray();
      if (!prim || !pos) continue;
      const tags = prim.getAttribute(RG_WHEEL_ATTR)?.getArray();
      for (let v = 0; v < pos.length / 3; v++) {
        const z = pos[v * 3 + 2] * s;
        if (z <= 0) continue;
        const r = Math.hypot(pos[v * 3] - w.centre[0], pos[v * 3 + 1] - w.centre[1]);
        if (r < BAND_LO * w.radius || r > BAND_HI * w.radius) continue;
        pts.push({ z, on: (tags?.[v] ?? 0) > 0 });
      }
    }
    const on = pts.filter((p) => p.on);
    const lo = on.length ? Math.min(...on.map((p) => p.z)) : Infinity;
    const untaggedInboard = pts.filter((p) => !p.on && p.z < lo && p.z >= lo - WINDOW_M).length;
    return { wheel: k + 1, side: w.side, untaggedInboard, tagged: on.length };
  });
}

describe('GH-3101: the whole tyre rolls', () => {
  it('names the eight wheeled models (not vacuous: the list is read from the contract)', () => {
    expect([...WHEELED].sort()).toEqual(['aa_remetz', 'apc_eitan', 'apc_kipod', 'gun_truck', 'jeep_shoded', 'rocket_battery', 'scout_shachaf', 'technical']);
    for (const id of WHEELED) expect(RUNNING_GEAR_RECIPES[id], id).toBeDefined();
  });

  for (const id of WHEELED.filter((i) => !(i in EXEMPT))) {
    it(`${id}: no tyre has an untagged inboard strip (the limit is ${LIMIT} tread vertices a wheel)`, async () => {
      const reads = await readTyres(id);
      expect(reads.length).toBeGreaterThan(0);
      for (const r of reads) {
        expect(r.tagged, `${id} wheel ${r.wheel}: the oracle saw too few tagged tread vertices (a low-poly tyre has a handful), so it would pass vacuously`).toBeGreaterThan(0);
        expect(r.untaggedInboard, `${id} wheel ${r.wheel} (${r.side}): tread vertices inboard of the turning part that stand still`).toBeLessThan(LIMIT);
      }
    }, 30_000);
  }

  it('the rocket battery exemption holds: its slab still starts at the centreline', () => {
    for (const w of RUNNING_GEAR_RECIPES.rocket_battery.wheels) expect(w.zIn, 'a narrower slab ends the exemption: delete it').toBe(0);
  });
});
