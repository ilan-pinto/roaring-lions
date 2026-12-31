// The census gate's verdict (GH-1411), on literal reports. The gate's own falsification is a renderer mutation run
// through the CI command (the commit message); these hold the decision logic the mutation goes through.
import { describe, expect, it } from 'vitest';
import { CENSUS_BUDGET, censusDrawListsAgree, censusFrameDiffs, censusRepeatsAgree, censusVerdict, drawListDiff, farShadowBothWays, farShadowLines, type CensusBudget } from './draw-census';
import { installSeededRandom, nameParticleTiers, readCensus, readsFarEmptyScene, seededRandom } from './three-units';
import type { BackendReport, CheckpointReport } from './three-units';

const BUDGET: CensusBudget = {
  target: 300,
  perUnit: 12,
  tolerance: 0.1,
  maxEmptyCalls: 150,
  minLiving: 200,
  shadowPerUnit: 4,
  shadowTolerance: 0.02,
  maxEmptyShadowCalls: 40,
  farShadowPerUnit: 3,
  farShadowTolerance: 0.02,
};

const stats = { samples: 1, avgMs: 0, medianMs: 0, p95Ms: 0, maxMs: 0, totalMs: 0 };
function checkpoint(target: number, living: number, calls: number[], shadow: number, farShadow?: number): CheckpointReport {
  const shadowCalls = calls.map(() => shadow);
  const farCensus = farShadow === undefined ? {} : { farCensus: { calls, triangles: calls.map(() => 1), shadowCalls: calls.map(() => farShadow) } };
  return { target, livingAtMeasure: living, tickCount: 135, tick: stats, render: null, synced: null, census: { calls, triangles: calls.map(() => 1), shadowCalls }, ...farCensus };
}
/** `shadow300` is the shadow-pass calls at the 300 checkpoint (the empty scene draws 30): 1030 = 4 a unit over 250 living. */
function report(emptyCalls: number[], at300: number[], living = 250, shadow300 = 1030, farShadow300: number | null = 780): BackendReport {
  return {
    backend: 'three',
    quality: 'high',
    canvas: { cssWidth: 1280, cssHeight: 720, pixelRatio: 1, bufferWidth: 1280, bufferHeight: 720 },
    emptyCensus: { calls: emptyCalls, triangles: emptyCalls.map(() => 1), shadowCalls: emptyCalls.map(() => 30) },
    checkpoints: [checkpoint(65, 65, [900, 900, 900], 300), checkpoint(300, living, at300, shadow300, farShadow300 ?? undefined)],
  };
}

describe('the far-zoom shadow reading (GH-2067)', () => {
  // 780 shadow calls at zoom 0.5 over an empty scene of 30: (780 - 30) / 250 = 3 a unit, the pinned figure.
  it('passes at the pinned figure', () => {
    const v = censusVerdict(report([100, 100, 100], [3100, 3100, 3100]), BUDGET, []);
    expect(v.kind).toBe('pass');
    if (v.kind === 'pass') expect(v.reading.farShadowPerUnit).toBe(3);
  });

  it('fails OVER when the foot figures are back in the pass: 1030 calls is the play-zoom figure, 4 a unit against 3', () => {
    // mutation: setFarShadow a no-op (every figure keeps casting at any zoom), the far census reads what play zoom reads
    expect(censusVerdict(report([100, 100, 100], [3100, 3100, 3100], 250, 1030, 1030), BUDGET, []).kind).toBe('over-budget');
  });

  it('fails UNDER when more than the figures left it, and reads an unrun census as the instrument failing, never a pass', () => {
    // mutation: the `farShadowPerUnit < flo` branch dropped; the missing-census guard returning pass
    expect(censusVerdict(report([100, 100, 100], [3100, 3100, 3100], 250, 1030, 600), BUDGET, []).kind).toBe('over-budget');
    expect(censusVerdict(report([100, 100, 100], [3100, 3100, 3100], 250, 1030, null), BUDGET, []).kind).toBe('instrument');
  });

  it('is pinned: finite and held to a band no wider than the play-zoom shadow figure', () => {
    expect(Number.isFinite(CENSUS_BUDGET.farShadowPerUnit)).toBe(true);
    expect(CENSUS_BUDGET.farShadowTolerance).toBeLessThanOrEqual(CENSUS_BUDGET.shadowTolerance);
    // far is a saving over play zoom, never more: a pin above the play-zoom pin is a gate that lets the figures back in
    expect(CENSUS_BUDGET.farShadowPerUnit).toBeLessThan(CENSUS_BUDGET.shadowPerUnit);
  });
});

/** Zoom 0.5 with teams on foot that have bodies: CI ci.yml run 52923496897 (GH-3293), two pages agreeing to the call: 114 of 1044 calls,
 *  273 living. A LITERAL. Before it, on the combined tree: CI ci.yml run 49244027057 (head 0d75e4614: GH-2067 merged with dev after GH-2066, the
 *  dead following the far state), two pages agreeing to the call: 112 of the 1048 calls are the sun's depth pass. 122
 *  before the corpses followed (run 49232717280), 142 before the skinned merge (run 49146966285). A LITERAL. */
const FAR_COMBINED = 114;

describe('the shipped pin (GH-2066 with GH-2099 and GH-2067)', () => {
  // Play zoom: CI ci.yml run 52923496897 (GH-3293), SwiftShader, two pages agreeing to the call: empty scene 131 calls, 31 of them shadow; at
  // the 300 checkpoint 1044 calls, 237 of them shadow, 273 living. Before it, CI ci.yml run 49153139901 (GH-2066 merged with dev at 4cee6537f), SwiftShader, two pages agreeing to the call:
  // empty scene 131 calls, 31 of them shadow; at the 300 checkpoint 1048 calls, 238 of them shadow, 267 living. LITERALS, not
  // CENSUS_BUDGET's own fractions: the oracle must not import what it checks.
  const ci = (calls: number, shadow: number, farShadow = FAR_COMBINED): BackendReport => ({
    backend: 'three',
    quality: 'high',
    canvas: { cssWidth: 1280, cssHeight: 720, pixelRatio: 1, bufferWidth: 1280, bufferHeight: 720 },
    emptyCensus: { calls: [131, 131], triangles: [1, 1], shadowCalls: [31, 31] },
    checkpoints: [checkpoint(300, 273, [calls, calls], shadow, farShadow)],
  });
  it("refuses a team's ramp meshes out of the shadow pass alone: 22 calls fewer, the smaller of the two survivors the band was cut for", () => {
    expect(censusVerdict(ci(1022, 215), CENSUS_BUDGET, []).kind).toBe('over-budget');
  });
  it('passes the CI reading of the combined tree, at play zoom and zoomed out', () => {
    expect(censusVerdict(ci(1044, 237), CENSUS_BUDGET, []).kind).toBe('pass');
  });
  it("refuses the merge undone: dev's own reading, 2164 calls and 610 shadow, is the role meshes drawn one by one", () => {
    expect(censusVerdict(ci(2164, 610), CENSUS_BUDGET, []).kind).toBe('over-budget');
  });
  it("refuses the zoomed-out pass as it read before the skinned merge: 142 calls, the old pin's own reading", () => {
    expect(censusVerdict(ci(1044, 237, 142), CENSUS_BUDGET, []).kind).toBe('over-budget');
  });
  it('refuses the corpses back in the zoomed-out pass: 122 calls, the reading while a dead figure kept casting', () => {
    expect(censusVerdict(ci(1044, 237, 122), CENSUS_BUDGET, []).kind).toBe('over-budget');
  });
  it('refuses the foot figures back in the zoomed-out pass: the far census reading what play zoom reads', () => {
    // FAR_SHADOW_ZOOM 0.0 (the mutation run on CI at 2444f72d1): every figure keeps casting at zoom 0.5
    expect(censusVerdict(ci(1044, 237, 237), CENSUS_BUDGET, []).kind).toBe('over-budget');
  });
});

// GH-3330. LITERALS from the GH-2766 table (docs/agent-notes/scaling-debts.md), the 64x64 column: 133 shadow calls zoomed out at
// 277 living; the empty scene reads 35 at play zoom. The table had no zoomed-out empty scene: 39 is that reading, taken on the same
// map on 31 Dec 2026 (SwiftShader). The table's 48 "static casters" are not it: they count what the battle broke, too.
describe('the zoomed-out shadow figure on a bigger map, both ways (GH-3330)', () => {
  const spike = (emptyFar: number[] | null): BackendReport => ({
    backend: 'three',
    quality: 'high',
    canvas: { cssWidth: 1280, cssHeight: 720, pixelRatio: 1, bufferWidth: 1280, bufferHeight: 720 },
    emptyCensus: { calls: [157, 157, 157], triangles: [1, 1, 1], shadowCalls: [35, 35, 35] },
    ...(emptyFar === null ? {} : { emptyFarCensus: { calls: emptyFar, triangles: [1, 1, 1], shadowCalls: [39, 39, 39] } }),
    checkpoints: [checkpoint(300, 277, [1058, 1058, 1058], 239, 133)],
  });

  it('the two figures differ by the scenery alone: 39 - 35 = 4 calls over 277 living', () => {
    const f = farShadowBothWays(spike([102, 102, 102]), 300);
    expect(f?.perUnitOverPlayZoomEmpty).toBeCloseTo(0.354, 3);
    // Falsify (the play-zoom reading used for both): 0.354 again, and a difference of 0.
    expect(f?.perUnitOverFarZoomEmpty).toBeCloseTo(0.339, 3);
    expect(((f?.perUnitOverPlayZoomEmpty ?? 0) - (f?.perUnitOverFarZoomEmpty ?? 0)) * 277).toBeCloseTo(4, 9);
  });

  it('prints each figure beside the empty scene it was worked out over', () => {
    const lines = farShadowLines(spike([102, 102, 102]), 300);
    expect(lines.find((l) => l.includes('PLAY-ZOOM'))).toMatch(/\(35 calls\): 0\.354/);
    expect(lines.find((l) => l.includes('ZOOMED-OUT'))).toMatch(/\(39 calls\): 0\.339/);
  });

  it('prints no figure when the zoomed-out empty scene is missing or moved between its frames', () => {
    expect(farShadowBothWays(spike(null), 300)).toBeNull();
    for (const r of [spike(null), spike([102, 110, 102])]) expect(farShadowLines(r, 300).join('\n')).not.toMatch(/0\.\d{3}/);
  });

  it('leaves the verdict alone: with or without the extra reading, the same kind, reading and lines', () => {
    // mutation: censusVerdict subtracting the zoomed-out empty scene when there is one, which would move what the pin means
    expect(censusVerdict(spike([102, 102, 102]), CENSUS_BUDGET, [])).toEqual(censusVerdict(spike(null), CENSUS_BUDGET, []));
  });

  it('two pages must agree on it too', () => {
    const other = spike([102, 102, 102]);
    if (other.emptyFarCensus !== undefined) other.emptyFarCensus.shadowCalls = [40, 40, 40];
    expect(censusRepeatsAgree([spike([102, 102, 102]), spike([102, 102, 102])], 300)).toBeNull();
    expect(censusRepeatsAgree([spike([102, 102, 102]), other], 300)).not.toBeNull();
  });

  it('is read on the parked 64x64 census page alone, so the gate run draws and writes what it always did', () => {
    expect(readsFarEmptyScene({ map64: true, censusOnly: true })).toBe(true);
    // mutation: the map64 condition dropped
    expect(readsFarEmptyScene({ censusOnly: true })).toBe(false);
    expect(readsFarEmptyScene({ map64: true })).toBe(false);
    expect(readsFarEmptyScene({ map64: true, censusOnly: true, movingCensus: true })).toBe(false);
  });
});

describe('censusVerdict', () => {
  it('passes inside the band: (3100 - 100) / 250 = 12 calls a unit', () => {
    const v = censusVerdict(report([100, 100, 100], [3100, 3100, 3100]), BUDGET, []);
    expect(v.kind).toBe('pass');
    if (v.kind === 'pass') expect(v.reading.perUnit).toBe(12);
  });

  it('fails over the band: 13.4 calls a unit against 12 +- 10%', () => {
    // mutation: the `perUnit > hi` branch dropped
    expect(censusVerdict(report([100, 100, 100], [3450, 3450, 3450]), BUDGET, []).kind).toBe('over-budget');
  });

  it('fails UNDER the band, because units that stopped drawing are not a saving', () => {
    // mutation: the `perUnit < lo` branch dropped (an upper-bound-only gate)
    expect(censusVerdict(report([100, 100, 100], [2700, 2700, 2700]), BUDGET, []).kind).toBe('over-budget');
  });

  it('reads per unit over the empty scene: a map that costs 50 more calls everywhere does not move it', () => {
    // mutation: perUnit computed as calls / living (no control)
    expect(censusVerdict(report([140, 140, 140], [3140, 3140, 3140]), BUDGET, []).kind).toBe('pass');
  });

  it('fails an empty scene over its ceiling', () => {
    expect(censusVerdict(report([160, 160, 160], [3160, 3160, 3160]), BUDGET, []).kind).toBe('over-budget');
  });

  it('tolerates the measured frame-to-frame churn (1 call in 1280) and fails a count that moves more than 1%', () => {
    expect(censusVerdict(report([100, 100, 100], [3100, 3101, 3100]), BUDGET, []).kind).toBe('pass');
    expect(censusVerdict(report([100, 100, 100], [3100, 3200, 3100]), BUDGET, []).kind).toBe('instrument');
    expect(censusVerdict(report([100, 98, 100], [3100, 3100, 3100]), BUDGET, []).kind).toBe('instrument');
  });

  it('two pages of the same census must agree to the call, or the count is not reproducible', () => {
    // mutation: censusRepeatsAgree compares only the empty scene, or returns null unconditionally
    const a = report([100, 100, 100], [3100, 3100, 3100]);
    expect(censusRepeatsAgree([a, report([100, 100, 100], [3100, 3100, 3100])], 300)).toBeNull();
    expect(censusRepeatsAgree([a, report([100, 100, 100], [3101, 3100, 3100])], 300)).not.toBeNull();
    expect(censusRepeatsAgree([a, report([101, 101, 101], [3100, 3100, 3100])], 300)).not.toBeNull();
    expect(censusRepeatsAgree([a, report([100, 100, 100], [3100, 3100, 3100], 249)], 300)).not.toBeNull();
    expect(censusRepeatsAgree([a], 300)).toBeNull();
  });

  it('is an instrument failure on a page error (a proxy box is not a shipped unit)', () => {
    const v = censusVerdict(report([100, 100, 100], [3100, 3100, 3100]), BUDGET, ['console.error: mesh failed: x.glb']);
    expect(v.kind).toBe('instrument');
  });

  it('is an instrument failure when the world did not fight, or the checkpoint is missing', () => {
    expect(censusVerdict(report([100, 100, 100], [2500, 2500, 2500], 199), BUDGET, []).kind).toBe('instrument');
    expect(censusVerdict(report([100, 100, 100], [3100, 3100, 3100]), { ...BUDGET, target: 400 }, []).kind).toBe('instrument');
  });

  it('holds the shadow pass apart: calls moved from the colour pass into it keep the total and still fail', () => {
    // mutation: the shadowPerUnit band dropped, or perUnit alone judged (the blind spot this closes)
    const same = censusVerdict(report([100, 100, 100], [3100, 3100, 3100]), BUDGET, []);
    expect(same.kind).toBe('pass');
    // total unchanged (3100), shadow 1030 -> 1130 = 4.4 a unit, +10%: the colour pass "lost" the same 100 calls
    expect(censusVerdict(report([100, 100, 100], [3100, 3100, 3100], 250, 1130), BUDGET, []).kind).toBe('over-budget');
    // and the other way, a unit mesh that stopped casting: 4.0 -> 3.6 a unit
    const under = censusVerdict(report([100, 100, 100], [3100, 3100, 3100], 250, 930), BUDGET, []);
    expect(under.kind).toBe('over-budget');
    expect(under.lines.join('\n')).toContain('UNDER: the shadow pass');
    // a shadow change inside the band (1%) passes
    expect(censusVerdict(report([100, 100, 100], [3100, 3100, 3100], 250, 1040), BUDGET, []).kind).toBe('pass');
  });

  it('fails an empty scene whose shadow pass is over its ceiling', () => {
    const r = report([100, 100, 100], [3100, 3100, 3100]);
    r.emptyCensus.shadowCalls = [41, 41, 41];
    expect(censusVerdict(r, BUDGET, []).kind).toBe('over-budget');
  });

  it('two pages must agree on the shadow count too', () => {
    const a = report([100, 100, 100], [3100, 3100, 3100]);
    expect(censusRepeatsAgree([a, report([100, 100, 100], [3100, 3100, 3100], 250, 1031)], 300)).not.toBeNull();
    // ...and on the EMPTY scene's shadow count, which the per-unit figure subtracts.
    // mutation: the repeats key drops the empty scene's shadowCalls
    const b = report([100, 100, 100], [3100, 3100, 3100]);
    b.emptyCensus.shadowCalls = [31, 31, 31];
    expect(censusRepeatsAgree([a, b], 300)).not.toBeNull();
  });

  it('an unpinned shadow budget is an instrument failure, never a silent pass', () => {
    // A NaN budget makes every comparison false, so without the guard the verdict would read pass.
    // mutation: the NaN guard drops shadowPerUnit, or drops maxEmptyShadowCalls
    const r = report([100, 100, 100], [3100, 3100, 3100]);
    expect(censusVerdict(r, BUDGET, []).kind).toBe('pass');
    expect(censusVerdict(r, { ...BUDGET, shadowPerUnit: NaN }, []).kind).toBe('instrument');
    expect(censusVerdict(r, { ...BUDGET, maxEmptyShadowCalls: NaN }, []).kind).toBe('instrument');
  });

  it('the shipped budget is pinned (no NaN), with a band no wider than +-10%', () => {
    // mutation: CENSUS_BUDGET left at NaN, or the tolerance widened to clear a red run
    expect(Number.isFinite(CENSUS_BUDGET.perUnit)).toBe(true);
    expect(Number.isFinite(CENSUS_BUDGET.maxEmptyCalls)).toBe(true);
    expect(Number.isFinite(CENSUS_BUDGET.shadowPerUnit)).toBe(true);
    expect(Number.isFinite(CENSUS_BUDGET.maxEmptyShadowCalls)).toBe(true);
    expect(CENSUS_BUDGET.shadowTolerance).toBeLessThanOrEqual(0.05);
    expect(CENSUS_BUDGET.tolerance).toBeLessThanOrEqual(0.1);
    expect(CENSUS_BUDGET.target).toBe(300);
  });
});

// GH-2004: on PR 1992 the census read 3391 or 3393 from page to page (dev a flat 3393). The count alone cannot say which object
// the 2 calls are, so frame 0 of every census carries its draw list (`readCensus`), and a disagreement prints the per-object diff.
describe('the census names the objects behind a disagreement (GH-2004)', () => {
  it('drawListDiff lists every key whose count differs, with its sign, and nothing that agrees', () => {
    const a = { 'colour backdrop-kit MeshStandardMaterial': 1, 'colour ground-churn-burst x2 MeshBasicMaterial': 1, 'shadow hull_lavi MeshDepthMaterial': 4 };
    const b = { 'colour backdrop-kit MeshStandardMaterial': 1, 'shadow hull_lavi MeshDepthMaterial': 4, 'colour muzzle-flash x1 SpriteMaterial': 2 };
    // Falsify (the diff reports every key, or none): the agreeing keys show, or the two differing ones are missing.
    expect(drawListDiff(a, b)).toEqual(['-1 colour ground-churn-burst x2 MeshBasicMaterial', '+2 colour muzzle-flash x1 SpriteMaterial']);
    expect(drawListDiff(a, a)).toEqual([]);
  });

  it('a disagreement between pages prints the objects that differ at the target checkpoint', () => {
    const a = report([100, 100, 100], [3100, 3100, 3100]);
    const b = report([100, 100, 100], [3102, 3100, 3100]);
    a.checkpoints[1].census.drawList = { 'colour hull_lavi MeshStandardMaterial': 3000, 'colour post MeshBasicMaterial': 100 };
    b.checkpoints[1].census.drawList = { 'colour hull_lavi MeshStandardMaterial': 3000, 'colour post MeshBasicMaterial': 100, 'colour pivot-burst x4 MeshBasicMaterial': 2 };
    const lines = censusRepeatsAgree([a, b], 300) ?? [];
    // Falsify (the disagreement prints only the counts, as before GH-2004): the object is not named.
    expect(lines.join('\n')).toContain('+2 colour pivot-burst x4 MeshBasicMaterial');
    expect(lines.join('\n')).toContain('page 2 against page 1');
  });

  it('a count that moves between frames of one page names the object that moved it, and is silent when none did', () => {
    // PR 1992's shape: 3391, 3391, 3393 within one page.
    const r = report([100, 100, 100], [3391, 3391, 3393]);
    const base = { 'colour hull_lavi MeshStandardMaterial': 3291, 'colour post MeshBasicMaterial': 100 };
    // Frame 2 has the same count with a different make-up, so comparing against the previous frame reads differently.
    const swapped = { ...base, 'colour post MeshBasicMaterial': 99, 'colour tracer x1 MeshBasicMaterial': 1 };
    r.checkpoints[1].census.drawLists = [base, swapped, { ...base, 'colour pivot-burst x2 MeshBasicMaterial': 2 }];
    const lines = censusFrameDiffs(r, 300);
    // Falsify (frames compared to the previous frame, or frame 2 compared too, or nothing printed): the wrong frame or no object.
    expect(lines).toEqual([
      "target 300: frame 3 read 3393 against frame 1's 3391 (by object):",
      '  +2 colour pivot-burst x2 MeshBasicMaterial',
    ]);
    expect(censusFrameDiffs(report([100, 100, 100], [3100, 3100, 3100]), 300)).toEqual([]);
    // A moved count with no lists still says so, rather than nothing.
    expect(censusFrameDiffs(report([100, 101, 100], [3100, 3100, 3100]), 300)).toEqual([
      "empty scene: frame 2 read 101 against frame 1's 100, with no draw list to compare",
    ]);
  });

  it('the draw-list report sees FX state that differs by page even when the call counts agree', () => {
    const a = report([100, 100, 100], [3100, 3100, 3100]);
    const b = report([100, 100, 100], [3100, 3100, 3100]);
    for (const r of [a, b]) r.emptyCensus.drawList = { 'colour post MeshBasicMaterial': 100 };
    a.checkpoints[1].census.drawList = { 'colour particleInstancerBelow x1298 ShaderMaterial': 1, 'colour post MeshBasicMaterial': 100 };
    b.checkpoints[1].census.drawList = { 'colour particleInstancerBelow x1311 ShaderMaterial': 1, 'colour post MeshBasicMaterial': 100 };
    expect(censusRepeatsAgree([a, b], 300)).toBeNull();
    // Falsify (the report compares call counts only, or skips the target): it reads identical.
    expect(censusDrawListsAgree([a, b], 300)).toEqual([
      'frame-0 draw lists differ: page 2 against page 1, target 300 (2 line(s)):',
      '  -1 colour particleInstancerBelow x1298 ShaderMaterial',
      '  +1 colour particleInstancerBelow x1311 ShaderMaterial',
    ]);
    b.checkpoints[1].census.drawList = { ...a.checkpoints[1].census.drawList };
    expect(censusDrawListsAgree([a, b], 300)).toEqual([
      'frame-0 draw lists identical across 2 pages (empty scene and target 300, instance counts included)',
    ]);
    expect(censusDrawListsAgree([a], 300)).toEqual([]);
  });

  it('the bench seeds presentation randomness: the same seed is the same stream, reseed restarts it, restore puts it back', () => {
    const original = (): number => 0.5;
    const host = { random: original };
    const seeded = installSeededRandom(7, host);
    const first = [host.random(), host.random(), host.random()];
    // Falsify (an unseeded stream, or one that ignores the seed): a fresh stream on the same seed reads differently.
    const again = seededRandom(7);
    expect(first).toEqual([again(), again(), again()]);
    expect(first.every((v) => v >= 0 && v < 1)).toBe(true);
    expect(seededRandom(8)()).not.toBe(first[0]);
    seeded.reseed(7);
    expect(host.random()).toBe(first[0]);
    seeded.restore();
    expect(host.random).toBe(original);
  });

  it('the bench names the four particle tiers by their field, and leaves a name the renderer gave alone', () => {
    const fake = {
      particleInstancerBelow: { mesh: { name: '' } },
      particleInstancerAbove: { mesh: { name: 'kept' } },
      particleInstancerBelowAdditive: { mesh: { name: '' } },
    };
    // Falsify (names nothing, or overwrites a given name, or counts a missing tier): the count or a name is wrong.
    expect(nameParticleTiers(fake as never)).toBe(2);
    expect(fake.particleInstancerBelow.mesh.name).toBe('particleInstancerBelow');
    expect(fake.particleInstancerAbove.mesh.name).toBe('kept');
    expect(fake.particleInstancerBelowAdditive.mesh.name).toBe('particleInstancerBelowAdditive');
  });

  it('readCensus records frame 0\'s draws by pass, object and material, and counts the calls as before', () => {
    // A fake WebGLRenderer: every draw goes through `renderBufferDirect`, the shadow pass through `shadowMap.render`.
    const info = { autoReset: true, reset(): void { this.render.calls = 0; this.render.triangles = 0; }, render: { calls: 0, triangles: 0 } };
    const draw = (object: { name: string; type: string; isInstancedMesh?: boolean; count?: number; parent?: unknown }, material: { type: string }): void => {
      gl.renderBufferDirect({}, {}, {}, material, object, null);
    };
    const gl = {
      info,
      shadowMap: { render: (): void => draw({ name: 'hull', type: 'Mesh' }, { type: 'MeshDepthMaterial' }) },
      renderBufferDirect(...args: unknown[]): void {
        void args;
        info.render.calls++;
      },
      getPixelRatio: (): number => 1,
      domElement: { width: 1, height: 1, getContext: (): null => null },
    };
    let frame = 0;
    const renderer = {
      renderer: gl,
      frame(): void {
        gl.shadowMap.render();
        draw({ name: 'hull', type: 'Mesh' }, { type: 'MeshStandardMaterial' });
        draw({ name: '', type: 'Mesh', parent: { name: 'unit-7', type: 'Group' } }, { type: 'MeshStandardMaterial' });
        if (frame++ === 0) draw({ name: 'pivot-burst', type: 'InstancedMesh', isInstancedMesh: true, count: 4 }, { type: 'MeshBasicMaterial' });
      },
    };
    const c = readCensus(renderer as never, 3, 1000 / 60);
    expect(c.calls).toEqual([4, 3, 3]);
    expect(c.shadowCalls).toEqual([1, 1, 1]);
    // Falsify (no list, or a list from the last frame): frame 0's burst is missing.
    expect(c.drawList).toEqual({
      'shadow hull MeshDepthMaterial': 1,
      'colour hull MeshStandardMaterial': 1,
      'colour unit-7/Mesh MeshStandardMaterial': 1,
      'colour pivot-burst x4 MeshBasicMaterial': 1,
    });
    // Every frame has its own list (falsify: one list shared across frames, or frame 0's only).
    expect(c.drawLists?.length).toBe(3);
    expect(c.drawLists?.[2]).toEqual({
      'shadow hull MeshDepthMaterial': 1,
      'colour hull MeshStandardMaterial': 1,
      'colour unit-7/Mesh MeshStandardMaterial': 1,
    });
    // The wrapper is taken off afterwards, as the shadow one is.
    expect(Object.prototype.hasOwnProperty.call(gl, 'renderBufferDirect')).toBe(true);
    expect(gl.renderBufferDirect.name).toBe('renderBufferDirect');
  });
});
