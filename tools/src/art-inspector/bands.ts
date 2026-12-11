// GH-2083: choose the PROPOSED reference set (the medoid asset of each class) and build the band table from it. The lead passes or replaces the set;
// the choice here is a measurement, not a taste: the asset that sits closest to the rest of its class across the checks, so the band is where the
// roster already lives rather than at an outlier.
import { BANDED_CLASSES, type ArtClass } from './classify';
import { CHECKS, appliesTo, bandFor, judge, distanceOf, type Band, type CheckResult } from './checks';
import type { Measures } from './measure-asset';

export interface RosterEntry {
  id: string;
  cls: ArtClass;
  variant: string;
  m: Measures;
}

export interface ClassBands {
  cls: ArtClass;
  /** Ids of the proposed reference assets of the class. */
  reference: string[];
  /** Why this one: 'medoid' (n >= 3) or 'sole' (fewer than 3 live members). */
  basis: 'medoid' | 'sole';
  members: number;
  /** Few members (4 to 6, or fewer): the medoid and its bands are a thin sample, and the verdicts read with that. */
  lowSample: boolean;
  /** The reference is a mixed asset (baked hull, palette small parts): the family check is not judged for the class, because a band around "half baked" fits every asset. */
  mixedReference: boolean;
  bands: Band[];
}

/** A class of this many live members or fewer is a low sample: a medoid over 4 to 6 points is a choice among a handful. */
export const LOW_SAMPLE_MAX = 6;
/** A reference whose baked share sits between these is "mixed": the family check cannot judge against it. */
export const MIXED_FAMILY: readonly [number, number] = [0.1, 0.9];

const transform = (mode: 'log' | 'abs', v: number): number => (mode === 'log' ? Math.log(Math.max(v, 1e-9)) : v);

/** The values of one entry on the checks of its class, transformed to the axis each check measures on. */
function vector(e: RosterEntry): Map<string, number> {
  const out = new Map<string, number>();
  for (const c of CHECKS) {
    if (c.fixedHi !== undefined || !appliesTo(c, e.cls)) continue;
    const v = c.value(e.m);
    if (v !== null && !Number.isNaN(v)) out.set(c.id, transform(c.mode, v));
  }
  return out;
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
};

/** The medoid of a class: standardise each check by the class MAD (floored at the check's tolerance so a flat axis does not dominate), then take the member nearest the rest. */
export function chooseReference(members: readonly RosterEntry[]): { entry: RosterEntry; basis: 'medoid' | 'sole' } {
  const sorted = [...members].sort((a, b) => a.id.localeCompare(b.id));
  if (sorted.length < 3) return { entry: sorted[0], basis: 'sole' };
  const vecs = sorted.map(vector);
  const scale = new Map<string, number>();
  for (const c of CHECKS) {
    const xs = vecs.map((v) => v.get(c.id)).filter((x): x is number => x !== undefined);
    if (xs.length < 2) continue;
    const med = median(xs);
    const mad = median(xs.map((x) => Math.abs(x - med)));
    scale.set(c.id, Math.max(mad, c.mode === 'log' ? Math.log(c.tol) / 2 : c.tol / 2));
  }
  let best = 0, bestScore = Infinity;
  for (let i = 0; i < sorted.length; i++) {
    let total = 0;
    for (let j = 0; j < sorted.length; j++) {
      if (i === j) continue;
      let sum = 0, n = 0;
      for (const [id, s] of scale) {
        const a = vecs[i].get(id), b = vecs[j].get(id);
        if (a === undefined || b === undefined) continue;
        sum += ((a - b) / s) ** 2;
        n++;
      }
      total += n ? Math.sqrt(sum / n) : 3;
    }
    if (total < bestScore - 1e-12) { bestScore = total; best = i; }
  }
  return { entry: sorted[best], basis: 'medoid' };
}

/** Build the per-class band table from the live members of each banded class. */
export function buildBands(entries: readonly RosterEntry[], only?: ArtClass): Map<ArtClass, ClassBands> {
  const out = new Map<ArtClass, ClassBands>();
  for (const cls of BANDED_CLASSES) {
    if (only !== undefined && cls !== only) continue;
    const members = entries.filter((e) => e.cls === cls && e.variant === 'live');
    if (!members.length) continue;
    const { entry, basis } = chooseReference(members);
    const bands: Band[] = [];
    let mixedReference = false;
    for (const c of CHECKS) {
      if (!appliesTo(c, cls)) continue;
      const v = c.value(entry.m);
      if (c.id === 'family' && v !== null && v > MIXED_FAMILY[0] && v < MIXED_FAMILY[1]) { mixedReference = true; continue; }
      const b = bandFor(c, v, cls);
      if (b) bands.push(b);
    }
    out.set(cls, { cls, reference: [entry.id], basis, members: members.length, lowSample: members.length <= LOW_SAMPLE_MAX, mixedReference, bands });
  }
  return out;
}

export interface Judged {
  results: CheckResult[];
  distance: number;
  verdict: 'in register' | 'out of register' | 'cannot judge';
}

/** Judge one entry against its class's bands. A class with no band table (or no applicable value) is "cannot judge". */
export function judgeEntry(e: RosterEntry, bands: ReadonlyMap<ArtClass, ClassBands>): Judged {
  const cb = bands.get(e.cls);
  if (!cb) return { results: [], distance: 0, verdict: 'cannot judge' };
  const results: CheckResult[] = [];
  for (const c of CHECKS) {
    if (!appliesTo(c, e.cls)) continue;
    const band = cb.bands.find((b) => b.check === c.id);
    if (!band) continue;
    const v = c.value(e.m);
    if (v === null || Number.isNaN(v)) continue;
    results.push(judge(c, band, v));
  }
  if (!results.length) return { results, distance: 0, verdict: 'cannot judge' };
  return { results, distance: distanceOf(results), verdict: results.every((r) => r.inBand) ? 'in register' : 'out of register' };
}

/**
 * Judge a LIVE member against bands built WITHOUT it: the class's reference is chosen among the others, so the medoid is not judged against
 * itself (it reads distance 0 on every band it set, by construction) and one outlier does not pull the band toward itself. Any other variant
 * is not a candidate for a reference, so the filter leaves its class unchanged and its reading is its ordinary one.
 */
export function judgeLeaveOneOut(e: RosterEntry, entries: readonly RosterEntry[]): Judged {
  return judgeEntry(e, buildBands(entries.filter((x) => !(x.id === e.id && x.variant === 'live')), e.cls));
}
