/**
 * GH-1223: the ONE place Rapier is loaded. Presentation-only physics (ragdolls today): nothing it computes is read
 * by the sim, sent over the network or changes an outcome (invariant 4; CLAUDE.md "What not to do").
 *
 * `@dimforge/rapier3d-deterministic-compat`, pinned to exactly 0.21.0 (design L1, L2): the deterministic build (no
 * SIMD, software maths) and the compat packaging. The compat build inlines its `.wasm` as base64; since GH-1874 the
 * app's Vite plugin (`packages/app/vite-plugin-rapier-wasm.ts`) swaps that literal for a URL to the byte-identical
 * `.wasm` the package ships beside it, because an ES module is never unloaded and the page otherwise kept the 3.95 MiB
 * literal and the 4.4 MB module source for life. It is a DYNAMIC import, so it is fetched only when something asks: the
 * renderer asks only when its preset's ragdoll cap is above zero, so the `low` preset never loads it.
 *
 * Only `packages/render/src/three/physics/**` may import `@dimforge/*`, and only `ThreeRenderer.ts` may import this
 * folder: `tools/physics_fence.mjs`, pinned by `tools/src/physics_fence.test.ts`.
 */
import type RAPIER_NS from '@dimforge/rapier3d-deterministic-compat';

export type Rapier = typeof RAPIER_NS;

let pending: Promise<Rapier> | null = null;
let requests = 0;

const importRapier = async (): Promise<Rapier> => (await import('@dimforge/rapier3d-deterministic-compat')).default;

/**
 * Loads and initialises Rapier once; every later call shares the same promise. A FAILED load is not kept (GH-1874): the
 * WASM is a fetch now, so a transient failure costs that mission's ragdolls (each renderer's `RagdollSystem` asks once)
 * and the next caller tries again, instead of every mission for the page's life. `importer` is the test seam.
 */
export function loadRapier(importer: () => Promise<Rapier> = importRapier): Promise<Rapier> {
  if (pending === null) {
    requests++;
    const p = importer().then(async (R) => {
      await R.init();
      return R;
    });
    pending = p;
    p.catch(() => {
      if (pending === p) pending = null;
    });
  }
  return pending;
}

/** How many times the module was actually requested (0 or 1): the witness that a preset with no physics loads none. */
export function rapierRequests(): number {
  return requests;
}
