// GH-2083: the checks, the bands and the verdict. A check is a number read from `Measures` and a band around the class reference's value. The tolerances
// below are PROPOSALS (each with its reason), applied to a PROPOSED reference set the lead has yet to pass; nothing here is a ruling. A band moves only
// by the lead's ruling from a mock (art-inspector.md, "What you must not do"): to change one, change the tolerance here and re-run, never an asset's row.
import type { ArtClass } from './classify';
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
  why: string;
  value: (m: Measures) => number | null;
  /** Which classes carry the check; the value must also be non-null. */
  classes: readonly ArtClass[] | 'all' | 'unit_glb' | 'image';
}

const UNIT_GLB_CLASSES: readonly ArtClass[] = ['infantry', 'tracked_vehicle', 'wheeled_vehicle', 'aircraft', 'drone'];
const GLB_CLASSES: readonly ArtClass[] = ['infantry', 'tracked_vehicle', 'wheeled_vehicle', 'aircraft', 'drone', 'building', 'barrier', 'tree', 'rock', 'ground_cover', 'prop'];
const IMAGE_CLASSES: readonly ArtClass[] = ['ground_tile', 'portrait_character', 'portrait_unit', 'plate', 'garage_closeup'];

const familyValue = (m: Measures): number | null => (m.kind !== 'glb' ? null : m.family === 'baked' ? 1 : m.family === 'mixed' ? 0.5 : 0);

export const CHECKS: readonly CheckDef[] = [
  {
    id: 'family', label: 'Texture family (baked / mixed / flat)', unit: '1 = Meshy bake, 0.5 = mixed, 0 = palette', mode: 'abs', tol: 0.55, side: 'both',
    why: 'the v0.136.0 finding: photo-baked vehicles beside flat low-poly trees and rocks. A flat asset beside a baked reference (or the reverse) is the two-families tell; a mixed asset (baked hull, palette small parts) is within reach of either.',
    value: familyValue, classes: GLB_CLASSES,
  },
  {
    id: 'texel_density', label: 'Texel density', unit: 'px per metre', mode: 'log', tol: 1.5, side: 'both',
    why: 'the main cause of "two families": the same stretch of armour drawn at 140 px/m beside a figure at 950 px/m. x1.5 is the least step the eye separates at play zoom.',
    value: (m) => m.texelDensity, classes: GLB_CLASSES,
  },
  {
    id: 'albedo_luma', label: 'Albedo value (mean linear luminance)', unit: 'linear 0..1', mode: 'log', tol: 1.6, side: 'both',
    why: 'rts-art-direction: no near-black, no near-white, one value register per class. x1.6 is about one stop and a half of albedo.',
    value: (m) => m.albedoLuma, classes: [...GLB_CLASSES, ...IMAGE_CLASSES],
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
    id: 'bake_tell', label: 'Baked light (ln top / underside, like colours)', unit: 'ln ratio, 0 = none', mode: 'abs', tol: 0.12, side: 'both',
    why: 'light painted into the texture double-lights under the game sun. 0.12 is a 13% brighter top than underside on the same colour.',
    value: (m) => m.bakeTell, classes: GLB_CLASSES,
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
    id: 'mirror', label: 'Mirroring artefact (flip correlation)', unit: 'Pearson r', mode: 'abs', tol: 0, side: 'upper', fixedHi: 0.5,
    why: 'a genuine bake of an asymmetric object correlates with its own flip near 0 (the roster reads -0.06..0.31); over 0.5 is a half pasted twice. A fixed limit, not relative to a reference.',
    value: (m) => m.mirror, classes: [...GLB_CLASSES, ...IMAGE_CLASSES],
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
    id: 'figure_height', label: 'Scale: figure height', unit: 'metres', mode: 'log', tol: 1.25, side: 'both',
    why: 'a soldier is 1.6 to 1.9 m in the real world and at 3 m a tile; x1.25 around the reference keeps a squad one height.',
    value: (m) => m.heightM, classes: ['infantry'],
  },
  {
    id: 'team_fraction', label: 'Team colour: area share of the mark', unit: 'share of surface', mode: 'abs', tol: 0.01, side: 'both',
    why: 'the team-mark rules: about 2% of the hull (CLAUDE.md, Team mark L3). A textured vehicle with no mark reads 0.',
    value: (m) => (m.family === 'flat' ? null : (m.teamFraction ?? 0)), classes: ['tracked_vehicle', 'wheeled_vehicle'],
  },
  {
    id: 'runtime_metalness', label: 'Metalness the runtime applies', unit: '0..1', mode: 'abs', tol: 0, side: 'upper', fixedHi: 0.7,
    why: 'CLAUDE.md, the three.js backend: metal is capped at 0.7 now the scene has a sky environment (0.45 without one).',
    value: (m) => m.runtimeMetalness, classes: ['infantry', 'tracked_vehicle', 'wheeled_vehicle', 'aircraft', 'drone'],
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

export interface Band {
  check: string;
  /** The class reference value (median over the class's reference assets). null for a fixed limit. */
  ref: number | null;
  lo: number | null;
  hi: number | null;
}

/** The band of one check around a reference value. A log band is [ref / tol, ref x tol]; an abs band [ref - tol, ref + tol]; `upper` drops the low side. */
export function bandFor(c: CheckDef, ref: number | null): Band | null {
  if (c.fixedHi !== undefined) return { check: c.id, ref: null, lo: null, hi: c.fixedHi };
  if (ref === null || Number.isNaN(ref)) return null;
  if (c.mode === 'log') {
    if (ref <= 0) return null;
    return { check: c.id, ref, lo: c.side === 'upper' ? null : ref / c.tol, hi: ref * c.tol };
  }
  return { check: c.id, ref, lo: c.side === 'upper' ? null : ref - c.tol, hi: ref + c.tol };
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
