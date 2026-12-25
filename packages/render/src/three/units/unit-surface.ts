/**
 * Unit SURFACE response: roughness and metalness per node role (GH-705 Task 6,
 * the lead's ruling of 23 Oct 2026 shipping the pass).
 *
 * Today every unit surface answers the sun the same way: a bake with no
 * metallic-roughness map is `WORLD_ROUGHNESS` 0.85 / metalness 0
 * (`texturedMaterial`), and the bakes that ship one carry a flat map
 * (measured: roughness mean 0.796-0.797, metalness 0.003-0.004 on all ten
 * read, every texel in the lowest metal fifth). So a barrel, a rubber track
 * and a cloth uniform were one material. This pass gives each NODE ROLE its
 * own `{ roughness, metalness }` -- the roles the GLBs already carry
 * (`rl_role` / node name: `uniform`, `weapon`, ... for teams; `hull_rubber`,
 * `turret_metal`, ... for vehicles). The palette is untouched: colour still
 * comes from the bake (or the role ramp), only the specular response moves.
 *
 * Mechanism: the GLB's one shared material is CLONED once per surface class
 * (memoised per original): +0 textures and +0 draw calls (each role node is
 * already its own draw), and +0 programs on a bake with no MR map (same
 * defines). On a bake WITH one, a metal class drops the metalness map, which
 * is one more program permutation (no `USE_METALNESSMAP`). A bake with an MR map
 * keeps it for roughness (the factor rescales the map's own mean onto the
 * target) and, on a metal class only, drops it for metalness, since a factor
 * cannot lift a map that reads 0.
 *
 * Metalness is capped at 0.45 (`gunmetal`) in THESE tables, which are used only
 * when the scene has no environment (`&envlight=0`): a metal surface then keeps
 * only the sun's specular lobe and no diffuse term, and higher draws near-black.
 * With the sky environment (L1, GH-943, on by default) `withMetalCap` lifts the
 * cap to 0.7 and tags each clone with its environment class (`environment.ts`).
 *
 * The `unit-surface` debug layer writes every clone back to today's values
 * (and the pass back on). The registry holds clones WEAKLY, and a clone's
 * first `dispose` drops it from the registry and the memo -- see `registry`
 * for the leak a strong one caused.
 *
 * The RAIN RIM (GH-871 P4 PR 914, the lead's ruling 1, which replaced the flat
 * S-L2 lift): under rain a KDF figure's clones also carry a thin view-angle
 * Fresnel rim (`rain-rim.ts`), a compile-time variant with its own program
 * key. It rides the same clone, memo and disposer as the roughness, and exists
 * only when the table asks for it, so a shipped renderer's clones are exactly
 * today's.
 *
 * The DUSK FIGURE READ (GH-1403, `../dusk-read.ts`) is the same variant in its
 * other flavour: `DUSK_SURFACE_PARAMS` carries the switch `duskRead`, every
 * figure (any faction) on it takes a `'dusk'` rim clone, and its memo key is
 * `/rim-dusk`, never a rain clone's `/rim`. Only an opted-in dusk renderer asks
 * for that table, so every other renderer's clones are today's.
 *
 * Known limit: a scar clone (`vehicle-damage`) or a running-gear clone
 * (`running-gear-binding`) is cut with `Material.clone()` from the surface
 * clone and copies the roughness/metalness in force when it was cut; it is
 * not in the registry, so toggling `unit-surface` afterwards does not reach
 * it. A debug-only effect: the shipped pass is always on. And a scar on a
 * mapped bake's rubber lerps the roughness FACTOR (about 1.2 there) toward 1,
 * so a scar makes that rubber marginally less rough rather than more; tiny,
 * and presentation-only.
 */
import * as THREE from 'three';
import { applyRainRim, setRainRimPass, type RimFlavour } from './rain-rim';
import { applySunGlint, isSunGlintMaterial, surfaceGlints, type SunGlintTier } from './sun-glint';
import { ENV_CLASS_OF_SURFACE, ENV_METAL_CAP, ENV_USERDATA_KEY } from '../environment-classes';

export interface SurfaceParams {
  readonly roughness: number;
  readonly metalness: number;
}

/** The surface classes. Team roles map to themselves; vehicle nodes map by
 *  the suffix after the part prefix (`hull_rubber` -> `rubber`). */
export type SurfaceClass =
  | 'cloth'
  | 'leather'
  | 'skin'
  | 'wood'
  | 'gear'
  | 'gunmetal'
  | 'armour'
  | 'plate'
  | 'rubber'
  | 'glass';

/**
 * The shipped numbers: matte cloth, armour and rubber at 0.78-0.96, metal
 * contrast on barrels (0.42 / 0.45), a glossier glass.
 */
export const SURFACE_PARAMS: Readonly<Record<SurfaceClass, SurfaceParams>> = {
  cloth: { roughness: 0.92, metalness: 0 },
  leather: { roughness: 0.7, metalness: 0 },
  skin: { roughness: 0.6, metalness: 0 },
  wood: { roughness: 0.8, metalness: 0 },
  gear: { roughness: 0.8, metalness: 0 },
  gunmetal: { roughness: 0.42, metalness: 0.45 },
  armour: { roughness: 0.78, metalness: 0 },
  plate: { roughness: 0.7, metalness: 0.1 },
  rubber: { roughness: 0.96, metalness: 0 },
  glass: { roughness: 0.2, metalness: 0 },
};

/**
 * A table of surface params, one per class: the shipped one or the wet one.
 * `kdfRim` is the rain rim's SWITCH (see `WET_SURFACE_PARAMS`), not a parameter
 * (the gain, power and colour live in `weather.ts` and `rain-rim.ts`); ABSENT on
 * the shipped table, and absent means no rim hook and no change to a clone's
 * cache key.
 */
export type SurfaceTable = Readonly<Record<SurfaceClass, SurfaceParams>> & {
  readonly kdfRim?: true;
  /** GH-1403: the dusk figure read's switch (`DUSK_SURFACE_PARAMS`); absent on every other table. */
  readonly duskRead?: true;
};

/**
 * L1 (GH-943): the tables built for a scene that HAS an environment (`withMetalCap`).
 * A clone cut from one is tagged with its environment class; one cut from a shipped
 * table is exactly today's. A set, not a field on the table, so `SurfaceTable`'s shape
 * (and everything that destructures it) is untouched.
 */
const environmentTables = new WeakSet<object>();
/**
 * GH-1361 (lead ruling D7: support aircraft left out): tables whose clones take NO sun glint. `SUPPORT_SURFACES` is the shipped table
 * under another identity, which is what `support-aircraft.ts` builds its helicopter with. The clone memo keeps its clones apart.
 */
const noGlintTables = new WeakSet<object>();
export const SUPPORT_SURFACES: SurfaceTable = ((): SurfaceTable => {
  const t = { ...SURFACE_PARAMS } as SurfaceTable;
  noGlintTables.add(t);
  return Object.freeze(t);
})();
const capped = new WeakMap<SurfaceTable, Map<number, SurfaceTable>>();

/**
 * The wet table (GH-871 P4, T5): what a unit's surface answers under rain.
 * Rain films every surface, so cloth, armour and plate lose 0.12-0.22 of their
 * roughness and a barrel's 0.10. EVERY other class and EVERY metalness is the
 * shipped number (the 0.45 cap holds: there is no environment map), and the
 * albedo is untouched -- only the specular response moves. Built from
 * `SURFACE_PARAMS` so a class this task did not name cannot drift from it.
 */
export const WET_SURFACE_PARAMS: SurfaceTable = {
  ...SURFACE_PARAMS,
  cloth: { roughness: 0.8, metalness: 0 },
  armour: { roughness: 0.52, metalness: 0 },
  plate: { roughness: 0.48, metalness: 0.1 },
  gunmetal: { roughness: 0.32, metalness: 0.45 },
  kdfRim: true,
};

/**
 * GH-1403: the dusk figure read's table. The shipped numbers to the class (the
 * dusk read moves the albedo, never the specular response), plus the switch.
 * Built from `SURFACE_PARAMS`, so a class cannot drift from it.
 */
export const DUSK_SURFACE_PARAMS: SurfaceTable = {
  ...SURFACE_PARAMS,
  duskRead: true,
};

/**
 * Which rim, if any, a figure of `faction` takes from `table`: `'rain'` for `'kdf'`
 * on a table that asks (the wet one); `'dusk'` for EVERY faction on the dusk read's
 * table (GH-1403; the mechanism is even-handed, its effect is not: see `../dusk-read.ts`); else
 * false. Vehicles never ask (their loader passes no rim), and the shipped table has
 * no switch.
 */
export function figureRimFor(table: SurfaceTable, faction: string): RimFlavour | false {
  if (table.kdfRim === true) return faction === 'kdf' ? 'rain' : false;
  if (table.duskRead === true) return 'dusk';
  return false;
}

/**
 * Look uplift L1 (GH-943): a table with the metal cap lifted to `cap`
 * (`ENV_METAL_CAP`, 0.7) on every class that is metal at all (`gunmetal`, the
 * only class with metalness above 0.1). Only ever applied when the scene HAS an
 * environment to reflect: without one, higher metal draws near-black (the 0.45
 * note above). Roughness, the other classes and the `kdfRim` switch are copied.
 * Absent the flag, `surfaceTableFor` never calls this, so the shipped objects
 * are returned by identity.
 */
export function withMetalCap(table: SurfaceTable, cap: number = ENV_METAL_CAP): SurfaceTable {
  // One table per (base, cap): a renderer and the loaders it hands the table to compare by identity.
  const memo = capped.get(table);
  const hit = memo?.get(cap);
  if (hit) return hit;
  const out: Record<string, SurfaceParams> = {};
  for (const cls of Object.keys(SURFACE_PARAMS) as SurfaceClass[]) {
    const p = table[cls];
    out[cls] = p.metalness > 0.1 ? { roughness: p.roughness, metalness: cap } : p;
  }
  const made: SurfaceTable = {
    ...(out as Record<SurfaceClass, SurfaceParams>),
    ...(table.kdfRim ? { kdfRim: true as const } : {}),
    ...(table.duskRead ? { duskRead: true as const } : {}),
  };
  environmentTables.add(made);
  const into = memo ?? new Map<number, SurfaceTable>();
  into.set(cap, made);
  capped.set(table, into);
  return made;
}

/** The table a renderer built with `weather` uses: `'rain'` is the wet one,
 *  anything else (absent, `'clear'`) is the shipped one. `environment` (L1,
 *  GH-943, default off) lifts the metal cap; off returns the shipped tables
 *  themselves. `duskRead` (GH-1403, default off) is true only for an opted-in
 *  DUSK renderer (`ThreeRenderer` decides): it picks the dusk read's table, and
 *  rain wins over it. False returns exactly the table it always returned. */
export function surfaceTableFor(weather: 'clear' | 'rain' | undefined, environment = false, duskRead = false): SurfaceTable {
  const base = weather === 'rain' ? WET_SURFACE_PARAMS : duskRead ? DUSK_SURFACE_PARAMS : SURFACE_PARAMS;
  return environment ? withMetalCap(base) : base;
}

const TEAM_ROLE_CLASS: Readonly<Record<string, SurfaceClass>> = {
  uniform: 'cloth',
  keffiyeh: 'cloth',
  webbing: 'gear',
  charge: 'gear',
  boot: 'leather',
  face: 'skin',
  skin_shadow: 'skin',
  wood: 'wood',
  metal: 'gunmetal',
  weapon: 'gunmetal',
};

const VEHICLE_SUFFIX_CLASS: Readonly<Record<string, SurfaceClass>> = {
  hull: 'armour',
  plate: 'plate',
  metal: 'gunmetal',
  rubber: 'rubber',
  glass: 'glass',
};

/** The class a node role draws as, or null (left exactly as today). */
export function surfaceClassOf(role: string): SurfaceClass | null {
  const team = TEAM_ROLE_CLASS[role];
  if (team) return team;
  const cut = role.lastIndexOf('_');
  const suffix = cut >= 0 ? role.slice(cut + 1) : role;
  return VEHICLE_SUFFIX_CLASS[suffix] ?? null;
}

/** The roughness map's measured mean on every shipped MR bake (0.796-0.797). */
export const MR_MAP_ROUGHNESS_MEAN = 0.797;

interface SurfaceEntry {
  readonly mat: THREE.MeshStandardMaterial;
  readonly off: { roughness: number; metalness: number; metalnessMap: THREE.Texture | null };
  readonly on: { roughness: number; metalness: number; metalnessMap: THREE.Texture | null };
  /** The clone carries the rim hook (`rain-rim.ts`), in this flavour. Absent on every other clone. */
  readonly rim?: RimFlavour;
}

/**
 * The live surface clones, for the debug toggle -- held WEAKLY, and dropped on
 * the clone's own `dispose`. Never a strong module-level reference: a clone
 * carries the bake's `map` (a decoded ImageBitmap) and, once drawn, three's
 * own `dispose` listener closing over the WebGLRenderer, so a strong Set here
 * kept every mission's renderer, textures and DOM alive after leaving it
 * (GH-705: the CI memory walk read 3/5/7 released contexts still reachable
 * and ImageBitmaps at 48/96/152 MiB on the menu). The first cut counted
 * hand-outs and dropped a clone at zero, but it counted one per role NODE and
 * a template disposes each material ONCE, so no clone was ever dropped.
 */
const registry = new Set<WeakRef<SurfaceEntry>>();
/** A clone's entry: the WeakMap keeps the entry alive exactly as long as the
 *  material, and the registry's WeakRef to it is cleared with both. */
const entryOf = new WeakMap<THREE.Material, SurfaceEntry>();
const refOf = new WeakMap<SurfaceEntry, WeakRef<SurfaceEntry>>();
let surfacePassOn = true;
/**
 * GH-2066: the `unit-surface` layer's switch for a MERGED team (`role-merge.ts`), whose one material carries every role's roughness
 * and metalness per vertex. The shader mixes today's values (the material's own, the flat `WORLD_ROUGHNESS` / 0) with the per-vertex
 * ones by this uniform, so the layer reaches a merged figure as it reaches an unmerged one.
 */
export const mergedSurfaceOn: { value: number } = { value: 1 };

function writeSurface(e: SurfaceEntry, on: boolean): void {
  const v = on ? e.on : e.off;
  const mapChanged = e.mat.metalnessMap !== v.metalnessMap;
  e.mat.roughness = v.roughness;
  e.mat.metalness = v.metalness;
  e.mat.metalnessMap = v.metalnessMap;
  if (mapChanged) e.mat.needsUpdate = true;
}

function track(entry: SurfaceEntry): void {
  let ref = refOf.get(entry);
  if (!ref) {
    ref = new WeakRef(entry);
    refOf.set(entry, ref);
  }
  registry.add(ref);
}

function untrack(entry: SurfaceEntry): void {
  const ref = refOf.get(entry);
  if (ref) registry.delete(ref);
}

/**
 * Per original material, its clone per class AND table. Keyed weakly on the
 * original. The key carries the table's numbers (`cacheKey`), so a base handed
 * to a wet renderer and to a dry one never shares a clone: the second would
 * otherwise come back wearing the first's roughness.
 */
const clones = new WeakMap<THREE.Material, Map<string, THREE.MeshStandardMaterial>>();

/** `class/roughness/metalness`: the clone memo's key (the table is part of it).
 *  A rain rim clone appends `/rim`, a dusk one `/rim-dusk` (GH-1403: the two
 *  tables share most classes' numbers, so the flavour must be in the key); an
 *  unrimmed one keeps today's key. A glint-class clone from a no-glint table
 *  appends `/noglint` (GH-1361) before the rim segment, and a barrel-tier one
 *  (a vehicle's gunmetal, GH-2158) appends `/barrel`, a stretcher team's
 *  (GH-3152) `/dull`. */
function cacheKey(cls: SurfaceClass, p: SurfaceParams, rim: RimFlavour | false, env: boolean, glint = true, tier: SunGlintTier = 'point'): string {
  const plain = glint ? `${cls}/${p.roughness}/${p.metalness}` : `${cls}/${p.roughness}/${p.metalness}/noglint`;
  const base = tier === 'point' ? plain : `${plain}/${tier}`;
  const keyed = rim === 'rain' ? `${base}/rim` : rim === 'dusk' ? `${base}/rim-dusk` : base;
  // An environment clone carries a class tag a plain one does not, so the two never share a memo slot.
  return env ? `${keyed}/env` : keyed;
}

/** GH-3152: how much rougher a stretcher team's metal is than its table's `gunmetal`. The side of a slung carbine is one flat face, and
 *  at 0.42 all of it mirrored the sun at once: a white rod on the back of a medic kneeling over a casualty. Measured at zoom 2.5 on
 *  Metal, with the lobe off: 107 pixels over 170 at +0, 3 at +0.2, and no fewer at +0.35. */
export const STRETCHER_METAL_DULL = 0.2;

/**
 * The material a role node draws with: `base` itself for an unclassified
 * role or a non-standard material, else the memoised clone for its class.
 * `fresh` receives every clone made, so the template can dispose it. `table`
 * is the one the renderer was built with (`surfaceTableFor(opts.weather)`);
 * absent, the shipped `SURFACE_PARAMS`. `rim` is the rain rim's switch
 * (`figureRimFor`): true makes the clone a rim variant (`applyRainRim`: its own
 * program key, a Fresnel emission term), and the memo keeps a rim and an unrimmed
 * clone apart; false (the default) is exactly today's clone. `true` is `'rain'`;
 * `'dusk'` is the dusk figure read's flavour (GH-1403). `opts.vehicle` (GH-2158)
 * is set by the vehicle loader alone: its `gunmetal` clones take the glint's
 * `barrel` tier (a vehicle and a figure both name the role `metal`, so only the
 * caller can tell them apart). `opts.stretchers` (GH-3152) is set for a team that
 * carries stretchers: its metal takes no glint and is `STRETCHER_METAL_DULL` rougher.
 * Absent, every clone is exactly today's.
 */
export function surfaceMaterialFor(
  base: THREE.Material,
  role: string,
  fresh?: (m: THREE.Material) => void,
  table: SurfaceTable = SURFACE_PARAMS,
  rimSwitch: boolean | RimFlavour = false,
  opts: { readonly vehicle?: boolean; readonly stretchers?: boolean } = {}
): THREE.Material {
  const rim: RimFlavour | false = rimSwitch === true ? 'rain' : rimSwitch;
  const std = base as THREE.MeshStandardMaterial;
  const cls = surfaceClassOf(role);
  if (!cls || !std.isMeshStandardMaterial) return base;
  let perClass = clones.get(base);
  if (!perClass) {
    perClass = new Map();
    clones.set(base, perClass);
  }
  const p = opts.stretchers === true && cls === 'gunmetal' ? { ...table[cls], roughness: table[cls].roughness + STRETCHER_METAL_DULL } : table[cls];
  const glints = surfaceGlints(cls) && !noGlintTables.has(table);
  const tier: SunGlintTier = cls !== 'gunmetal' ? 'point' : opts.stretchers === true ? 'dull' : opts.vehicle === true ? 'barrel' : 'point';
  const key = cacheKey(cls, p, rim, environmentTables.has(table), glints || !surfaceGlints(cls), glints ? tier : 'point');
  const hit = perClass.get(key);
  if (hit) {
    // A second template built from the same loaded original (whose first
    // template may already have released the clone) re-registers it.
    const held = entryOf.get(hit);
    if (held) {
      track(held);
      writeSurface(held, surfacePassOn);
    }
    return hit;
  }
  const mat = std.clone();
  // L1 (GH-943): with an environment, the class this surface belongs to, for the
  // registry (`environment.ts`). userData rides `clone()`, so a scar, running-gear
  // or wounded copy keeps it. Only when the table asks: a flag-off clone is today's.
  if (environmentTables.has(table)) {
    mat.userData = { ...(mat.userData as Record<string, unknown>), [ENV_USERDATA_KEY]: ENV_CLASS_OF_SURFACE[cls] };
  }
  const mapped = mat.roughnessMap !== null;
  const entry: SurfaceEntry = {
    mat,
    off: { roughness: std.roughness, metalness: std.metalness, metalnessMap: std.metalnessMap },
    on: {
      roughness: mapped ? Math.min(1 / MR_MAP_ROUGHNESS_MEAN, p.roughness / MR_MAP_ROUGHNESS_MEAN) : p.roughness,
      metalness: p.metalness,
      metalnessMap: p.metalness > 0 ? null : std.metalnessMap,
    },
    ...(rim ? { rim } : {}),
  };
  if (rim) applyRainRim(mat, rim);
  // GH-1361: the glass and gunmetal classes take the sun-glint lobe (`sun-glint.ts`); every other class is untouched.
  // GH-2158: a vehicle's gunmetal is the `barrel` tier (6 degrees, gain 0.45), and a stretcher team's is `dull` (GH-3152); glass and
  // every other figure stay `point`.
  if (glints) applySunGlint(mat, tier);
  entryOf.set(mat, entry);
  track(entry);
  writeSurface(entry, surfacePassOn);
  perClass.set(key, mat);
  // The disposer is registered where the clone is created: its first
  // `dispose` (the template's teardown) drops it from the registry and the
  // memo, however many role nodes shared it.
  const memo = perClass;
  mat.addEventListener('dispose', () => {
    untrack(entry);
    if (memo.get(key) === mat) memo.delete(key);
  });
  fresh?.(mat);
  return mat;
}

/** Number of live surface clones carrying the rain rim (test seam, and the capture knob's "is there one"). */
export function rainRimCloneCount(): number {
  let n = 0;
  for (const ref of registry) if (ref.deref()?.rim === 'rain') n++;
  return n;
}

/** GH-1403: number of live surface clones carrying the dusk figure read (test seam, and `debugDuskRead().built`). */
export function duskReadCloneCount(): number {
  let n = 0;
  for (const ref of registry) if (ref.deref()?.rim === 'dusk') n++;
  return n;
}

/** Number of live surface clones carrying the sun-glint lobe (test seam, and what the `glint` layer reports it reached). */
export function sunGlintCloneCount(): number {
  let n = 0;
  for (const ref of registry) {
    const e = ref.deref();
    if (e && isSunGlintMaterial(e.mat)) n++;
  }
  return n;
}

/** Number of live surface clones (test seam). */
export function surfaceCloneCount(): number {
  let n = 0;
  for (const ref of registry) if (ref.deref()) n++;
  return n;
}

/** The `unit-surface` debug layer: today's values (false) or the pass (true).
 *  Returns how many materials it wrote. */
export function setUnitSurfacePass(on: boolean): number {
  surfacePassOn = on;
  mergedSurfaceOn.value = on ? 1 : 0;
  // The rain rim is part of the pass: its shared gain goes to 0 and back (rain-rim.ts stashes it).
  setRainRimPass(on);
  let n = 0;
  for (const ref of [...registry]) {
    const e = ref.deref();
    if (!e) {
      registry.delete(ref);
      continue;
    }
    writeSurface(e, on);
    n++;
  }
  return n;
}

/** GH-2066: the roughness and metalness `mat` draws with when the surface pass is ON (the `on` values, whatever the layer has written now), and its environment class tag. */
export function surfaceLookOf(mat: THREE.Material): { roughness: number; metalness: number; envClass: string | null } {
  const std = mat as THREE.MeshStandardMaterial;
  const e = entryOf.get(mat);
  const tag = (mat.userData as Record<string, unknown>)[ENV_USERDATA_KEY];
  return {
    roughness: e ? e.on.roughness : std.roughness,
    metalness: e ? e.on.metalness : std.metalness,
    envClass: typeof tag === 'string' ? tag : null,
  };
}
