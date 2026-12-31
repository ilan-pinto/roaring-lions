/**
 * GH-1197 Phase 1: a weapon's DRAWN blast from its own reach.
 *
 * `data/vfx/munitions.json` (`vfx_munitions.schema.json`) maps every weapon that
 * has a reach to a munition CLASS, and each class row carries the multipliers
 * the design's rule applies to the weapon's own splash `S`:
 *
 *  - inner shock ring = S exactly (the sim's damage reach, `1 - d/S` falloff);
 *  - outer pressure wave = `outer_k x S`, faint, and NOT damage;
 *  - fireball radius `f x S`, crater `c x reference_splash_tiles` (GH-1892: per class), scorch `s x S`, light radius
 *    `radius_per_splash x S`, debris counts by `(S / reference)^2`.
 *
 * `S` is never copied into the table: the caller reads it off the weapon the
 * sim loaded from the unit JSON (`WeaponStats.splash`, or the bomblets'
 * `submunitions.splash` for a cluster round), or off the sim's own
 * `FIRE_SUPPORT` row for a support call, so the two cannot disagree.
 *
 * Phase 1 draws the ring for every class with a reach. A class whose
 * `blast_from` is `'class'` (today only `heavy_artillery`: `howitzer_155` and
 * `grad_122`) also takes the rest of its row -- fireball, dust, dirt, crater,
 * scorch, light, shake and hit-stop; the others keep their emitter's look.
 *
 * Presentation only, in both directions: the sim reads none of this, and
 * nothing here reads sim state beyond the weapon numbers it was handed.
 */
import table from '../../../../data/vfx/munitions.json';
import type { FlipbookLayerSpec } from '../vfx/emitters';
import { jetsBody, type JetsRow } from './ejecta-jets';
import type { HoleShape } from './units/building-holes';
import { FLIPBOOK_FIT, FLIPBOOK_SMOKE_ALPHA } from './units/flipbook-fx';

export type MunitionClassId = 'grenade' | 'mortar' | 'direct_he' | 'heavy_artillery' | 'air_strike' | 'demolition' | 'blade' | 'tank_gun' | 'missile_he' | 'vest';

export interface MunitionRingRow {
  inner_ms: number;
  outer_k: number;
  outer_end_ms?: number;
  inner_color: string;
  outer_color: string;
  inner_additive: boolean;
  edge: boolean;
}

/** GH-1947: what a round of a class leaves in a building (`vfx_munitions.schema.json`'s `hole`; explosion-physics 7.6). Tiles. */
export interface MunitionHoleRow {
  axis: 'wall' | 'roof';
  shape: HoleShape;
  half_width_tiles: number;
  half_height_tiles: number;
  spall_tiles?: number;
  soot_tiles: number;
  cracks: { count: number; reach: number };
  rebar?: boolean;
}

export interface MunitionClassRow {
  blast_from: 'class' | 'emitter';
  fireball_f?: number;
  nominal_fireball_tiles?: number;
  /** GH-1930: for a weapon with no splash in the sim (the tank gun), the S its class blast is sized by; never a reach (no ring). */
  nominal_splash_tiles?: number;
  /** GH-1930: the class fireball's life, ms, when not `FIREBALL_DURATION_MS`. */
  fireball_life_ms?: number;
  /** GH-1930: a wall hit throws `back` pieces off the hit face and `away` pieces out through the far face. */
  breach?: { back: number; away: number };
  /** GH-3088: a wall hit also draws the class fireball outside the face (`wallBurstRecipe`), the class light, and a wider face dust. */
  wall_burst?: { life_ms: number; core_ms: number; offset_tiles: number; dust_mul: number; dust_drift: number };
  crater_c?: number;
  /** GH-1892: each impact's crater radius is the class's own times a uniform factor in `1 +- crater_spread`. */
  crater_spread?: number;
  scorch_s?: number;
  reference_splash_tiles: number;
  /** GH-1197 P4, GH-1947: the breach, spall, cracks and soot a round of this class leaves in a building (section 3a). */
  hole?: MunitionHoleRow;
  ring?: MunitionRingRow;
  lobes?: { count: number; throw_tiles: number; scale_of_fireball: number };
  debris: { clods: number; chunks: number; throw_tiles: number; apex_tiles: number };
  /** `spread` (GH-1962): an emitter class's smoke billows leave sideways at up to this fraction of the top rise speed, so a fresh burst is
   *  a broad cauliflower rather than a pillar (0 keeps the emitter's own sideways speed). */
  dust?: { column_tiles: number; billows?: number; life_ms: [number, number]; alpha?: number; spread?: number };
  skirt?: { billows: number; radius_tiles: [number, number]; life_ms: [number, number]; alpha: number };
  flipbook_cap?: number;
  /** GH-1918: the first second's radial ejecta jets (`ejecta-jets.ts`); a class without one throws none. */
  jets?: JetsRow;
  light?: { color: string; intensity: number; radius_per_splash?: number; radius_tiles?: number; decay_ms: number };
  shake: { amplitude_px: number; duration_ms: number; falloff_tiles?: number };
  hit_stop_ms: number;
  /** GH-1223: the push a ragdoll takes when this class kills it, m/s (horizontal away from the killer, and up). */
  ragdoll_push?: { horizontal_m_s: number; up_m_s: number };
}

export type SupportMunitionKind = 'air_strike' | 'mortar_barrage';
/** A charge that is no weapon of the unit that sets it: a placed charge, and a team's breach of a building (GH-3031). */
export type ChargeMunitionKind = 'placed_charge' | 'breach';

/** GH-3088: the three steps a hit on a building is drawn at (`structure_hits` in `munitions.json`). */
export type StructureHitStepId = 'small_arms' | 'light_he' | 'warhead';

export interface StructureHitStep {
  /** A direct round of this step throws masonry and face dust; false draws only `puff`. */
  burst: boolean;
  /** The TNT-equivalent the step is sized from, kg. */
  w_kg_tnt: number;
  basis: 'sourced' | 'derived' | 'estimate' | 'none';
  /** The fewest sim ticks between two bursts at one building; absent is `HIT_BURST_MIN_TICKS`. */
  burst_min_ticks?: number;
  puff?: { radius_px: number; life_frames: number };
}

export interface StructureHitsTable {
  steps: Record<StructureHitStepId, StructureHitStep>;
  weapons: Record<string, StructureHitStepId>;
}

export interface MunitionsTable {
  classes: Partial<Record<MunitionClassId, MunitionClassRow>>;
  weapons: Record<string, MunitionClassId>;
  support: Partial<Record<SupportMunitionKind, MunitionClassId>>;
  charge: Partial<Record<ChargeMunitionKind, MunitionClassId>>;
  /** GH-3031: a charge kind's own opening, in place of its class's `hole` (and of nothing else in the class row). */
  charge_hole?: Partial<Record<ChargeMunitionKind, MunitionHoleRow>>;
  structure_hits: StructureHitsTable;
}

export const MUNITIONS: MunitionsTable = table as unknown as MunitionsTable;

/** GH-3088: the step a weapon's hit on a building is drawn at, or null for a weapon the table does not list (a
 *  `structure-hit-steps.test.ts` failure: every shipped weapon is listed). */
export function structureHitStepOf(weaponId: string, t: MunitionsTable = MUNITIONS): StructureHitStep | null {
  const id = t.structure_hits.weapons[weaponId];
  return id === undefined ? null : t.structure_hits.steps[id];
}

/**
 * GH-3088: how big a step's burst is against the warhead's, the cube-root rule (explosion-physics: every visible length
 * scales with W^(1/3), so a charge 40 times smaller draws a burst 3.4 times smaller across, and its pieces, which scale
 * with the area, 12 times fewer). 1 for the warhead itself, 0 for a step that throws no burst.
 */
export function structureHitScale(step: StructureHitStep, t: MunitionsTable = MUNITIONS): number {
  if (!step.burst) return 0;
  const ref = t.structure_hits.steps.warhead.w_kg_tnt;
  return ref > 0 ? Math.cbrt(step.w_kg_tnt / ref) : 1;
}

/** GH-1223: a ragdoll's push, m/s. The default is what every death took before the push moved into the data. */
export interface RagdollPush {
  readonly horizontalMS: number;
  readonly upMS: number;
}
export const RAGDOLL_PUSH_DEFAULT: RagdollPush = { horizontalMS: 1.0, upMS: 0.4 };

/** The push a class kills with: its `ragdoll_push` row, else the default (also for no class: a rifle, a death with no
 *  known weapon). Presentation only; the hashed +-30% spread is applied by the caller. */
export function ragdollPushFor(cls: MunitionClassId | null, t: MunitionsTable = MUNITIONS): RagdollPush {
  const p = cls === null ? undefined : t.classes[cls]?.ragdoll_push;
  return p === undefined ? RAGDOLL_PUSH_DEFAULT : { horizontalMS: p.horizontal_m_s, upMS: p.up_m_s };
}

/** The push for a killing weapon id (`MUNITIONS.weapons`); an unmapped weapon or none takes the default. */
export function ragdollPushForWeapon(weaponId: string | undefined, t: MunitionsTable = MUNITIONS): RagdollPush {
  return ragdollPushFor(weaponId === undefined ? null : (t.weapons[weaponId] ?? null), t);
}

/** The latch keys a killer's last act is stored under when it was not a `fire` event (a weapon id is its own key). */
export const LATCH_AIR_STRIKE = 'support:air_strike';
export const LATCH_MORTAR_BARRAGE = 'support:mortar_barrage';
export const LATCH_PLACED_CHARGE = 'charge:placed_charge';

/** Per support kind: the latch key its kills are stored under, and the sim's `callStrike.profile` index (COPIED from
 *  tuning.ts `FS_*`; a test pins the copy). Typed `Record<SupportMunitionKind, ...>`, so a new kind does not compile
 *  until it names both: it cannot silently fall through to another kind's push. */
export const SUPPORT_LATCH: Record<SupportMunitionKind, string> = {
  air_strike: LATCH_AIR_STRIKE,
  mortar_barrage: LATCH_MORTAR_BARRAGE,
};
export const SUPPORT_PROFILE: Record<SupportMunitionKind, number> = {
  air_strike: 0,
  mortar_barrage: 1,
};

/** The support kind a `strike` event's profile is, or null for a profile this table does not know (a smoke round raises
 *  no `strike` event; a future HE profile must be added to `SUPPORT_PROFILE`, so it is refused here, loudly, not read as
 *  an air strike). */
export function supportKindForProfile(profile: number, reported?: Set<number>): SupportMunitionKind | null {
  for (const k of Object.keys(SUPPORT_PROFILE) as SupportMunitionKind[]) if (SUPPORT_PROFILE[k] === profile) return k;
  // `reported` is the caller's (a renderer instance's) set: one line per profile value, not per event. No set, no dedupe.
  if (reported !== undefined) {
    if (reported.has(profile)) return null;
    reported.add(profile);
  }
  console.error(`munitions: strike profile ${profile} has no support munition kind; its kills take the default push`);
  return null;
}

/** The push for a latched killer key: a weapon id, or a support call / placed charge (whose kill `by` is the caller,
 *  not a weapon in the weapons table). An unknown key takes the default: it never reads another kind's row. */
export function ragdollPushForKill(key: string | undefined, t: MunitionsTable = MUNITIONS): RagdollPush {
  for (const k of Object.keys(SUPPORT_LATCH) as SupportMunitionKind[]) {
    if (key === SUPPORT_LATCH[k]) return ragdollPushFor(t.support[k] ?? null, t);
  }
  if (key === LATCH_PLACED_CHARGE) return ragdollPushFor(t.charge.placed_charge ?? null, t);
  return ragdollPushForWeapon(key, t);
}

/** A resolved munition: its class and its reach, tiles (0 for none). */
export interface Munition {
  readonly cls: MunitionClassId;
  readonly splash: number;
  /** GH-3031: the opening this munition cuts when it is not its class's (`charge_hole`). Read it through `holeRowOf`. */
  readonly hole?: MunitionHoleRow;
}

/** The class row. Throws on a class the table does not carry: every id in
 *  `weapons`/`support` must name a row (`munitions.test.ts` holds it). */
export function munitionRow(cls: MunitionClassId, t: MunitionsTable = MUNITIONS): MunitionClassRow {
  const row = t.classes[cls];
  if (row === undefined) throw new Error(`munitions.json: no class "${cls}"`);
  return row;
}

/**
 * The munition a weapon fires, or null for a weapon the table does not map
 * (every weapon with no reach). `splashTiles` is the weapon's own splash; a
 * cluster round has none of its own and is sized by its bomblets'.
 */
export function munitionForWeapon(
  weaponId: string,
  splashTiles: number,
  submunitionSplashTiles = 0,
  t: MunitionsTable = MUNITIONS
): Munition | null {
  const cls = t.weapons[weaponId];
  if (cls === undefined) return null;
  // GH-1930: a weapon the sim gives no splash (the tank gun) is sized by its class's nominal S: never drawn as a reach, since
  // such a class has no ring (`ringSpecFor` returns null), and never read by the sim.
  const splash = splashTiles > 0 ? splashTiles : submunitionSplashTiles > 0 ? submunitionSplashTiles : (t.classes[cls]?.nominal_splash_tiles ?? 0);
  return { cls, splash };
}

/** A fire-support call's munition, at the sim's own splash for its profile. */
export function munitionForSupport(kind: SupportMunitionKind, splashTiles: number, t: MunitionsTable = MUNITIONS): Munition | null {
  const cls = t.support[kind];
  return cls === undefined ? null : { cls, splash: Math.max(0, splashTiles) };
}

/** A charge's munition by its kind, for a charge that is not in the setting unit's weapons (the Breach Team carries
 *  none). `splash` is 0: the sim's breach hurts nobody, so nothing drawn from this may claim a reach (no ring, no
 *  debris throw sized by a splash). Null when the table does not map the kind. */
export function munitionForCharge(kind: ChargeMunitionKind, t: MunitionsTable = MUNITIONS): Munition | null {
  const cls = t.charge[kind];
  if (cls === undefined) return null;
  const hole = t.charge_hole?.[kind];
  return hole === undefined ? { cls, splash: 0 } : { cls, splash: 0, hole };
}

/** The opening a munition leaves in a building: its own (a charge kind's `charge_hole` row), else its class's. Every
 *  reader of a hole row goes through this, so a munition's height on the wall and the cut drawn there cannot differ. */
export function holeRowOf(m: Munition, t: MunitionsTable = MUNITIONS): MunitionHoleRow | undefined {
  return m.hole ?? munitionRow(m.cls, t).hole;
}

/** True when this munition draws its class row rather than its emitter's look. */
export function drawsClassBlast(m: Munition, t: MunitionsTable = MUNITIONS): boolean {
  return m.splash > 0 && munitionRow(m.cls, t).blast_from === 'class';
}

/** Fireball radius, tiles, at `FIREBALL_MEASURE_MS`: `f x S`, or the class's nominal size. */
export function munitionFireballTiles(row: MunitionClassRow, splash: number): number {
  if (row.fireball_f !== undefined && splash > 0) return row.fireball_f * splash;
  return row.nominal_fireball_tiles ?? 0;
}

/**
 * The class's MEAN crater radius, tiles: `c x reference_splash_tiles`. GH-1892 (the lead, 29 Nov): one size
 * per munition class, never per weapon, map or unit, so the order (a bigger charge, a bigger crater) is a
 * property of the table alone; `crater-shape.ts` varies each impact around it by `crater_spread`.
 * 0 when the class has no `c`.
 */
export function munitionCraterTiles(row: MunitionClassRow): number {
  return row.crater_c !== undefined ? row.crater_c * row.reference_splash_tiles : 0;
}

/** Scorch radius, tiles: `s x S`. 0 when the class has no `s`. */
export function munitionScorchTiles(row: MunitionClassRow, splash: number): number {
  return row.scorch_s !== undefined && splash > 0 ? row.scorch_s * splash : 0;
}

// ---------------------------------------------------------------------------
// The two-part ring's timing, from the class row.
// ---------------------------------------------------------------------------

/** One ring as the pool draws it: the reach, the timing and the two palette keys. */
export interface RingSpec {
  /** The inner shock's full radius, tiles: the weapon's splash, exactly. */
  readonly splash: number;
  readonly innerMs: number;
  /** The outer wave's full radius is `outerK x splash`; 1 draws no outer wave. */
  readonly outerK: number;
  /** The outer wave grows from `innerMs` (the inner ring's peak) to this. */
  readonly outerEndMs: number;
  readonly innerColor: string;
  readonly outerColor: string;
  readonly innerAdditive: boolean;
  readonly edge: boolean;
}

/** The ring a munition draws where it lands, or null for one with no reach or no ring. */
export function ringSpecFor(m: Munition, t: MunitionsTable = MUNITIONS): RingSpec | null {
  if (!(m.splash > 0)) return null;
  const ring = munitionRow(m.cls, t).ring;
  if (ring === undefined) return null;
  const outerK = ring.outer_k > 1 && ring.outer_end_ms !== undefined && ring.outer_end_ms > ring.inner_ms ? ring.outer_k : 1;
  return {
    splash: m.splash,
    innerMs: ring.inner_ms,
    outerK,
    outerEndMs: outerK > 1 ? (ring.outer_end_ms as number) : ring.inner_ms,
    innerColor: ring.inner_color,
    outerColor: ring.outer_color,
    innerAdditive: ring.inner_additive,
    edge: ring.edge && ring.inner_additive,
  };
}

// ---------------------------------------------------------------------------
// The class blast as a flipbook recipe (heavy artillery in Phase 1).
// ---------------------------------------------------------------------------

/** When the fireball's radius is claimed: the design's "fireball radius at 200 ms". */
export const FIREBALL_MEASURE_MS = 200;
/** The class fireball's life, the mortar recipe's own 700 ms. */
export const FIREBALL_DURATION_MS = 700;
/**
 * The fraction of a flipbook quad's half-width a billow fills. The baked billow
 * fills about half its frame's half-width (`flipbook-fx.ts`, "matched to the
 * mock"), and a quad's half-width samples `zoom` frame half-widths, so the
 * visible edge is at `0.5 / zoom` of the quad's half-width. A MODEL of the
 * drawn radius, to be read against `blast:capture`'s measured one.
 */
export const FIRE_BILLOW_FILL = 0.5 / FLIPBOOK_FIT.fire.zoom;
export const SMOKE_BILLOW_FILL = 0.5 / FLIPBOOK_FIT.smoke.zoom;
/** `flipbook-fx.ts`'s vertex shader, transcribed: fire drags at 4/s, smoke at 1.2/s, dirt falls at 9.8 wu/s^2,
 *  and smoke drifts up 0.22 wu/s. */
const FIRE_DRAG = 4;
const SMOKE_DRAG = 1.2;
const DIRT_GRAVITY = 9.8;
const SMOKE_RISE = 0.22;

/** A fire billow's drawn radius (world units = tiles) at `ageMs` of `durationMs`, at quad scale `scale`:
 *  the vertex shader's fire size, times `FIRE_BILLOW_FILL`, over the half-width. */
export function flipbookFireRadius(scale: number, ageMs: number, durationMs: number): number {
  const t = Math.min(Math.max(ageMs / durationMs, 0), 1);
  const grow = 1 - Math.pow(1 - Math.min(t * 4, 1), 3);
  return 0.5 * scale * (0.6 + 0.6 * grow + 0.5 * t) * FIRE_BILLOW_FILL;
}

/** A smoke billow's drawn radius at life fraction `t`, at quad scale `scale`. */
export function flipbookSmokeRadius(scale: number, t: number): number {
  return 0.5 * scale * (0.55 + 1.3 * Math.sqrt(Math.min(Math.max(t, 0), 1))) * SMOKE_BILLOW_FILL;
}

/** The fire quad scale whose billow is `radiusTiles` across at `FIREBALL_MEASURE_MS`. */
export function fireballScaleFor(radiusTiles: number, durationMs: number = FIREBALL_DURATION_MS): number {
  return radiusTiles / flipbookFireRadius(1, FIREBALL_MEASURE_MS, durationMs);
}

/** How fast a smoke billow must leave to stand `heightTiles` up at `atS` seconds (drag and drift included). */
function smokeUpFor(heightTiles: number, atS: number): number {
  const reached = (1 - Math.exp(-SMOKE_DRAG * atS)) / SMOKE_DRAG;
  return Math.max(0, (heightTiles - SMOKE_RISE * atS) / reached);
}

/** The age the column's top is read at, seconds (the mock's 3 s frame). */
const COLUMN_READ_S = 3;
/**
 * GH-1962: a class that draws its blast from an EMITTER (`blast_from: 'emitter'`: grenade, mortar, direct_he, air_strike) stands the
 * emitter's smoke column at the class's own `dust.column_tiles`, read at the same 3 s as `classBlastRecipe`'s. The emitters
 * (`shell_impact`, `missile_impact`, `barrage_impact`, `air_strike_impact`) are shared across classes and power, and all carry one
 * rise (0.3 to 0.6 t/s), so before this every one of them drew the same ~1.2 t column whatever the class row said.
 *
 * It changes ONE field, the smoke layer's `velocity.up`: the top billow's speed, and the slowest at `EMITTER_COLUMN_SLOW_FRACTION`
 * of it. The shipped emitters used 0.5; 0.25 lets the column stand on the ground with a stem rather than float as a ball (the
 * tech-artist's read). Count, scale, alpha, tint, life, radial spread and delay are the emitter's own, so the DENSITY half of the
 * GH-1197 caps (a fixed number of billows of a fixed size and alpha) is untouched: `munitions.test.ts` pins every other field
 * equal. The COVERAGE half is NOT guaranteed by this: the same billows spread over a taller column overlap less, and a class that
 * draws ejecta jets (`jetsBody`) trails each billow along its rise, so a faster rise is a longer quad. Coverage and fill are
 * measured on the capture (GH-1962 PR comments), not assumed. A class with no `dust`, a recipe with no smoke
 * layer, or a class that draws its own row (`heavy_artillery`) returns the recipe it was given.
 */
export const EMITTER_COLUMN_SLOW_FRACTION = 0.25;
export function withClassColumn(recipe: readonly FlipbookLayerSpec[], row: MunitionClassRow): readonly FlipbookLayerSpec[] {
  if (row.blast_from !== 'emitter' || row.dust === undefined) return recipe;
  const top = smokeUpFor(row.dust.column_tiles, COLUMN_READ_S);
  const spread = row.dust.spread;
  return recipe.map((l) =>
    l.type === 'smoke' && l.at_ground !== true
      ? {
          ...l,
          velocity: {
            ...l.velocity,
            up: [EMITTER_COLUMN_SLOW_FRACTION * top, top] as [number, number],
            ...(spread !== undefined && spread > 0 ? { radial: [EMITTER_COLUMN_SLOW_FRACTION * spread * top, spread * top] as [number, number] } : {}),
          },
        }
      : l
  );
}

/** Column billows: quad scale `base + rand`, a little radial spread, a soot-dust tint (the mock's 0.4 toward gunmetal). */
const COLUMN_SCALE = { base: 1.1, rand: 1.2 } as const;
const COLUMN_TINT = 0.6;
/** The skirt starts at this fraction of the outer wave's reach (the mock's 2.5 of 3.84 t). */
const SKIRT_FROM = 0.65;
/** The skirt's billows are read at mid-life when sized. */
const SKIRT_SIZE_AT = 0.5;

/** The flipbook recipe of a class blast at splash `S`, built from the class row. Layer 0 is the fireball (the
 *  `scale_from` rule); then the lobes, the thrown dirt, the dust column and the dust skirt. The dirt gives way
 *  first to `flipbook_cap`. Spawned at power 0: every scale here is absolute. */
export function classBlastRecipe(row: MunitionClassRow, splash: number): FlipbookLayerSpec[] {
  const ratio = splash / row.reference_splash_tiles;
  // GH-1930: a small charge's fireball burns out sooner (its radius still measured at FIREBALL_MEASURE_MS).
  const fireballMs = row.fireball_life_ms ?? FIREBALL_DURATION_MS;
  const layers: FlipbookLayerSpec[] = [
    {
      type: 'fire', count: 1, delay_ms: [0, 0], duration_ms: [fireballMs, fireballMs],
      scale: { base: fireballScaleFor(munitionFireballTiles(row, splash), fireballMs) },
      velocity: { radial: [0, 0], up: [0.3, 0.3] },
    },
  ];
  const lobes = row.lobes;
  if (lobes && lobes.count > 0) {
    const radial = lobes.throw_tiles * ratio * FIRE_DRAG;
    layers.push({
      type: 'fire', count: lobes.count, delay_ms: [0, 20], duration_ms: [600, 800],
      scale: { base: lobes.scale_of_fireball }, scale_from: 'fireball',
      velocity: { radial: [radial, radial], up: [0.6, 1.6], ring: true, ring_jitter_rad: 0.4 },
    });
  }
  const dust = row.dust;
  const skirt = row.skirt;
  const columnCount = dust?.billows ?? 0;
  const skirtCount = skirt?.billows ?? 0;
  const fireCount = layers.reduce((n, l) => n + l.count, 0);
  const cap = row.flipbook_cap ?? Infinity;
  const clods = Math.min(Math.round(row.debris.clods * ratio * ratio), Math.max(0, cap - fireCount - columnCount - skirtCount));
  if (clods > 0) {
    const upMax = Math.sqrt(2 * DIRT_GRAVITY * row.debris.apex_tiles);
    const flightS = (2 * upMax) / DIRT_GRAVITY;
    const radialMax = (row.debris.throw_tiles * ratio) / flightS;
    const lifeMs = flightS * 1000;
    layers.push({
      type: 'dirt', count: clods, delay_ms: [0, 10], duration_ms: [lifeMs + 300, lifeMs + 700],
      scale: { base: 0.4, rand: 0.3 },
      velocity: { radial: [0.3 * radialMax, radialMax], up: [0.5 * upMax, upMax] },
      low_fraction: 0.5,
    });
  }
  if (dust && columnCount > 0) {
    layers.push({
      type: 'smoke', count: columnCount, delay_ms: [120, 40], duration_ms: [dust.life_ms[0], dust.life_ms[1]],
      scale: { base: COLUMN_SCALE.base, rand: COLUMN_SCALE.rand },
      velocity: { radial: [0.1, 0.4], up: [0.2, smokeUpFor(dust.column_tiles, COLUMN_READ_S)] },
      tint: COLUMN_TINT,
      ...(dust.alpha !== undefined ? { alpha: dust.alpha / FLIPBOOK_SMOKE_ALPHA } : {}),
    });
  }
  const ring = row.ring;
  if (skirt && skirtCount > 0 && ring) {
    const reach = ring.outer_k * splash;
    const unit = flipbookSmokeRadius(1, SKIRT_SIZE_AT);
    const [r0, r1] = skirt.radius_tiles;
    const far = Math.max(SKIRT_FROM * reach, reach - r1);
    layers.push({
      type: 'smoke', count: skirtCount, delay_ms: [ring.inner_ms, 6], duration_ms: [skirt.life_ms[0], skirt.life_ms[1]],
      scale: { base: r0 / unit, rand: (r1 - r0) / unit },
      velocity: { radial: [SKIRT_FROM * reach * SMOKE_DRAG, far * SMOKE_DRAG], up: [0, 0.1], ring: true, ring_jitter_rad: 0.3 },
      at_ground: true,
      tint: 1,
      alpha: skirt.alpha / FLIPBOOK_SMOKE_ALPHA,
    });
  }
  // GH-1918: a class that throws ejecta jets throws its clods AS the jets, and its body relaxes after them (`jetsBody`).
  return row.jets ? jetsBody(layers, undefined, row.jets.body) : layers;
}

/**
 * GH-3088: the burst of a round that explodes ON a wall, as flipbook layers: the class fireball (`munitionFireballTiles`, the
 * row's own size, so a 1.5 kg tank round is a ball about 3.7 m across) over `wall_burst.life_ms`, a short white core inside it for
 * `core_ms` (2 to 3 frames), both centred `offset_tiles` out along the face normal so the ball stands on the OUTSIDE of the wall
 * and not half buried in it. No lobes, ejecta, column or skirt: the pieces and the face dust are the hit's own, and the ground
 * blast's column would grow out of a wall. The fire type carries the HDR gain (`hdr-gains.ts`, `uFireGain`); nothing here sets one.
 * Empty for a class with no `wall_burst`.
 */
export function wallBurstRecipe(row: MunitionClassRow, splash: number): FlipbookLayerSpec[] {
  const wb = row.wall_burst;
  if (wb === undefined) return [];
  const scale = fireballScaleFor(munitionFireballTiles(row, splash), wb.life_ms);
  return [
    {
      type: 'fire', count: 1, delay_ms: [0, 0], duration_ms: [wb.life_ms, wb.life_ms],
      scale: { base: scale }, velocity: { radial: [0, 0], up: [0.15, 0.15] }, offset: { along_bore: wb.offset_tiles },
    },
    {
      type: 'fire', count: 1, delay_ms: [0, 0], duration_ms: [wb.core_ms, wb.core_ms],
      scale: { base: 0.45 }, scale_from: 'fireball', velocity: { radial: [0, 0], up: [0, 0] }, offset: { along_bore: wb.offset_tiles }, soot_tail: false,
    },
  ];
}

/** Instances a recipe spawns at full detail. */
export function recipeCount(layers: readonly FlipbookLayerSpec[]): number {
  return layers.reduce((n, l) => n + l.count, 0);
}
