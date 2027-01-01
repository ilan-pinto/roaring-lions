/**
 * GH-3000: what the first frame of a ragdoll burst spends, stage by stage, on the CPU (Node's V8, the WASM the player runs).
 *
 *   RAGDOLL_FIRST_FRAME=1 pnpm exec vitest run packages/render/src/three/physics/ragdoll-first-frame.test.ts
 *
 * Off by default. Real GLBs, real Rapier; no renderer and no GPU, so a shader compile is NOT in these numbers (the browser half
 * reads that). Each stage is timed on its FIRST call in the process ("cold": the JIT has seen nothing) and then over REPEATS fresh
 * entities ("warm": the median), because a burst on a page that has already played one is warm.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { describe, it } from 'vitest';
import { parseGlbHeadless } from '../units/headless-gltf';
import { buildMeshUnitTemplate, instantiateMeshUnit, type MeshUnitTemplate } from '../units/mesh-unit';
import { liveFigureRoots } from '../units/mesh-death';
import { loadRapier } from './rapier';
import { HANDOFF_MS, buildFigures, captureScreenPose, groundPatch, writePose, blendFromScreen } from './ragdoll-rig';
import { POSE_STRIDE, RagdollIncident } from './ragdoll-world';
import { RagdollSystem } from './ragdoll-system';
import { squad as syntheticSquad, groundPatch as benchGround } from './ragdoll-bench-lib';

/** WARM=none (default) | system (what ships: `RagdollSystem.rehearse`, two tasks) | wasm (a synthetic squad stepped in a throwaway world) | full (a whole rehearsal handoff on a throwaway entity). */
const WARM = process.env.WARM ?? 'none';

const ON = process.env.RAGDOLL_FIRST_FRAME === '1';
const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));
const REPEATS = Number(process.env.RAGDOLL_FIRST_FRAME_REPEATS ?? 20);
const AT = { x: 10.5, y: 0, z: 12.5, yaw: 0.7 };

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const now = (): number => performance.now();

describe.runIf(ON)('the first frame of a ragdoll burst (GH-3000)', () => {
  it('times every stage of a handoff', async () => {
    const t0 = now();
    const R = await loadRapier();
    const tRapier = now() - t0;
    const t1 = now();
    const tpl: MeshUnitTemplate = buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(`${REPO}art/meshes/inf_squad.glb`)), 'kdf', 'inf_squad.glb');
    const tTemplate = now() - t1;

    let tWarm = 0;
    if (WARM === 'system') {
      const w = now();
      const sys = new RagdollSystem<number>(16, { groundAt: () => 0, boxesNear: () => [] }, () => Promise.resolve(R));
      sys.rehearse(tpl, 'inf_squad');
      await new Promise((r) => setTimeout(r, 400));
      tWarm = now() - w;
      sys.dispose();
    }
    if (WARM === 'wasm') {
      const w = now();
      const inc = new RagdollIncident(R, { t0Ms: 0, figures: syntheticSquad(3), ground: benchGround(), boxes: [] });
      for (let k = 1; k <= 4; k++) inc.advanceTo((k * 50) / 3);
      inc.dispose();
      tWarm = now() - w;
    }
    if (WARM === 'full') {
      const w = now();
      const e = instantiateMeshUnit(tpl, 'inf_squad');
      const { figures } = buildFigures(e, tpl, AT, { entityId: 1, deathTick: 1, away: [1, 0] });
      const inc = new RagdollIncident(R, { t0Ms: 0, figures, ground: groundPatch(AT.x, AT.z, () => 0), boxes: [] });
      for (let k = 1; k <= 4; k++) inc.advanceTo((k * 50) / 3);
      inc.dispose();
      tWarm = now() - w;
    }
    const stages = ['claim', 'capture1', 'buildFigures', 'capture2', 'ground', 'incident', 'poseBuf', 'firstAdvance', 'draw'] as const;
    const cold: Record<string, number> = {};
    const warm: Record<string, number[]> = Object.fromEntries(stages.map((s) => [s, []]));
    let bodies = 0;
    for (let rep = 0; rep <= REPEATS; rep++) {
      const e = instantiateMeshUnit(tpl, 'inf_squad');
      const rec = (name: string, ms: number): void => {
        if (rep === 0) cold[name] = ms;
        else warm[name].push(ms);
      };
      let t = now();
      const figs = liveFigureRoots(e.root).length;
      rec('claim', now() - t);
      void figs;
      t = now();
      const screen = captureScreenPose(e.root);
      rec('capture1', now() - t);
      t = now();
      const { figures, driver } = buildFigures(e, tpl, AT, { entityId: 7 + rep, deathTick: 40, away: [0.6, 0.8] });
      rec('buildFigures', now() - t);
      t = now();
      const target = captureScreenPose(e.root);
      rec('capture2', now() - t);
      t = now();
      const ground = groundPatch(AT.x, AT.z, () => 0);
      rec('ground', now() - t);
      t = now();
      const inc = new RagdollIncident(R, { t0Ms: 40 * 50 + HANDOFF_MS, figures, ground, boxes: [] });
      rec('incident', now() - t);
      bodies = inc.bodyCount;
      t = now();
      const pose = new Float64Array(inc.bodyCount * POSE_STRIDE);
      rec('poseBuf', now() - t);
      const t0Ms = 40 * 50 + HANDOFF_MS;
      t = now();
      inc.advanceTo(t0Ms + 16.7);
      rec('firstAdvance', now() - t);
      t = now();
      target.bones.forEach((b, i) => {
        b.position.copy(target.p[i]);
        b.quaternion.copy(target.q[i]);
        b.scale.copy(target.s[i]);
      });
      e.root.updateMatrixWorld(true);
      writePose(driver, inc.poseAt(t0Ms + 16.7, pose));
      blendFromScreen(screen, e.root, 0.1);
      rec('draw', now() - t);
      inc.dispose();
    }
    const lines: string[] = [];
    lines.push(`WARM=${WARM}: ${tWarm.toFixed(1)} ms spent before the first real handoff`);
    lines.push(`Rapier import + init: ${tRapier.toFixed(1)} ms (mission load, not a frame); template build: ${tTemplate.toFixed(1)} ms; ${bodies} bodies an inf_squad incident`);
    lines.push('stage           cold ms   warm median ms  (n=' + REPEATS + ')');
    let c = 0;
    let w = 0;
    for (const s of stages) {
      const m = median(warm[s]);
      c += cold[s];
      w += m;
      lines.push(`${s.padEnd(14)} ${cold[s].toFixed(2).padStart(8)}   ${m.toFixed(2).padStart(8)}`);
    }
    lines.push(`${'TOTAL'.padEnd(14)} ${c.toFixed(2).padStart(8)}   ${w.toFixed(2).padStart(8)}`);
    console.log('\n' + lines.join('\n'));
  }, 120_000);
});
