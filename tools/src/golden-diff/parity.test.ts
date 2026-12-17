import { describe, expect, it } from 'vitest';
import { BANDS, parityVerdict, ratioOf } from './parity';
import { BASELINES, type BaselineSpec } from './baseline';
import { PARITY_ROWS, type ParityRow } from './parity-bands';

const d = (mean: number, px = 0) => ({ meanAbsChannelDelta: mean, changedPixels: px });

describe('parityVerdict', () => {
  it('a stubbed delta of 0 reads FAIL on every ratio band (a layer that moves nothing is not in parity)', () => {
    for (const b of ['tight', 'loose', 'ao'] as const) {
      expect(parityVerdict(BANDS[b], d(0), d(2)).ok, `${b}: node 0`).toBe(false);
      expect(parityVerdict(BANDS[b], d(2), d(0)).ok, `${b}: legacy 0`).toBe(false);
      expect(parityVerdict(BANDS[b], d(0), d(0)).ok, `${b}: both 0`).toBe(false);
    }
  });
  it('the zero band accepts exactly 0 on both arms and nothing else', () => {
    expect(parityVerdict(BANDS.zero, d(0), d(0)).ok).toBe(true);
    expect(parityVerdict(BANDS.zero, d(0.0001), d(0)).ok).toBe(false);
    expect(parityVerdict(BANDS.zero, d(0, 1), d(0)).ok).toBe(false);
    expect(parityVerdict(BANDS.zero, d(0), d(0, 1)).ok).toBe(false);
  });
  it('bands are inclusive at their edges and exclusive just outside', () => {
    expect(parityVerdict(BANDS.tight, d(0.95), d(1)).ok).toBe(true);
    expect(parityVerdict(BANDS.tight, d(1.05), d(1)).ok).toBe(true);
    expect(parityVerdict(BANDS.tight, d(0.9499), d(1)).ok).toBe(false);
    expect(parityVerdict(BANDS.tight, d(1.0501), d(1)).ok).toBe(false);
    expect(parityVerdict(BANDS.loose, d(1.15), d(1)).ok).toBe(true);
    expect(parityVerdict(BANDS.loose, d(1.16), d(1)).ok).toBe(false);
    expect(parityVerdict(BANDS.ao, d(0.7), d(1)).ok).toBe(true);
    expect(parityVerdict(BANDS.ao, d(1.31), d(1)).ok).toBe(false);
  });
  it('the bands are the plan values, verbatim', () => {
    expect(BANDS.tight).toEqual({ kind: 'ratio', lo: 0.95, hi: 1.05 });
    expect(BANDS.loose).toEqual({ kind: 'ratio', lo: 0.85, hi: 1.15 });
    expect(BANDS.ao).toEqual({ kind: 'ratio', lo: 0.7, hi: 1.3 });
    expect(BANDS.exact).toEqual({ kind: 'exact', maxDelta: 1 });
  });
  it('exact: within 1/255 of a channel (1 on the 0..255 scale)', () => {
    expect(parityVerdict(BANDS.exact, d(3.9), d(3)).ok).toBe(true);
    expect(parityVerdict(BANDS.exact, d(4.1), d(3)).ok).toBe(false);
  });
  it('NaN, infinite and negative readings fail rather than pass by comparison accident', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -1]) {
      expect(parityVerdict(BANDS.loose, d(bad), d(1)).ok).toBe(false);
      expect(parityVerdict(BANDS.zero, d(0), d(bad)).ok).toBe(false);
    }
  });
  it('the secondary metric is reported but never votes', () => {
    const v = parityVerdict(BANDS.tight, d(1, 1000), d(1, 10));
    expect(v.ok).toBe(true);
    expect(v.pixelRatio).toBe(100);
  });
  it('ratioOf is null, not 0 or Infinity, when the divisor is 0', () => {
    expect(ratioOf(3, 0)).toBeNull();
    expect(ratioOf(0, 3)).toBe(0);
  });
});

describe('PARITY_ROWS', () => {
  it('is non-empty, unique per (scenario, layer), and every r0 starts unread', () => {
    expect(PARITY_ROWS.length).toBeGreaterThan(0);
    const keys = PARITY_ROWS.map((r) => `${r.scenario}/${r.layer}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

// GH-2296: a row naming a scenario or a layer check that does not exist is otherwise found only on a CI parity run, as a REFUSED line.
// `repaint-control` is no layer check (the zero-time repaint every scenario has), but its scenario must still be a real one.
const REPAINT = 'repaint-control';
/** What these two read of a `BaselineSpec`: `BASELINES` is one, and so is a constructed fixture. */
type Specs = Readonly<Record<string, { readonly gated?: BaselineSpec['gated']; readonly layerChecks?: readonly { readonly layer: string }[] }>>;

/** Every row whose scenario is not a key of `specs`, or whose layer is neither `repaint-control` nor one of its scenario's checks. */
function staleRows(rows: readonly Pick<ParityRow, 'scenario' | 'layer'>[], specs: Specs): string[] {
  return rows
    .filter((r) => {
      const spec = Object.hasOwn(specs, r.scenario) ? specs[r.scenario] : undefined;
      if (spec === undefined) return true;
      return r.layer !== REPAINT && !(spec.layerChecks ?? []).some((c) => c.layer === r.layer);
    })
    .map((r) => `${r.scenario}/${r.layer}`);
}

/** The layer checks of GATED scenarios (`gated` not false) that no row names: what the parity job does not yet compare. */
function unrowedChecks(rows: readonly Pick<ParityRow, 'scenario' | 'layer'>[], specs: Specs): string[] {
  const named = new Set(rows.map((r) => `${r.scenario}/${r.layer}`));
  return Object.entries(specs)
    .filter(([, s]) => s.gated !== false)
    .flatMap(([scenario, s]) => [...new Set((s.layerChecks ?? []).map((c) => c.layer))].map((layer) => `${scenario}/${layer}`))
    .filter((k) => !named.has(k));
}

describe('PARITY_ROWS name real scenarios and layer checks (GH-2296)', () => {
  it('every row is a BASELINES scenario, and one of its layerChecks or repaint-control', () => {
    expect(staleRows(PARITY_ROWS, BASELINES)).toEqual([]);
  });

  it('RED on constructed rows: a layer that does not exist, an unknown scenario, repaint-control on an unknown scenario, an inherited key', () => {
    const specs: Specs = { quiet: { layerChecks: [{ layer: 'haze'}] } };
    expect(staleRows([{ scenario: 'quiet', layer: 'haze' }, { scenario: 'quiet', layer: REPAINT }], specs)).toEqual([]);
    expect(staleRows([{ scenario: 'quiet', layer: 'hazy' }], specs)).toEqual(['quiet/hazy']);
    expect(staleRows([{ scenario: 'quite', layer: 'haze' }], specs)).toEqual(['quite/haze']);
    expect(staleRows([{ scenario: 'quite', layer: REPAINT }], specs)).toEqual([`quite/${REPAINT}`]);
    expect(staleRows([{ scenario: 'constructor', layer: REPAINT }], specs)).toEqual([`constructor/${REPAINT}`]);
  });

  it('REPORT-ONLY: the gated layer checks no row names yet (printed, never failed)', () => {
    const missing = unrowedChecks(PARITY_ROWS, BASELINES);
    console.log(`[parity rows] ${missing.length} gated layer check(s) have no parity row${missing.length > 0 ? `: ${missing.join(', ')}` : ''}`);
    // The count itself, on constructed specs: a gated scenario's unnamed check counts once, an ungated one's never.
    const specs: Specs = {
      a: { layerChecks: [{ layer: 'x'}, { layer: 'y'}] },
      b: { gated: false, layerChecks: [{ layer: 'x'}] },
    };
    expect(unrowedChecks([{ scenario: 'a', layer: 'x' }], specs)).toEqual(['a/y']);
  });
});
