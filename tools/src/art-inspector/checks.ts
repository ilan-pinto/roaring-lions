// GH-2083: the checks, the bands and the verdict. A check is a number read from `Measures` and a band. TWO KINDS of band, labelled on every band:
//   STANDING  the band is centred on something outside the roster (a physical target in `anchor`, or a fixed limit in `fixedHi`): adopted by the lead's
//             delegation on 8 Dec, report-only. These are the six: baked light 0 +/- 0.15, team mark 1.0 to 2.5%, authored metalness <= 0.7, figure
//             height 1.46 to 2.1 m, military albedo 0.069 to 0.176, mirror <= 0.35.
//   PROPOSED  the band is a tolerance around the class's proposed reference asset (the medoid): it measures consistency with today's roster, not
//             realism, and it is NOT adopted (it failed leave-one-out on most of the roster, so the reference set is provisional). A class of six or
//             fewer live members gets no proposed band at all, and the texture family of a class split between the two families is left open.
// Nothing gates on a band, standing or proposed. A band moves only by the lead's ruling from a mock (art-inspector.md, "What you must not do"): to
// change one, change the tolerance here and re-run, never an asset's row.
import type { ArtClass } from './classify';
import { ENV_METAL_CAP } from '../../../packages/render/src/three/environment-classes';
import type { Measures } from './measure-asset';

export type Mode = 'log' | 'abs';

export interface CheckDef {
  id: string;
  label: string;
  unit: string;
  mode: Mode;
  /** log: the factor the value may sit above or below the reference by (1.5 = x1.5 or /1.5). abs: the distance in the value's own unit. */
  tol: number;
  /** `upper`: only a value ABOVE the reference fails (saturation, near-black, seams: lower is never a defect). */
  side: 'both' | 'upper';
  /** A band that does not depend on the class reference: the value must stay at or under it. */
  fixedHi?: number;
  /**
   * A PHYSICAL TARGET per class: the band is centred here, not on the class's proposed reference asset. A band that is the reference's own value
   * measures only consistency with today's roster; one with an anchor measures the asset against something outside the roster (a de-lit bake
   * reads 0, a mark covers 1.0 to 2.5%, olive drab paint is 0.11 linear). An anchored band is a STANDING band.
   */
  anchor?: Partial<Record<ArtClass, number>>;
  why: string;
  value: (m: Measures) => number | null;
  /** Which classes carry the check; the value must also be non-null. */
  classes: readonly ArtClass[] | 'all' | 'unit_glb' | 'image';
}

const UNIT_GLB_CLASSES: readonly ArtClass[] = ['infantry', 'tracked_vehicle', 'wheeled_vehicle', 'aircraft', 'drone'];
const GLB_CLASSES: readonly ArtClass[] = ['infantry', 'tracked_vehicle', 'wheeled_vehicle', 'aircraft', 'drone', 'building', 'barrier', 'tree', 'rock', 'ground_cover', 'prop'];
const IMAGE_CLASSES: readonly ArtClass[] = ['ground_tile', 'portrait_character', 'portrait_unit', 'plate', 'garage_closeup'];

/** The share of the live triangles that carry a Meshy bake: 1 a baked asset, 0 a flat palette one, between a mixed one. */
const familyValue = (m: Measures): number | null => (m.kind !== 'glb' ? null : m.texturedShare);

/** The team mark's standing band, [0.01, 0.025]. Pinned by a test against TEAM_FRACTION_BAND (the contract the mark pass gates on): the inspector's floor may sit at or below the contract's, never above. */
export const TEAM_BAND: readonly [number, number] = [0.01, 0.025];
const TEAM_BAND_CENTRE = (TEAM_BAND[0] + TEAM_BAND[1]) / 2;
const TEAM_BAND_HALF = (TEAM_BAND[1] - TEAM_BAND[0]) / 2;

export const CHECKS: readonly CheckDef[] = [
  {
    id: 'family', label: 'Texture family (share of the surface that carries a bake)', unit: '1 = Meshy bake, 0 = palette', mode: 'abs', tol: 0.35, side: 'both',
    why: 'the v0.136.0 finding: photo-baked vehicles beside flat low-poly trees and rocks. The share of live triangles that carry a bake: a flat asset beside a baked reference (or the reverse) is the two-families tell and fails at any reference; a mixed asset (baked hull, palette small parts) is within reach of a baked one. It used to read 0 / 0.5 / 1 with a band of 0.55, which a mixed reference widened to cover every asset (-0.05 to 1.05): a check that could not fail.',
    value: familyValue, classes: GLB_CLASSES,
  },
  {
    id: 'texel_density', label: 'Texel density', unit: 'px per metre', mode: 'log', tol: 1.5, side: 'both',
    why: 'the main cause of "two families": the same stretch of armour drawn at 140 px/m beside a figure at 950 px/m. x1.5 is the least step the eye separates at play zoom.',
    value: (m) => m.texelDensity, classes: GLB_CLASSES,
  },
  {
    id: 'albedo_luma', label: 'Albedo value (mean linear luminance)', unit: 'linear 0..1', mode: 'log', tol: 1.6, side: 'both',
    why: 'rts-art-direction: no near-black, no near-white, one value register per class. x1.6 is about one stop and a half of albedo. Anchored for the military classes on the skill\'s olive drab paint, about 0.11 linear (materials-and-lighting.md section 2: FS 34087, +-0.03 between swatches); the others measure consistency with the proposed reference. A flat asset\'s albedo is its palette colour as the runtime draws it (palette.ts).',
    value: (m) => m.albedoLuma, classes: [...GLB_CLASSES, ...IMAGE_CLASSES],
    anchor: { infantry: 0.11, tracked_vehicle: 0.11, wheeled_vehicle: 0.11, aircraft: 0.11 },
  },
  {
    id: 'albedo_sat', label: 'Albedo saturation (95th percentile HSV)', unit: '0..1', mode: 'abs', tol: 0.1, side: 'upper',
    why: 'the skill: saturation not above the reference; an over-saturated asset shouts on the muted ground. Lower is never a defect.',
    value: (m) => m.satP95, classes: [...GLB_CLASSES, ...IMAGE_CLASSES],
  },
  {
    id: 'near_black', label: 'Near-black share (linear luma < 0.02)', unit: 'share of texels', mode: 'abs', tol: 0.1, side: 'upper',
    why: 'a blocked-up bake loses its form at play zoom and under the sun-side light.',
    value: (m) => m.nearBlack, classes: [...GLB_CLASSES, ...IMAGE_CLASSES],
  },
  {
    id: 'bake_tell', label: 'Baked light (slope of ln luma on the normal, like colours)', unit: 'ln luma per unit of ny, 0 = none', mode: 'abs', tol: 0.15, side: 'both',
    why: 'light painted into the texture double-lights under the game sun. Anchored on 0, the physical target: a de-lit albedo does not know which way the surface faces. A copy lit from above reads 0.75 and more; the shipped bakes read -0.06 to 0.30. Band +-0.15 is a 35% brighter top than underside on the same colour. Why buildings read both signs (-0.27 to 0.30): a roof and a wall of the same hue and saturation bin can be different materials (pump_house: roof luma 0.14 against wall 0.24 at saturation 0.16 and 0.18), so a dark roof reads as a NEGATIVE slope that is albedo, not light. On a building a reading outside the band is a reason to look at it, not proof of a baked sun.',
    value: (m) => m.bakeTell, classes: GLB_CLASSES,
    anchor: Object.fromEntries(GLB_CLASSES.map((c) => [c, 0])) as Partial<Record<ArtClass, number>>,
  },
  {
    id: 'detail_hf', label: 'Detail frequency (high-pass RMS per texel)', unit: 'luma 0..1', mode: 'log', tol: 1.6, side: 'both',
    why: 'blurry beside sharp fails, noisy beside clean fails. x1.6 in RMS is a visible step in micro-contrast.',
    value: (m) => m.detailHf, classes: [...GLB_CLASSES, ...IMAGE_CLASSES],
  },
  {
    id: 'detail_edge', label: 'Edge density (gradient > 0.03)', unit: 'share of texels', mode: 'abs', tol: 0.06, side: 'both',
    why: 'the companion to the high-pass RMS: how much of the texture is edge, not just how hard the edges are.',
    value: (m) => m.detailEdge, classes: [...GLB_CLASSES, ...IMAGE_CLASSES],
  },
  {
    id: 'mirror', label: 'Mirroring artefact (flip correlation)', unit: 'Pearson r', mode: 'abs', tol: 0, side: 'upper', fixedHi: 0.35,
    why: 'a genuine bake or tile of an asymmetric object correlates with its own flip near 0 (the shipped bakes read -0.12 to 0.29, the tiles up to 0.21); a half pasted twice reads 0.7 and more. The limit sits 0.06 above the highest honest reading, so it can fail on a real asset. It was 0.5, and it was also judged on portraits, plates and close-ups, which are a centred object photographed on a plain ground and correlate with their flip by construction (0.5 to 0.9): that read 46 of 47 close-ups as defects. Now the textures of GLBs and ground tiles only.',
    value: (m) => m.mirror, classes: [...GLB_CLASSES, 'ground_tile'],
  },
  {
    id: 'seam_step', label: 'Texture seam step', unit: 'sRGB distance 0..1', mode: 'abs', tol: 0.03, side: 'upper',
    why: 'a colour step across an edge that is smooth in the mesh but split in UV space draws as a stitched line.',
    value: (m) => m.seamStep, classes: GLB_CLASSES,
  },
  {
    id: 'tris_per_m2', label: 'Triangle register', unit: 'triangles per m2 of surface', mode: 'log', tol: 2.5, side: 'both',
    why: 'the geometry register of the class (infantry 3,400/m2 beside a tank at 61/m2 is by design, so the band is per class). x2.5 allows a detailed variant, not a different construction.',
    value: (m) => m.trisPerM2, classes: GLB_CLASSES,
  },
  {
    id: 'hard_edge', label: 'Faceting (share of edges over 40 degrees)', unit: 'share of internal edges', mode: 'abs', tol: 0.2, side: 'both',
    why: 'faceting where the reference is smooth (or the reverse). 0.2 separates a hard-surface vehicle (0.33) from a rounded organic form (0.0x).',
    value: (m) => m.hardEdge, classes: GLB_CLASSES,
  },
  {
    id: 'footprint', label: 'Scale: footprint', unit: 'tiles (1 tile = 3 m)', mode: 'log', tol: 1.8, side: 'both',
    why: 'relative scale against the class reference in one frame. x1.8 admits an APC beside a tank and refuses a toy.',
    value: (m) => m.footprintTiles, classes: ['tracked_vehicle', 'wheeled_vehicle', 'aircraft', 'drone'],
  },
  {
    id: 'figure_height', label: 'Scale: figure height (per figure)', unit: 'metres', mode: 'log', tol: 1.2, side: 'both',
    why: 'a soldier is 1.5 to 1.9 m; anchored on 1.75 m (x1.2 is 1.46 to 2.1 m) at 3 m a tile. Measured per figure (the median over the figures of a team, from the skin\'s `f<N>_` joints, which only inf_squad carries today), not by the team mesh\'s bounding box.',
    value: (m) => m.figureHeightM, classes: ['infantry'],
    anchor: { infantry: 1.75 },
  },
  {
    id: 'team_fraction', label: 'Team colour: area share of the mark (measured)', unit: 'share of the surface', mode: 'abs', tol: TEAM_BAND_HALF, side: 'both',
    why: 'the drawn band of the team mark, 1.0 to 2.5% (TEAM_FRACTION_BAND [0.01, 0.025]; GH-2113 moves the floor from 1.5% to 1.0%, so the band is centred on 1.75% with half-width 0.75 points; the 2.5% ceiling is today\'s gate, CLAUDE.md Team mark L3). MEASURED from the mark\'s boxes and the geometry on the basis the mark declares, not read from the number the mark pass wrote. A vehicle that must carry a mark (MARK_REQUIRED) and has none reads 0; one that need not is not judged.',
    value: (m) => (m.markRequired || m.teamMark ? (m.teamFraction ?? 0) : null), classes: ['tracked_vehicle', 'wheeled_vehicle'],
    anchor: { tracked_vehicle: TEAM_BAND_CENTRE, wheeled_vehicle: TEAM_BAND_CENTRE },
  },
  {
    id: 'authored_metalness', label: 'Metalness authored (before the environment cap)', unit: '0..1', mode: 'abs', tol: 0, side: 'upper', fixedHi: ENV_METAL_CAP,
    why: 'CLAUDE.md, the three.js backend: metal is capped at 0.7 now the scene has a sky environment (0.45 without one), and a clamp doing real work is a defect. The value is what the asset ASKS for before the cap (the role table\'s row for a metal class, a metal-roughness map\'s own mean for any other), at its most metal surface; the runtime value is the table already clamped, so judging that could never fail.',
    value: (m) => m.authoredMetalness, classes: ['infantry', 'tracked_vehicle', 'wheeled_vehicle', 'aircraft', 'drone'],
  },
];

export const checkById = (id: string): CheckDef => {
  const c = CHECKS.find((x) => x.id === id);
  if (!c) throw new Error(`art-inspector: no check ${id}`);
  return c;
};

export function appliesTo(c: CheckDef, cls: ArtClass): boolean {
  if (c.classes === 'all') return true;
  if (c.classes === 'unit_glb') return UNIT_GLB_CLASSES.includes(cls);
  if (c.classes === 'image') return IMAGE_CLASSES.includes(cls);
  return c.classes.includes(cls);
}

// -- bands -------------------------------------------------------------------------------------------------------------------------------------

export type BandStatus = 'standing' | 'proposed';

export interface Band {
  check: string;
  /** true when the band is centred on a physical target (`CheckDef.anchor`) and not on the class's proposed reference asset. */
  anchored?: boolean;
  /** `standing`: anchored or a fixed limit (adopted, report-only). `proposed`: around the provisional reference asset (not adopted). */
  status: BandStatus;
  /** The class reference value (median over the class's reference assets). null for a fixed limit. */
  ref: number | null;
  lo: number | null;
  hi: number | null;
}

/** The band of one check around a reference value. A log band is [ref / tol, ref x tol]; an abs band [ref - tol, ref + tol]; `upper` drops the low side. */
export function bandFor(c: CheckDef, refValue: number | null, cls?: ArtClass): Band | null {
  if (c.fixedHi !== undefined) return { check: c.id, status: 'standing', ref: null, lo: null, hi: c.fixedHi };
  const target = cls !== undefined ? c.anchor?.[cls] : undefined;
  const ref = target ?? refValue;
  const anchored = target !== undefined;
  if (ref === null || Number.isNaN(ref)) return null;
  if (c.mode === 'log') {
    if (ref <= 0) return null;
    return { check: c.id, status: anchored ? 'standing' : 'proposed', ref, anchored, lo: c.side === 'upper' ? null : ref / c.tol, hi: ref * c.tol };
  }
  return { check: c.id, status: anchored ? 'standing' : 'proposed', ref, anchored, lo: c.side === 'upper' ? null : ref - c.tol, hi: ref + c.tol };
}

export interface CheckResult {
  check: string;
  value: number;
  ref: number | null;
  lo: number | null;
  hi: number | null;
  /** Deviation in band half-widths: 0 on the reference, 1 on a band edge, above 1 out of band. */
  d: number;
  inBand: boolean;
}

/** Judge one value against one band. */
export function judge(c: CheckDef, band: Band, value: number): CheckResult {
  let d: number;
  if (c.fixedHi !== undefined) {
    d = value <= c.fixedHi ? 0 : 1 + (value - c.fixedHi) / Math.max(0.05, c.fixedHi);
  } else if (c.mode === 'log') {
    const ref = band.ref as number;
    const dev = value > 0 ? Math.log(value / ref) : -Infinity;
    const half = Math.log(c.tol);
    d = c.side === 'upper' ? Math.max(0, dev) / half : Math.abs(dev) / half;
  } else {
    const ref = band.ref as number;
    d = c.side === 'upper' ? Math.max(0, value - ref) / c.tol : Math.abs(value - ref) / c.tol;
  }
  if (!Number.isFinite(d)) d = 99;
  return { check: c.id, value, ref: band.ref, lo: band.lo, hi: band.hi, d, inBand: d <= 1 };
}

/** The distance of an asset from its class reference: the RMS of its checks' deviations, each capped at 6 so one broken measure cannot bury the rest. */
export function distanceOf(results: readonly CheckResult[]): number {
  if (!results.length) return 0;
  return Math.sqrt(results.reduce((a, r) => a + Math.min(r.d, 6) ** 2, 0) / results.length);
}
