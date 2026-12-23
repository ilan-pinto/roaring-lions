// The unit value gate's fixture (GH-2048): the synthetic ground the units stand on, and the table that sorts every unit type
// into the spec's classes. Pure data and one pure builder: no three, no DOM, no playwright, so the harness (Node), the page
// half (browser) and the tests all read the SAME coordinates. Nothing here is a file under data/maps/ and nothing random
// is drawn: a ground class is a rectangle of one terrain symbol, and a unit's site is a committed tile coordinate.
//
// Layout. One PATCH per ground class, side by side along x (PATCH_W tiles wide); `pages` rows of patches down y (PATCH_H each).
// A patch holds SLOT_COLS x SLOT_ROWS sites SLOT_SPACING tiles apart, the first one PATCH_MARGIN tiles inside the patch edge,
// so a unit's ground reference (a few tenths of a tile past the body at the default zoom) never reaches the next ground class
// and no two annuli overlap. A roster longer than SLOTS_PER_PAGE takes another page: the same ground classes again, further down.
//
// Ground classes. The tile symbols a unit really stands on: open `.`, the three cover levels `1` `2` `3`, and the road `r`. The
// spec also names an exposed-rock composite on arid and highland (the height blend): it cannot be isolated on a flat fixture
// without building a slope whose lighting then differs from every other column, so it is listed here as NOT isolated and the
// table prints it as such rather than guess (spec section 3: "the table says so").

import type { MapJson, TerrainTheme } from '@lions/data';

/** The four themes a shipped map names, in table order. Each is read at its own default light (day) and the `high` preset. */
export const THEMES: readonly TerrainTheme[] = ['arid', 'highland', 'green', 'wetland'];

export interface GroundClass {
  readonly id: string;
  /** The terrain symbol of the patch, or null for a class the fixture cannot isolate. */
  readonly symbol: string | null;
  readonly what: string;
}

export const GROUND_CLASSES: readonly GroundClass[] = [
  { id: 'open', symbol: '.', what: 'open ground' },
  { id: 'cover1', symbol: '1', what: 'cover 1 (scrub)' },
  { id: 'cover2', symbol: '2', what: 'cover 2 (scrub)' },
  { id: 'cover3', symbol: '3', what: 'cover 3 (scrub)' },
  { id: 'road', symbol: 'r', what: 'road (a filled patch, wider than any shipped road)' },
  { id: 'rock', symbol: null, what: 'exposed rock (height-blend composite): NOT ISOLATED on a flat fixture' },
];

/** The classes the fixture builds a patch for, in column order. */
export const ISOLATED_GROUNDS: readonly GroundClass[] = GROUND_CLASSES.filter((g) => g.symbol !== null);

export const SLOT_COLS = 5;
export const SLOT_ROWS = 4;
export const SLOTS_PER_PAGE = SLOT_COLS * SLOT_ROWS;
/** Tiles between two sites. */
export const SLOT_SPACING = 3;
/** Tiles from a patch edge to its first site (and from its last site to the opposite edge, less the half tile of the centre). */
export const PATCH_MARGIN = 3;
export const PATCH_W = SLOT_COLS * SLOT_SPACING + PATCH_MARGIN;
export const PATCH_H = SLOT_ROWS * SLOT_SPACING + PATCH_MARGIN;

export function pagesFor(unitCount: number): number {
  return Math.max(1, Math.ceil(unitCount / SLOTS_PER_PAGE));
}

/** The fixture map for one theme and a roster of `pages` pages. A literal `MapJson`, handed to `parseMap`; never written to disk. */
export function fixtureMapJson(theme: TerrainTheme, pages: number): MapJson {
  const width = ISOLATED_GROUNDS.length * PATCH_W;
  const height = pages * PATCH_H;
  const rows: string[] = [];
  for (let y = 0; y < height; y++) {
    let row = '';
    for (const g of ISOLATED_GROUNDS) row += (g.symbol as string).repeat(PATCH_W);
    rows.push(row);
  }
  return { id: `value_gate_fixture_${theme}`, name: 'Value gate fixture', width, height, rows, terrain: theme };
}

export interface Site {
  /** Tile coordinates of the site's CENTRE (x.5, y.5). */
  readonly x: number;
  readonly y: number;
}

/** The site of slot `slot` on page `page` in ground column `groundIndex` (an index into ISOLATED_GROUNDS). */
export function siteOf(groundIndex: number, page: number, slot: number): Site {
  if (slot < 0 || slot >= SLOTS_PER_PAGE) throw new Error(`slot ${slot} is outside 0..${SLOTS_PER_PAGE - 1}`);
  const col = slot % SLOT_COLS;
  const row = Math.floor(slot / SLOT_COLS);
  return {
    x: groundIndex * PATCH_W + PATCH_MARGIN + SLOT_SPACING * col + 0.5,
    y: page * PATCH_H + PATCH_MARGIN + SLOT_SPACING * row + 0.5,
  };
}

/** The middle of a patch's sites, where the camera looks for that (ground, page) frame. */
export function patchCentre(groundIndex: number, page: number): Site {
  return {
    x: groundIndex * PATCH_W + PATCH_MARGIN + (SLOT_SPACING * (SLOT_COLS - 1)) / 2 + 0.5,
    y: page * PATCH_H + PATCH_MARGIN + (SLOT_SPACING * (SLOT_ROWS - 1)) / 2 + 0.5,
  };
}

// ---------------------------------------------------------------------------------------------------------------------------
// The roster
// ---------------------------------------------------------------------------------------------------------------------------

export type UnitClass = 'infantry' | 'light' | 'carrier' | 'tank' | 'artillery_support' | 'aircraft';
export const UNIT_CLASSES: readonly UnitClass[] = ['infantry', 'light', 'carrier', 'tank', 'artillery_support', 'aircraft'];

export const CLASS_LABEL: Readonly<Record<UnitClass, string>> = {
  infantry: 'infantry',
  light: 'light vehicle',
  carrier: 'carrier (APC, IFV)',
  tank: 'tank',
  artillery_support: 'artillery and support',
  aircraft: 'aircraft',
};

/**
 * Every fielded unit type with a mesh, by class (spec section 3). Excluded on purpose, and pinned by the fixture test:
 * `civilians`, `wounded_kdf` and `wounded_sarim` (not fighting types) and `drone_swarm` (an instanced swarm batch, not a unit
 * mesh; it has its own capture, `pnpm e6:capture`). The Sarim fields no tank, so the tank class has KDF types only.
 */
export const UNIT_CLASS_OF: Readonly<Record<string, UnitClass>> = {
  // KDF
  inf_squad: 'infantry',
  inf_grenadier: 'infantry',
  inf_medic_squad: 'infantry',
  at_team: 'infantry',
  at_nlos_team: 'infantry',
  sniper_team: 'infantry',
  breach_team: 'infantry',
  demo_squad: 'infantry',
  yahalom_squad: 'infantry',
  recon_zikit: 'infantry',
  officer_infantry: 'infantry',
  officer_fires: 'infantry',
  officer_engineer: 'infantry',
  jeep_shoded: 'light',
  scout_shachaf: 'light',
  apc_eitan: 'carrier',
  apc_kipod: 'carrier',
  ifv_namer: 'carrier',
  veh_ambulance: 'carrier',
  mbt_lavi: 'tank',
  mbt_lavi_camo: 'tank',
  officer_armour: 'tank',
  mortar_team: 'artillery_support',
  spg_long_range: 'artillery_support',
  spg_cluster: 'artillery_support',
  aa_remetz: 'artillery_support',
  dozer_d9: 'artillery_support',
  demo_tzav: 'artillery_support',
  ugv_recon_dog: 'artillery_support',
  heli_peten: 'aircraft',
  heli_peten_gunship: 'aircraft',
  heli_yanshuf: 'aircraft',
  air_medevac_heli: 'aircraft',
  recon_drone: 'aircraft',
  attack_drone: 'aircraft',
  // Sarim, Ashwar and Rif
  militia_cell: 'infantry',
  sarim_rifles: 'infantry',
  charge_squad: 'infantry',
  atgm_cell: 'infantry',
  rpg_team: 'infantry',
  recoilless_team: 'infantry',
  manpad_team: 'infantry',
  digger_crew: 'infantry',
  technical: 'light',
  gun_truck: 'light',
  moto_rpg: 'light',
  mortar_crew: 'artillery_support',
  rocket_battery: 'artillery_support',
  loiter_drone: 'aircraft',
  paramotor: 'aircraft',
};

/** Unit type ids in the table above, in table order. */
export const ALL_UNIT_TYPES: readonly string[] = Object.keys(UNIT_CLASS_OF);

/**
 * The default roster: at least one type per class per faction that fields one, and the types the spec names (the Lavi and its
 * ambush variant, the Namer and Eitan, a jeep, a technical, a moto). 20 types: exactly one page of a patch.
 */
export const DEFAULT_ROSTER: readonly string[] = [
  'inf_squad',
  'at_team',
  'militia_cell',
  'sarim_rifles',
  'jeep_shoded',
  'technical',
  'moto_rpg',
  'apc_eitan',
  'ifv_namer',
  'mbt_lavi',
  'mbt_lavi_camo',
  'mortar_team',
  'spg_long_range',
  'dozer_d9',
  'mortar_crew',
  'rocket_battery',
  'heli_peten',
  'recon_drone',
  'loiter_drone',
  'paramotor',
];
