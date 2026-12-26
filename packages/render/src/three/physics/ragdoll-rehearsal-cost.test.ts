/** GH-3000: what the rehearsal adds to a mission's boot, as the two timer tasks' own durations (Node, cold process each). Off by default. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { describe, it } from 'vitest';
import { parseGlbHeadless } from '../units/headless-gltf';
import { buildMeshUnitTemplate } from '../units/mesh-unit';
import { loadRapier } from './rapier';
import { RagdollSystem } from './ragdoll-system';

const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));
describe.runIf(process.env.RAGDOLL_REHEARSAL_COST === '1')('rehearsal cost (GH-3000)', () => {
  it('times the two tasks', async () => {
    const team = process.env.TEAM ?? 'inf_squad';
    const tpl = buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${team}.glb`)), 'kdf', `${team}.glb`);
    const t0 = performance.now();
    const R = await loadRapier();
    const rapierMs = performance.now() - t0;
    const orig = globalThis.setTimeout;
    const spans: number[] = [];
    (globalThis as unknown as { setTimeout: unknown }).setTimeout = ((fn: () => void, ms?: number) =>
      orig(() => {
        const t = performance.now();
        fn();
        spans.push(performance.now() - t);
      }, ms)) as typeof setTimeout;
    const sys = new RagdollSystem<number>(16, { groundAt: () => 0, boxesNear: () => [] }, () => Promise.resolve(R));
    sys.rehearse(tpl, team);
    await new Promise((r) => orig(r, 500));
    globalThis.setTimeout = orig;
    console.log(`REHEARSAL ${team}: rapier import+init ${rapierMs.toFixed(1)} ms (paid at boot already, with or without the rehearsal); task 1 ${spans[0]?.toFixed(1)} ms, task 2 ${spans[1]?.toFixed(1)} ms, together ${((spans[0] ?? 0) + (spans[1] ?? 0)).toFixed(1)} ms`);
    sys.dispose();
  }, 60_000);
});
