/**
 * The team-mark contract (L3, GH-943): what `mark-pass.ts` writes into a vehicle GLB and what the runtime,
 * the gates and the tests read back. Dependency-free for the reason `kit-contract.ts` gives.
 *
 * The mark is NOT a texture. It is a pair of boxes in the vehicle's own mesh-local frame (a roof recognition
 * panel and a band on each flank of the turret), tested in the fragment shader against the fragment's OBJECT
 * space position and normal (`packages/render/src/three/units/team-mask.ts`). Its edges are straight lines in
 * that frame and cannot follow a UV seam; it costs no texture memory; and because the test is on the mesh-local
 * position it turns with the turret (the turret meshes hang off `turret_pivot`).
 *
 * Pipeline position: export -> rescale -> running-gear -> MARK -> kit -> wreck -> damage -> encode. It writes
 * material and scene extras only, so the order is not load-bearing for geometry; it sits before the kit so the
 * measurement (`tools/vehicles/lavi_mark.py`) reads the host meshes alone.
 */

/** The MATERIAL extras key the shader reads (`GLTFLoader` hands extras over as `userData`). */
export const MARK_EXTRAS_KEY = 'rl_team_mark';

/** The SCENE extras key marking a file as already run through the pass (the pass refuses a marked file). */
export const MARK_SCENE_KEY = 'rl_team_mark_pass';

export const MARK_VERSION = 1;

/**
 * Which vehicles have a mark recipe, and so MUST carry one (`validate:meshes` refuses a roster id without it).
 * The first three are one hull and one bake (`tools/vehicles/lavi_mark.py`, `MARKS`), each with its own boxes; the carriers are
 * three Meshy hulls with a weapon station. `kit` is the kit source whose pinned UVs the shader excludes; the two Lavi variants
 * have no kit and exclude nothing.
 */
export const MARK_RECIPES: Readonly<Record<string, { readonly script: string; readonly kit: string | null; readonly keepNormal?: true }>> = {
  mbt_lavi: { script: 'tools/vehicles/lavi_mark.py', kit: 'art/parts/kit/mbt_lavi.glb' },
  mbt_lavi_camo: { script: 'tools/vehicles/lavi_mark.py', kit: null },
  officer_armour: { script: 'tools/vehicles/lavi_mark.py', kit: null },
  // GH-943 batch 3, the KDF carriers: a Meshy hull with its remote weapon station, each with the pins its own kit source declares.
  // `keepNormal`: their shipped normal map carries real baked detail (track links, wheel hubs, ribs: 30-37% of texels tilt
  // past 0.05, mean tilt 0.20-0.25) and GLTFLoader binds it, so the pass leaves it byte-identical. Only the metal-roughness
  // map was flat (roughness 0.80, metal 0) and is dropped. The Lavi line's normal maps were dropped by the lead's 2 Nov ruling.
  ifv_namer: { script: 'tools/vehicles/lavi_mark.py', kit: 'art/parts/kit/ifv_namer.glb', keepNormal: true },
  apc_eitan: { script: 'tools/vehicles/lavi_mark.py', kit: 'art/parts/kit/apc_eitan.glb', keepNormal: true },
  apc_kipod: { script: 'tools/vehicles/lavi_mark.py', kit: 'art/parts/kit/apc_kipod.glb', keepNormal: true },
};

/**
 * The band a mark's share of the covered surface must sit in. L3 approved about 2% (GH-943, 1.5-2.5%). The lead's ruling of
 * 8 Dec (GH-2113) lowered the floor to 1.0%: the cloth panel fills only the roof box (Option B, no flank band, boxes
 * unchanged) and covers 1.1-1.5%. It holds both the number a GLB DECLARES (its two boxes, about 2%) and the panel the shader
 * DRAWS (`mark-pass.test.ts`, the drawn-panel gate). `validate_mesh_assets.py`'s `MARK_FRACTION_BAND` is its twin.
 */
export const TEAM_FRACTION_BAND: readonly [number, number] = [0.01, 0.025];

/** What `material.extras.rl_team_mark` holds. */
export interface TeamMark {
  readonly version: number;
  readonly roof: { readonly x: readonly [number, number]; readonly z_half: number; readonly y: readonly [number, number]; readonly min_ny: number };
  readonly band: { readonly x: readonly [number, number]; readonly y: readonly [number, number]; readonly min_nz: number };
  readonly exclude_uv: readonly (readonly [number, number])[];
  readonly exclude_radius: number;
  /** Mean linear luma of the base colour under the mark. */
  readonly luma: number;
  readonly team_fraction: number;
  /** What `team_fraction` counts: `texel` (the Lavi, as shipped) or `triangle` (a variant, whose added parts have no texel area). */
  readonly team_fraction_basis?: 'texel' | 'triangle';
}
