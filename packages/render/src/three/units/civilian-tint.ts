/**
 * GH-1438 E14: per-entity tint jitter for civilian figures, so a crowd of a hundred is not 25 copies each of four people.
 *
 * `mesh-variant.ts` picks which of the four civilian figures an entity draws (`id % 4`). This adds a second, independent axis:
 * each figure's SKIN (`face`), CLOTH (`uniform`) and SCARF (`keffiyeh`) are drawn at one of five tones each, picked by a hash of
 * the entity id, the three independently. 4 figures x 5 x 5 x 5 = 500 looks (36 before the lead's 22 Nov ruling that the first
 * pass was too subtle); the middle tone of each is the figure exactly as it shipped.
 *
 * ## Where the tones come from: two existing palette ramps, as ratios
 *
 * No new palette key and no new asset (the lead's condition). The civilians are a TEXTURED type (their Meshy bake,
 * `TEXTURED_INFANTRY_TYPES`), so the colour is the bake and `material.color` is a MULTIPLIER on it. A tone is therefore a
 * ratio of two points on a ramp, in LINEAR light (`hexToLinear`), normalised so the middle point is exactly 1:
 *
 *     multiplier(t) = lerp(L0, L1, t) / lerp(L0, L1, 0.5)      per channel, L = the ramp's two steps in linear
 *
 * - skin: the `skin` ramp (the one `face` and `skin_shadow` shade through, `mesh-role.ts`), t in {-0.2, 0.15, 0.5, 0.85, 1.2}:
 *   about x1.25 down to x0.75, warmer-lighter to cooler-darker, the ramp's own direction.
 * - cloth and scarf: the `water` ramp (the civilian cloth ramp, `FACTION_RAMPS.civilian.uniform`), t in {0.2, 0.35, 0.5, 0.65,
 *   0.8}: about x1.41 down to x0.59 (the whole ramp would be x1.7 to x0.3: near-white and near-black). Staying on the civilian
 *   ramp keeps the shift blue-grey, never toward the olive or dust either army wears.
 *
 * `skin_shadow` (hair and shadowed skin on these figures), `boot`, `wood` and `metal` are not jittered.
 *
 * ## Why template-owned materials, not a clone per entity
 *
 * A tinted material is built ONCE per template, LAZILY, the first time an entity needs that (tone, hue) (the middle look IS the
 * template's own material), owned by the template (`CivilianTintTable.owned`, freed by `disposeMeshUnitTemplate`), and an entity
 * only swaps which of them its meshes hold, once, at instantiation. Nothing is allocated per frame or per entity, and each tinted
 * material goes through `surfaceMaterialFor` like any other base, so it keeps its surface class, rain or dusk rim and registry.
 *
 * ## The hue axis (lead ruling 22 Nov, option 1): `civilian-hue.ts`
 *
 * Each tinted role also has a HUE step (0..4, `NEUTRAL_HUE` 2 the bake as it is): a luma-preserving YIQ rotation and chroma scale
 * of the sampled bake, +-25 degrees / +-25% on cloth and scarf, +-8 / +-15% on skin. It rides on three MORE base-5 digits of the same
 * hash, independent of the luminance digits, so every existing tone is unchanged. The looks of a role are a 5 x 5 grid
 * (`CivilianTintEntry.look(tone, hue)`) FORGED ON DEMAND, not up front (the up-front grid was 24 materials per role beside the
 * template's own, and failed the `memory` gate): a mission pays for the looks its civilians wear. ONE shader program for every hued one (one `rl-civ-hue` key, a per-material `uCivHue` uniform).
 *
 * Presentation only, like `mesh-variant.ts`: the entity id is an index, not a sim decision, and nothing here reads the sim's
 * per-entity PRNG (invariant 3) or writes sim state (invariant 4). The hash is a pure function of the id, so a civilian keeps
 * its tones for its whole life, through re-instantiation, death and the settle path.
 */
import * as THREE from 'three';
import { hexToLinear } from '../terrain/shared';
import { readRamp } from './mesh-role';
import { carryTeamMark } from './team-mask';
import { CIVILIAN_HUE_STEPS, NEUTRAL_HUE, applyCivilianHue, civilianHueAB } from './civilian-hue';

/** Tones per tinted role. The middle one (`MIDDLE_TONE`) is the untinted figure. */
export const CIVILIAN_TINT_TONES = 5;
export const MIDDLE_TONE = 2;

/** The hue axes: one per tinted role, from digits of the hash the luminance digits do not use. */
export type CivilianHueAxis = 'skinHue' | 'clothHue' | 'scarfHue';

/** The three independent axes: skin, the body cloth (`uniform`) and the headscarf (`keffiyeh`), each from its own hash digit. */
export type CivilianTintAxis = 'skin' | 'cloth' | 'scarf';

type ToneT = readonly [number, number, number, number, number];
/** Cloth: the `water` ramp, t 0.2..0.8 (value x1.41 down to x0.59: clear of near-white and near-black on a bake). */
const CLOTH_T: ToneT = [0.2, 0.35, 0.5, 0.65, 0.8];

/** Which ramp a role's tone is read from, and where on it the five tones sit (t, lightest first). Skin's t runs a little past
 *  the ramp's two ends (-0.2 and 1.2, the same line extended): the ramp has only two steps and its own span is only +/-18%. */
const ROLE_TINT: Readonly<Record<string, { ramp: string; t: ToneT }>> = {
  face: { ramp: 'skin', t: [-0.2, 0.15, 0.5, 0.85, 1.2] },
  uniform: { ramp: 'water', t: CLOTH_T },
  keffiyeh: { ramp: 'water', t: CLOTH_T },
};

/** The roles that take a tone, and the axis each is on (the three vary independently). */
export function civilianTintAxis(role: string): CivilianTintAxis | null {
  if (role === 'face') return 'skin';
  if (role === 'uniform') return 'cloth';
  if (role === 'keffiyeh') return 'scarf';
  return null;
}

/** The LINEAR multiplier for `role` at `tone` (0..2); exactly [1, 1, 1] at tone 1. Throws for a role with no tint. */
export function civilianTintMultiplier(role: string, tone: number): [number, number, number] {
  const spec = ROLE_TINT[role];
  if (spec === undefined) throw new Error(`civilian-tint: role "${role}" takes no tint`);
  const t = spec.t[tone];
  if (t === undefined) throw new Error(`civilian-tint: tone ${tone} out of range`);
  const ramp = readRamp(spec.ramp);
  if (ramp.length < 2) throw new Error(`civilian-tint: ramp "${spec.ramp}" needs two steps`);
  const a = hexToLinear(ramp[0]);
  const b = hexToLinear(ramp[ramp.length - 1]);
  const out: [number, number, number] = [1, 1, 1];
  for (let c = 0; c < 3; c++) {
    const mid = a[c] + (b[c] - a[c]) * 0.5;
    out[c] = (a[c] + (b[c] - a[c]) * t) / mid;
  }
  return out;
}

/**
 * The integer hash the tones are picked by (a 32-bit avalanche mix). Hashed, unlike the figure's `id % 4`, so the tone is not
 * locked to the figure: neighbours in a contiguous placement block differ in figure by the rotation and in tone by the hash.
 */
function mix32(id: number): number {
  let h = Math.imul((id | 0) ^ 0x9e3779b9, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** The entity's skin, cloth and scarf tones (each 0..4) and their hue steps (each 0..4). A pure function of the id. */
export function civilianTones(entityId: number): {
  skin: number;
  cloth: number;
  scarf: number;
  skinHue: number;
  clothHue: number;
  scarfHue: number;
} {
  // The figure index is `id % 4`; take the tones from the hash so they are independent of it, and of each other (base-5 digits).
  // Digits 0-2 are the luminance tones (as shipped); digits 3-5 are the hue steps, so adding the hue axis moved no tone.
  const h = mix32(entityId);
  const n = CIVILIAN_TINT_TONES;
  const digit = (k: number): number => Math.floor(h / n ** k) % n;
  return { skin: digit(0), cloth: digit(1), scarf: digit(2), skinHue: digit(3), clothHue: digit(4), scarfHue: digit(5) };
}

/**
 * The mesh's role: `extras.rl_role` when the exporter wrote one, else the node name (`buildMeshUnitTemplate`'s own rule, which
 * reads it through this function). A `SkeletonUtils` clone keeps both, so a clone's mesh resolves to its template mesh's role.
 */
export function meshRoleOf(mesh: THREE.Object3D): string {
  const extrasRole = (mesh.userData as { rl_role?: unknown }).rl_role;
  return typeof extrasRole === 'string' && extrasRole.length > 0 ? extrasRole : mesh.name;
}

/**
 * The template's look table: per tinted ROLE, its axis and a LAZY look per (tone, hue) (tone 2 at hue 2 is the template mesh's own
 * material). Keyed by role, never by material: `face` and `skin_shadow` share one surface clone (class `skin`), and only `face`
 * is tinted. Built by `buildMeshUnitTemplate` for a `civilian` faction template only; absent on every other template.
 *
 * Looks are forged on FIRST USE (an entity's instantiation) and memoised, never as the whole 5 x 5 grid up front: the grid is up
 * to 24 cloned `MeshStandardMaterial`s per role per figure (and a wounded copy each), JS heap that a mission drawing a dozen
 * civilians never needed (the `memory` gate measured it, GH-1438 E14). Same looks, same tones and hues by entity id.
 */
export interface CivilianTintEntry {
  readonly axis: CivilianTintAxis;
  /** The material for (`tone` 0..4, `hue` 0..4), forged and memoised on the first call. (2, 2) is the template's own material. */
  look(tone: number, hue: number): THREE.Material;
}
export interface CivilianTintTable {
  readonly byRole: ReadonlyMap<string, CivilianTintEntry>;
  /** Every material the looks made so far (the tinted bases and their surface clones), freed by `disposeMeshUnitTemplate`. It
   *  grows as looks are forged, and is kept out of `MeshUnitTemplate.materials`, which stays what the template's own meshes draw. */
  readonly owned: THREE.Material[];
  /** Called with each batch of materials a forge made, the moment it made them (the app's environment adoption). */
  onForge: ((made: readonly THREE.Material[]) => void) | null;
  /** The wounded floor, applied in place to every material a forge makes (`liftCivilianTintTable`); null on a type that is not wounded. */
  lift: ((m: THREE.MeshStandardMaterial) => void) | null;
}

/** What a forge made: the look an entity draws, and every material it allocated (to own and dispose). */
export interface ForgedLook {
  readonly look: THREE.Material;
  readonly made: readonly THREE.Material[];
}

/** A table over `roles`: each role's axis and its forge for a (tone, hue). The memo and the `owned` list live here. */
export function createCivilianTintTable(
  roles: ReadonlyMap<string, { axis: CivilianTintAxis; forge: (tone: number, hue: number) => ForgedLook }>
): CivilianTintTable {
  const byRole = new Map<string, CivilianTintEntry>();
  const table: CivilianTintTable = { byRole, owned: [], onForge: null, lift: null };
  for (const [role, { axis, forge }] of roles) {
    const memo = new Map<number, THREE.Material>();
    byRole.set(role, {
      axis,
      look(tone, hue) {
        const key = tone * CIVILIAN_HUE_STEPS + hue;
        const hit = memo.get(key);
        if (hit !== undefined) return hit;
        const f = forge(tone, hue);
        memo.set(key, f.look);
        if (f.made.length > 0) {
          // The floor goes on BEFORE the env hook and the memo: no caller ever holds an unlifted look of a wounded type.
          if (table.lift !== null) for (const m of f.made) table.lift(m as THREE.MeshStandardMaterial);
          table.owned.push(...f.made);
          table.onForge?.(f.made);
        }
        return f.look;
      },
    });
  }
  return table;
}

/**
 * A tinted copy of `base` (the role's pre-surface base material) for `role` at `tone`: a clone whose `color` is multiplied by
 * the tone's multiplier. The caller passes it through `surfaceMaterialFor` and owns its disposal.
 */
export function tintedBase(base: THREE.MeshStandardMaterial, role: string, tone: number): THREE.MeshStandardMaterial {
  const m = civilianTintMultiplier(role, tone);
  const clone = base.clone();
  // The house rule for every clone site (a clone drops `onBeforeCompile`); a no-op here, where `base` is pre-surface and unhooked.
  carryTeamMark(clone, base);
  // `Color` holds linear working-space values: multiply them as linear, and keep the GLB material's name.
  clone.color.setRGB(base.color.r * m[0], base.color.g * m[1], base.color.b * m[2], THREE.LinearSRGBColorSpace);
  return clone;
}

/** The hue axis of a tinted role (the key into `civilianTones`). */
export function civilianHueAxis(role: string): CivilianHueAxis | null {
  const axis = civilianTintAxis(role);
  return axis === null ? null : (`${axis}Hue` as CivilianHueAxis);
}

/**
 * The hued copy of a tone material (`tone` is the surface clone of the role's tone): `hue`'s `{ a, b }` applied to it. The caller
 * passes the clone it owns. A no-op at the neutral hue.
 */
export function huedLook(tone: THREE.MeshStandardMaterial, role: string, hue: number): void {
  const ab = civilianHueAB(role, hue);
  applyCivilianHue(tone, ab.a, ab.b);
}

/**
 * The wounded type's lifted table: the SAME table, from now on lifting each look the moment it is forged (`lift`, in place: the
 * albedo floor, `wounded-read.ts`'s `liftWoundedInPlace`), since `liftWoundedTemplate` only reaches the template's own meshes. A
 * look is therefore ONE material that already carries the floor, never a raw look kept alive behind a lifted copy (which cost two
 * per look). Looks forged before this call (none, in the renderer: forging is lazy) are lifted here. The middle look (tone 2, hue
 * 2) is the template's own mesh material, which that pass already lifted, and `applyCivilianTint` never swaps it, so it is left
 * as is. Idempotent (the lift itself is). The caller hands over its template, which then shares this table.
 */
export function liftCivilianTintTable(table: CivilianTintTable, lift: (m: THREE.MeshStandardMaterial) => void): CivilianTintTable {
  table.lift = lift;
  for (const m of table.owned) lift(m as THREE.MeshStandardMaterial);
  return table;
}

/**
 * Swaps each tinted mesh under `root` (a fresh clone of the template) onto its tone for `entityId`. Returns how many meshes
 * changed (0 when every axis is at its middle). Called once, at instantiation (`instantiateMeshUnit`), before the caller
 * attaches the outline and queues the subtree for node adoption, as it does for every fresh clone, so a swapped material is
 * adopted onto its own twin. A look not yet forged is forged here (once per distinct look, then shared).
 */
export function applyCivilianTint(root: THREE.Object3D, table: CivilianTintTable, entityId: number): number {
  const tones = civilianTones(entityId);
  let changed = 0;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const entry = table.byRole.get(meshRoleOf(mesh));
    if (entry === undefined) return;
    const tone = tones[entry.axis];
    const hue = tones[`${entry.axis}Hue` as CivilianHueAxis];
    // The middle look is the template's own material: the clone (or, on a node boot, its twin) already draws it.
    if (tone === MIDDLE_TONE && hue === NEUTRAL_HUE) return;
    mesh.material = entry.look(tone, hue);
    changed++;
  });
  return changed;
}
