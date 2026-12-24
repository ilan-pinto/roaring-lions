/**
 * GH-1167 S3, pins P3 and P4 (docs/superpowers/specs/2026-11-11-wadi-halam-3d-grass-design.md, 3.6): a LEGACY `ThreeRenderer`
 * (the real one over a faked `WebGLRenderer`, the `rain-height-bake.test.ts` harness) booted on `wadi_halam_basin` through the
 * app's own `rendererOptionsFor`
 *   P3: holds no object named `rl-grass-field*`, and its `decor-foliage` batch holds exactly main's instance count (tufts included);
 *   P4: never reads `terrainTones.grassField` (the tones carry one whose getter throws).
 * The count is a literal read on main before any grass code (11 Nov 2026), never recomputed here.
 *
 * Falsified by (run red, then put back): P3, dropping the node check around the field build in `rebuildTerrain` once S4 adds it
 * (before S4 the stand-in is a mutation that adds a decor-foliage instance or an `rl-grass-field` object); P4, reading
 * `tones.grassField` outside the node branch; the scatter pin, `ThreeRenderer.ts` `rebuildTerrain`'s last builder argument
 * `grassTones === null` changed to `this.nodeBackend === null ? false : grassTones === null` (a legacy boot then draws no sward).
 */
import { describe, expect, it, vi } from 'vitest';
import type * as ThreeTypes from '../../packages/render/node_modules/@types/three';
// @ts-expect-error TS7016: the entry file carries no declarations; typed by the cast below.
import * as ThreeRaw from '../../packages/render/node_modules/three/build/three.module.js';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain } from '@lions/data';
import { maps } from '@lions/data/content';
import { ThreeRenderer } from '../../packages/render/src/three/ThreeRenderer';
import { rendererOptionsFor } from '../../packages/app/src/renderer-options';

vi.mock('../../packages/render/node_modules/three/build/three.module.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ThreeTypes>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
    render(): void {}
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

const ThreeRuntime = ThreeRaw as unknown as typeof ThreeTypes;
const HIGH = { colorVision: 'default', quality: 'high' } as const;

/** `wadi_halam_basin`'s `decor-foliage` instance count at the `high` preset. 1532 on main (e8da5117c) on 11 Nov 2026; GH-3119 left out
 *  its 511 sand tufts, and nothing else. */
const MAIN_FOLIAGE_INSTANCES = 1021;

/**
 * `wadi_halam_basin`'s legacy scatter mesh (the sward strokes, grain and flecks) at the `high` preset: vertices and indices of
 * `terrainState.scatter.mesh`, read on origin/main 8b099f766 on 11 Nov 2026 by a probe run in a scratch worktree of that commit,
 * never recomputed here. A legacy boot draws the sward strokes, and this is the renderer-level pin of that wiring (GH-1167 S5 review).
 * Re-read for GH-3109, a deliberate change of the ground marks' SHAPES: with the old shapes put back in the new `scatter.ts`
 * this reads 85180 / 127770 again. The sward strokes are the same.
 */
// Moved on purpose by GH-3109.
const MAIN_SCATTER_VERTICES = 87661;
// Moved on purpose by GH-3109.
const MAIN_SCATTER_INDICES = 135213;

interface Private {
  scene: ThreeTypes.Scene;
  decorGroup: ThreeTypes.Group | null;
  terrainState: { scatter: { mesh: { positions: ArrayLike<number>; indices: ArrayLike<number> } } };
  decorSet: { parts: Map<string, { role: string; geometry: ThreeTypes.BufferGeometry }[]> };
}

function boot(poison: boolean): { r: ThreeRenderer; priv: Private } {
  const parsed = parseMap(maps.wadi_halam_basin);
  const sim = new Sim({ seed: 20260727, width: parsed.width, height: parsed.height, capacity: 4 });
  applyTerrain(parsed, sim);
  const opts = rendererOptionsFor(parsed, HIGH, '/');
  if (poison) {
    const tones = { ...opts.terrainTones };
    Object.defineProperty(tones, 'grassField', {
      enumerable: true,
      get(): never {
        throw new Error('the legacy path read terrainTones.grassField');
      },
    });
    opts.terrainTones = tones;
  }
  const r = new ThreeRenderer(sim, opts);
  // The decor GLBs load over the network in the app; here every family gets one-triangle stand-ins (foliage and trunk parts),
  // so the batch counts measure PLACEMENTS reaching the foliage batch, which is what a node boot must not change.
  const priv = r as unknown as Private;
  const tri = (): ThreeTypes.BufferGeometry => {
    const g = new ThreeRuntime.BufferGeometry();
    g.setAttribute('position', new ThreeRuntime.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
    g.setAttribute('normal', new ThreeRuntime.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
    g.setIndex([0, 1, 2]);
    return g;
  };
  for (const family of ['grass', 'sand', 'bush', 'tree', 'desert_tree', 'rock', 'boulder', 'cedar', 'slab', 'reed', 'shrub', 'wet_grass']) {
    for (let v = 0; v < 3; v++) priv.decorSet.parts.set(`${family}_${v}`, [{ role: 'foliage', geometry: tri() }, { role: 'trunk', geometry: tri() }]);
  }
  r.setDecor(parsed.decor);
  r.setElevation(parsed.elevation);
  r.frame(1, 0);
  return { r, priv };
}

describe('GH-1167 S3 P3: the legacy scene on wadi_halam_basin', () => {
  it("has no rl-grass-field object, and decor-foliage holds main's instance count", () => {
    const { r, priv } = boot(false);
    const names: string[] = [];
    priv.scene.traverse((o) => names.push(o.name));
    expect(names.filter((n) => n.startsWith('rl-grass-field'))).toEqual([]);
    const foliage = (priv.decorGroup?.children ?? []).find((c) => c.name === 'decor-foliage') as ThreeTypes.BatchedMesh | undefined;
    expect(foliage, 'decor-foliage exists').toBeDefined();
    if (process.env.PIN_PRINT) console.log(`PIN foliage ${foliage?.instanceCount}`);
    expect(foliage?.instanceCount).toBe(MAIN_FOLIAGE_INSTANCES);
    const scatter = priv.terrainState.scatter.mesh;
    if (process.env.PIN_PRINT) console.log(`PIN scatter ${scatter.positions.length / 3} ${scatter.indices.length}`);
    expect(scatter.positions.length / 3, 'legacy sward strokes: scatter vertices').toBe(MAIN_SCATTER_VERTICES);
    expect(scatter.indices.length, 'legacy sward strokes: scatter indices').toBe(MAIN_SCATTER_INDICES);
    r.dispose();
  });
});

describe('GH-1167 S3 P4: the legacy path reads no grassField', () => {
  it('boots, builds the terrain and rebuilds it with a grassField whose getter throws', () => {
    const { r } = boot(true);
    r.frame(1, 0);
    r.dispose();
  });
});
