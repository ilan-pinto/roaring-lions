// GH-2083: which class an asset belongs to, which variant of it this file is, and how often a player sees it. The class decides the reference it is
// compared with; the exposure weights its distance in the worst-twenty ranking. Both are PROPOSALS written down here so the lead and the tech-artist
// can change them in one place; the ledger prints every class and exposure it used.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

export type ArtClass =
  | 'infantry'
  | 'tracked_vehicle'
  | 'wheeled_vehicle'
  | 'aircraft'
  | 'drone'
  | 'building'
  | 'barrier'
  | 'tree'
  | 'rock'
  | 'ground_cover'
  | 'prop'
  | 'terrain_feature'
  | 'ground_tile'
  | 'portrait_character'
  | 'portrait_unit'
  | 'plate'
  | 'garage_closeup'
  | 'backdrop'
  | 'campaign_diorama'
  | 'vfx_mesh'
  | 'vfx_texture';

/** Classes that carry a band. The rest are listed and measured, with "no class reference" as the verdict. */
export const BANDED_CLASSES: readonly ArtClass[] = [
  'infantry', 'tracked_vehicle', 'wheeled_vehicle', 'aircraft', 'drone', 'building', 'barrier', 'tree', 'rock', 'ground_cover', 'prop', 'ground_tile', 'portrait_character', 'portrait_unit', 'plate', 'garage_closeup',
];

export type Variant = 'live' | 'wreck' | 'lod' | 'construction';

/** Vehicle GLBs by art class. The authored `mobility.wheeled` flag is NOT used: it is a movement rule (the D9 is `wheeled: true`), and the art class is what the thing looks like. */
const AIRCRAFT = new Set(['air_medevac_heli', 'heli_peten', 'heli_peten_gunship', 'heli_yanshuf']);
/** Small air: the four drones and the powered paraglider, a different construction and scale from a crewed helicopter. */
const DRONE = new Set(['attack_drone', 'drone_swarm', 'loiter_drone', 'paramotor', 'recon_drone']);
const WHEELED = new Set(['aa_remetz', 'apc_eitan', 'demo_tzav', 'gun_truck', 'jeep_shoded', 'rocket_battery', 'scout_shachaf', 'spg_cluster', 'spg_long_range', 'technical', 'veh_ambulance']);

/** The vehicles that MUST carry a team mark (`MARK_REQUIRED` in tools/validate_mesh_assets.py, pinned against it by a test). */
export const MARK_REQUIRED: ReadonlySet<string> = new Set(['mbt_lavi', 'mbt_lavi_camo', 'officer_armour', 'ifv_namer', 'apc_eitan', 'apc_kipod']);

/**
 * Infantry-class files whose figure is NOT a standing adult soldier, so a soldier's height says nothing about them: two lying casualties, a
 * robot dog and a child. The scale check does not judge them (its value reads null, not a wrong number).
 */
export const NOT_STANDING_ADULT: ReadonlySet<string> = new Set(['wounded_kdf', 'wounded_sarim', 'ugv_recon_dog', 'civilian_child']);

/** Structures that are a line of cover, not a volume: a different construction and scale from a house, so a different reference. */
const BARRIERS = new Set(['wall', 'fence', 'hesco', 'sandbag_post', 'sandbag_wall', 't_wall', 'compound_gate', 'compound_gate_ns',
  // GH-66 S2 (GH-73 B0)
  'concertina_wire', 'earth_berm', 'rubble_barricade', 'jersey_barrier']);

/** Which set of mesh files: the full one, or the half-size one a mission loads (`assets/meshes-half/`, GH-3179). */
export type AssetSet = 'full' | 'half';

export interface Classified {
  /** The ledger id: the path under assets/ without its extension. */
  id: string;
  set: AssetSet;
  cls: ArtClass;
  variant: Variant;
  /** The unit, structure or decor family this file belongs to (its base id), for the exposure lookup. */
  base: string;
}

/** `rel` is the path under `assets/`, with forward slashes. */
export function classify(rel: string): Classified {
  const half = rel.startsWith('meshes-half/');
  const full = classifyFull(half ? rel.replace(/^meshes-half\//, 'meshes/') : rel);
  return { ...full, id: rel.replace(/\.[a-z0-9]+$/, ''), set: half ? 'half' : 'full' };
}

/** A half file is the thing its full file is: same class, variant and base. */
function classifyFull(rel: string): Omit<Classified, 'id' | 'set'> {
  const id = rel.replace(/\.[a-z0-9]+$/, '');
  const parts = id.split('/');
  const name = parts[parts.length - 1];
  const variantOf = (n: string): { v: Variant; base: string } =>
    n.endsWith('_wreck') ? { v: 'wreck', base: n.slice(0, -6) }
      : n.endsWith('_construction') ? { v: 'construction', base: n.slice(0, -13) }
        : /_lod\d$/.test(n) ? { v: 'lod', base: n.replace(/_lod\d$/, '') }
          : { v: 'live', base: n };
  if (parts[0] === 'meshes') {
    const sub = parts.length === 3 ? parts[1] : '';
    if (sub === 'vehicles') return { cls: AIRCRAFT.has(name) ? 'aircraft' : DRONE.has(name) ? 'drone' : WHEELED.has(name) ? 'wheeled_vehicle' : 'tracked_vehicle', variant: 'live', base: name };
    if (sub === 'buildings') { const { v, base } = variantOf(name); return { cls: BARRIERS.has(base) ? 'barrier' : 'building', variant: v, base }; }
    if (sub === 'civilians') return { cls: 'infantry', variant: 'live', base: name };
    if (sub === 'props') return { cls: 'prop', variant: 'live', base: name };
    if (sub === 'backdrop') return { cls: 'backdrop', variant: 'live', base: name };
    if (sub === 'campaign') return { cls: 'campaign_diorama', variant: 'live', base: name };
    if (sub === 'vfx') return { cls: 'vfx_mesh', variant: 'live', base: name };
    if (sub === 'decor') {
      const { v, base } = variantOf(name);
      const fam = base.replace(/_\d+$/, '');
      const cls: ArtClass = ['tree', 'cedar', 'desert_tree', 'oak', 'willow', 'olive'].includes(fam) ? 'tree'
        : ['boulder', 'rock', 'slab'].includes(fam) ? 'rock'
          : fam === 'ditch' ? 'terrain_feature' : 'ground_cover';
      return { cls, variant: v, base: fam };
    }
    // A team at the top of assets/meshes: infantry, plus the one motorbike (wheeled).
    if (parts.length === 2) return { cls: name === 'moto_rpg' ? 'wheeled_vehicle' : 'infantry', variant: 'live', base: name };
  }
  if (parts[0] === 'textures') {
    if (/_tile$/.test(name) || parts[1] === 't2') return { cls: 'ground_tile', variant: 'live', base: name };
    return { cls: 'vfx_texture', variant: 'live', base: name };
  }
  if (parts[0] === 'ui') {
    if (parts[1] === 'portraits') return { cls: parts[2] === 'units' ? 'portrait_unit' : 'portrait_character', variant: 'live', base: name };
    if (parts[1] === 'plates') return { cls: 'plate', variant: 'live', base: name };
    if (parts[1] === 'garage') return { cls: 'garage_closeup', variant: 'live', base: name.replace(/_(armour|firepower|sensors)$/, '') };
  }
  throw new Error(`art-inspector: no class for ${rel}`);
}

// -- exposure ----------------------------------------------------------------------------------------------------------------------------------

/** How much of its life a variant is on screen, against the live asset: a wreck lies there after a fight, a construction frame for seconds. */
export const VARIANT_EXPOSURE: Readonly<Record<Variant, number>> = { live: 1, lod: 0.5, wreck: 0.25, construction: 0.1 };

export interface ExposureModel {
  /** Whole-word count of each id in data/missions + data/versus JSON. */
  occurrences: ReadonlyMap<string, number>;
  maxOccurrences: number;
  mapCount: number;
}

/** Count how many times each quoted id appears in the shipped missions and versus rules. */
export function loadExposureModel(root: string): ExposureModel {
  const counts = new Map<string, number>();
  let maps = 0;
  for (const dir of ['data/missions', 'data/versus']) {
    let files: string[] = [];
    try { files = readdirSync(path.join(root, dir)).filter((f) => f.endsWith('.json')); } catch { /* absent */ }
    for (const f of files) {
      const text = readFileSync(path.join(root, dir, f), 'utf8');
      for (const m of text.matchAll(/"([a-z][a-z0-9_]*)"/g)) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
    }
  }
  try { maps = readdirSync(path.join(root, 'data/maps')).filter((f) => f.endsWith('.json')).length; } catch { /* absent */ }
  const max = Math.max(1, ...[...counts.values()]);
  return { occurrences: counts, maxOccurrences: max, mapCount: maps };
}

/**
 * Exposure in 0..1. A unit: its occurrences in missions and versus rules, log-scaled against the most-fielded id (an asset in every mission reads
 * near 1). A building: the same, with a floor of 0.5 because a generic structure stands on most maps whether or not a mission names it. Decor, props,
 * ground tiles: on nearly every map, 0.9 for the family (its three variants share it); a prop is rarer, 0.3. A portrait follows its unit; a character portrait
 * is a briefing image, 0.3. A plate and a garage close-up are menu images, 0.2. Then the variant factor. These are proposals, not measurements.
 */
export function exposureOf(c: Classified, model: ExposureModel): number {
  const occ = model.occurrences.get(c.base) ?? 0;
  const unit = Math.log1p(occ) / Math.log1p(model.maxOccurrences);
  let base: number;
  switch (c.cls) {
    case 'infantry': case 'tracked_vehicle': case 'wheeled_vehicle': case 'aircraft': case 'drone': base = Math.max(0.05, unit); break;
    case 'building': case 'barrier': base = Math.max(0.5, unit); break;
    case 'tree': case 'rock': case 'ground_cover': base = 0.9 / 3; break;
    case 'terrain_feature': base = 0.4 / 3; break;
    case 'prop': base = 0.3; break;
    case 'ground_tile': base = 0.9 / 4; break;
    case 'portrait_unit': base = Math.max(0.05, unit) * 0.6; break;
    case 'portrait_character': base = 0.3; break;
    case 'plate': case 'garage_closeup': base = 0.2; break;
    default: base = 0.05;
  }
  return base * VARIANT_EXPOSURE[c.variant];
}
