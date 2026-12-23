/**
 * GH-3000: where a ragdoll burst's STEADY frame cost goes, on the CPU (Node's V8, the WASM a player runs), by stage. The on-minus-off
 * median in `perf:fx --ragdoll-ab` (1.20 ms on `high`, limit 1.0) is a whole-burst median, so it is set by the long middle of the
 * burst, when every incident is stepping and being drawn, not by the handoff frames at its start.
 *
 *   RAGDOLL_BURST=1 pnpm exec vitest run packages/render/src/three/physics/ragdoll-burst-split.test.ts
 *
 * Off by default. The burst is `perf:fx`'s: the cap's worth of two-figure teams (`at_team`) killed over four ticks (2, 2, 2, 2 here,
 * `high` = 16 figures = 8 teams), frames at 60 Hz of sim time from the first kill to 4.5 s after the last, the rehearsal already run
 * (`RagdollSystem.rehearse`). Every frame is the same calls `RagdollSystem.update` makes, each bracketed: the steps, `poseAt`, the
 * bone writes, the blend. No GPU: a skinned mesh's bone upload and draw are the same in both arms and are NOT here, and nor is the
 * off arm's animated fall, which the OFF row of `perf:fx` pays for its first second and the ON row does not. The conditions print.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { describe, it } from 'vitest';
import { parseGlbHeadless } from '../units/headless-gltf';
import { buildMeshUnitTemplate, instantiateMeshUnit, type MeshUnitEntity, type MeshUnitTemplate } from '../units/mesh-unit';
import { loadRapier } from './rapier';
import { HANDOFF_MS, blendFromScreen, buildFigures, captureScreenPose, groundPatch, writePose, BLEND_MS, type RagdollDriver, type ScreenPose } from './ragdoll-rig';
import { POSE_STRIDE, PHYSICS_STEP_MS, RagdollIncident, poseDigest } from './ragdoll-world';
import { RagdollSystem } from './ragdoll-system';
import type { Rapier } from './rapier';

const ON = process.env.RAGDOLL_BURST === '1';
const TEAM = process.env.RAGDOLL_BURST_TEAM ?? 'at_team';
const TEAMS = Number(process.env.RAGDOLL_BURST_TEAMS ?? 8);
const PASSES = Number(process.env.RAGDOLL_BURST_PASSES ?? 5);
const REPO = fileURLToPath(new URL('../../../../../', import.meta.url));
const FRAME_MS = 1000 / 60;
const now = (): number => performance.now();
const med = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const p95 = (xs: number[]): number => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.ceil(0.95 * xs.length) - 1)];

interface Live {
  entity: MeshUnitEntity;
  inc: RagdollIncident;
  driver: RagdollDriver;
  screen: ScreenPose;
  target: ScreenPose;
  t0: number;
  pose: Float64Array;
}

/** Death `k` of the burst: tick `floor(k / (TEAMS/4))`, a team every 4 tiles along x. */
const deathOf = (k: number): { tick: number; at: { x: number; y: number; z: number; yaw: number } } => ({
  tick: Math.floor((k * 4) / TEAMS),
  at: { x: 10.5 + 4 * k, y: 0, z: 12.5, yaw: 0.7 },
});

describe.runIf(ON)('the steady cost of a ragdoll burst (GH-3000)', () => {
  it('splits a burst frame by stage', async () => {
    const R: Rapier = await loadRapier();
    const tpl: MeshUnitTemplate = buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${TEAM}.glb`)), 'kdf', `${TEAM}.glb`);
    const ENV = { groundAt: (): number => 0, boxesNear: () => [] };

    // The rehearsal first, as the game has it by the first death.
    const warm = new RagdollSystem<number>(16, ENV, () => Promise.resolve(R));
    warm.rehearse(tpl, TEAM);
    await new Promise((r) => setTimeout(r, 500));
    warm.dispose();

    const lastTick = deathOf(TEAMS - 1).tick;
    const endMs = lastTick * 50 + HANDOFF_MS + 4500;
    const passes: { totalMed: number; totalP95: number; totalMax: number; frames: number; comp: Record<string, number>; handoffFrames: number[]; busyMed: number; steps: number; bodies: number; frozenAt: number[] }[] = [];

    for (let pass = 0; pass < PASSES; pass++) {
      const live: Live[] = [];
      const entities = Array.from({ length: TEAMS }, () => instantiateMeshUnit(tpl, TEAM));
      const comp: Record<string, number[]> = { handoff: [], advance: [], poseAt: [], bones: [], blend: [] };
      const totals: number[] = [];
      const handoffFrames: number[] = [];
      const busy: number[] = [];
      let steps = 0;
      const frozenAt: number[] = [];
      let k = 0;
      for (let simMs = 0; simMs <= endMs; simMs += FRAME_MS) {
        const f0 = now();
        let tHand = 0;
        let tAdv = 0;
        let tPose = 0;
        let tBones = 0;
        let tBlend = 0;
        // Handoffs due this frame, in death order.
        while (k < TEAMS && deathOf(k).tick * 50 + HANDOFF_MS <= simMs) {
          const h0 = now();
          const d = deathOf(k);
          const e = entities[k];
          const screen = captureScreenPose(e.root);
          const { figures, driver } = buildFigures(e, tpl, d.at, { entityId: k + 1, deathTick: d.tick, away: [0.6, 0.8] });
          const target = captureScreenPose(e.root);
          const t0 = d.tick * 50 + HANDOFF_MS;
          const inc = new RagdollIncident(R, { t0Ms: t0, figures, ground: groundPatch(d.at.x, d.at.z, () => 0), boxes: [] });
          live.push({ entity: e, inc, driver, screen, target, t0, pose: new Float64Array(inc.bodyCount * POSE_STRIDE) });
          tHand += now() - h0;
          k++;
        }
        for (let i = live.length - 1; i >= 0; i--) {
          const a = live[i];
          const s0 = a.inc.steps;
          let t = now();
          a.inc.advanceTo(simMs);
          tAdv += now() - t;
          steps += a.inc.steps - s0;
          t = now();
          const pose = a.inc.poseAt(simMs, a.pose);
          tPose += now() - t;
          t = now();
          a.target.bones.forEach((b, j) => {
            b.position.copy(a.target.p[j]);
            b.quaternion.copy(a.target.q[j]);
            b.scale.copy(a.target.s[j]);
          });
          a.entity.root.position.copy(a.target.rootP);
          a.entity.root.rotation.y = a.target.rootYaw;
          a.entity.root.updateMatrixWorld(true);
          writePose(a.driver, pose);
          tBones += now() - t;
          t = now();
          blendFromScreen(a.screen, a.entity.root, (simMs - a.t0) / BLEND_MS);
          tBlend += now() - t;
          if (a.inc.frozen) {
            frozenAt.push(simMs);
            live.splice(i, 1);
          }
        }
        const total = now() - f0;
        if (live.length > 0 || tHand > 0) {
          totals.push(total);
          comp.handoff.push(tHand);
          comp.advance.push(tAdv);
          comp.poseAt.push(tPose);
          comp.bones.push(tBones);
          comp.blend.push(tBlend);
          if (tHand > 0) handoffFrames.push(total);
          else busy.push(total);
        }
      }
      passes.push({
        totalMed: med(totals), totalP95: p95(totals), totalMax: Math.max(...totals), frames: totals.length,
        comp: Object.fromEntries(Object.entries(comp).map(([n, v]) => [n, v.reduce((a, b) => a + b, 0) / v.length])),
        handoffFrames, busyMed: med(busy), steps, bodies: 0, frozenAt,
      });
      for (const l of live) l.inc.dispose();
    }

    const lines: string[] = [];
    lines.push(`${TEAMS} x ${TEAM}, ${PASSES} passes (rehearsal run first); frames at ${FRAME_MS.toFixed(2)} ms of sim time, first kill to 4.5 s after the last; Node ${process.version}`);
    const col = (f: (p: (typeof passes)[number]) => number): string => `${med(passes.map(f)).toFixed(3)}`;
    lines.push(`frames timed (a live incident or a handoff): ${passes[0].frames}`);
    lines.push(`frame total ms: median ${col((p) => p.totalMed)}  p95 ${col((p) => p.totalP95)}  max ${col((p) => p.totalMax)}`);
    lines.push(`  frames with no handoff: median ${col((p) => p.busyMed)}; frames with a handoff: median ${col((p) => med(p.handoffFrames))} (n=${passes[0].handoffFrames.length})`);
    lines.push('mean ms a timed frame spends in (median over passes):');
    let sum = 0;
    for (const n of ['handoff', 'advance', 'poseAt', 'bones', 'blend']) {
      const v = med(passes.map((p) => p.comp[n]));
      sum += v;
      lines.push(`  ${n.padEnd(8)} ${v.toFixed(3)}`);
    }
    lines.push(`  ${'sum'.padEnd(8)} ${sum.toFixed(3)}`);
    lines.push(`physics steps taken a pass: ${passes[0].steps}; incidents froze at sim ms: ${passes[0].frozenAt.map((x) => x.toFixed(0)).join(' ')}`);
    console.log('\n' + lines.join('\n'));
    void PHYSICS_STEP_MS;
  }, 300_000);

  it('splits ONE incident step: the WASM step against the JS around it, and whether the bodies ever sleep', async () => {
    const R: Rapier = await loadRapier();
    const tpl: MeshUnitTemplate = buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${TEAM}.glb`)), 'kdf', `${TEAM}.glb`);
    const warm = new RagdollSystem<number>(16, { groundAt: () => 0, boxesNear: () => [] }, () => Promise.resolve(R));
    warm.rehearse(tpl, TEAM);
    await new Promise((r) => setTimeout(r, 500));
    warm.dispose();
    type Inner = { world: { step: () => void; bodies: { len: () => number } }; bodies: { isSleeping(): boolean; linvel(): { x: number; y: number; z: number } }[]; readPose: (o: Float64Array) => void; applyTone: () => void };
    const acc = { step: [] as number[], read: [] as number[], tone: [] as number[], total: [] as number[], asleep: [] as number[], speed: [] as number[] };
    for (let pass = 0; pass < PASSES; pass++) {
      const e = instantiateMeshUnit(tpl, TEAM);
      const d = deathOf(0);
      const { figures } = buildFigures(e, tpl, d.at, { entityId: 1, deathTick: d.tick, away: [0.6, 0.8] });
      const inc = new RagdollIncident(R, { t0Ms: 0, figures, ground: groundPatch(d.at.x, d.at.z, () => 0), boxes: [] });
      const inner = inc as unknown as Inner;
      if (pass === 0) {
        let idx = 0;
        const rows: string[] = [];
        figures.forEach((f, fi) => f.bodies.forEach((b, bi) => { rows.push(`#${idx++}=f${fi}b${bi}${b.slung ? ' SLUNG' : ''}${b.hinge ? ' hinge' : ''} r=${b.capsule.radius.toFixed(3)} hh=${b.capsule.halfHeight.toFixed(3)} parent=${b.parent}`); }));
        console.log('bodies: ' + rows.join(' ; '));
      }
      const w = inner.world;
      const origStep = w.step.bind(w);
      let tStep = 0;
      w.step = (): void => {
        const t = now();
        origStep();
        tStep = now() - t;
      };
      const origRead = inner.readPose.bind(inc);
      let tRead = 0;
      inner.readPose = (o): void => {
        const t = now();
        origRead(o);
        tRead = now() - t;
      };
      const origTone = inner.applyTone.bind(inc);
      let tTone = 0;
      inner.applyTone = (): void => {
        const t = now();
        origTone();
        tTone = now() - t;
      };
      for (let n = 1; n <= 240 && !inc.frozen; n++) {
        const t = now();
        inc.advanceTo(n * PHYSICS_STEP_MS);
        const tot = now() - t;
        {
          acc.step[n] = (acc.step[n] ?? 0) + tStep / PASSES;
          acc.read[n] = (acc.read[n] ?? 0) + tRead / PASSES;
          acc.tone[n] = (acc.tone[n] ?? 0) + tTone / PASSES;
          acc.total[n] = (acc.total[n] ?? 0) + tot / PASSES;
        }
        if (pass === 0 && !inc.frozen) {
          acc.asleep[n] = inner.bodies.filter((b) => b.isSleeping()).length;
          if (n === 100 || n === 200) {
            const rows = (inner.bodies as unknown as { linvel(): { x: number; y: number; z: number }; angvel(): { x: number; y: number; z: number }; translation(): { y: number }; mass(): number }[])
              .map((b, i) => ({ i, v: Math.hypot(b.linvel().x, b.linvel().y, b.linvel().z), w: Math.hypot(b.angvel().x, b.angvel().y, b.angvel().z), y: b.translation().y, m: b.mass() }))
              .filter((r) => r.v >= 0.05 || r.w >= 0.1);
            console.log(`step ${n}: bodies over the freeze line (index, m/s, rad/s, y, kg): ` + (rows.map((r) => `#${r.i} ${r.v.toFixed(3)} ${r.w.toFixed(3)} y=${r.y.toFixed(2)} ${r.m.toFixed(1)}`).join(' | ') || 'none'));
          }
          acc.speed[n] = Math.max(...inner.bodies.map((b) => Math.hypot(b.linvel().x, b.linvel().y, b.linvel().z)));
        }
      }
      inc.dispose();
    }
    const range = (a: number[], lo: number, hi: number): number => med(a.slice(lo, hi + 1));
    const lines = ['one at_team incident, per STEP (ms, median over the step range; mean of ' + PASSES + ' passes per step):', 'steps      total   world.step  readPose  tone    | bodies asleep (of 22 or so)  max speed m/s'];
    for (const [lo, hi] of [[1, 36], [37, 80], [81, 140], [141, 200], [201, 239]]) {
      lines.push(`${String(lo).padStart(3)}-${String(hi).padEnd(3)}  ${range(acc.total, lo, hi).toFixed(3).padStart(8)} ${range(acc.step, lo, hi).toFixed(3).padStart(10)} ${range(acc.read, lo, hi).toFixed(3).padStart(9)} ${range(acc.tone, lo, hi).toFixed(3).padStart(7)}   | ${String(range(acc.asleep, lo, hi)).padStart(4)}   ${range(acc.speed, lo, hi).toFixed(3)}`);
    }
    console.log('\n' + lines.join('\n'));
  }, 300_000);

  it('does the ground patch size change a step, or the answer? (half-width in tiles)', async () => {
    const R: Rapier = await loadRapier();
    const tpl: MeshUnitTemplate = buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${TEAM}.glb`)), 'kdf', `${TEAM}.glb`);
    const warm = new RagdollSystem<number>(16, { groundAt: () => 0, boxesNear: () => [] }, () => Promise.resolve(R));
    warm.rehearse(tpl, TEAM);
    await new Promise((r) => setTimeout(r, 500));
    warm.dispose();
    const lines = ['ground half-width (tiles), triangles, median ms per world.step over 239 steps, pose digest after 240 steps'];
    for (const half of [6, 4, 3, 2]) {
      const times: number[] = [];
      let digest = '';
      for (let pass = 0; pass < PASSES; pass++) {
        const e = instantiateMeshUnit(tpl, TEAM);
        const d = deathOf(0);
        const { figures } = buildFigures(e, tpl, d.at, { entityId: 1, deathTick: d.tick, away: [0.6, 0.8] });
        const ground = groundPatch(d.at.x, d.at.z, () => 0, half);
        const inc = new RagdollIncident(R, { t0Ms: 0, figures, ground, boxes: [] });
        const t = now();
        for (let n = 1; n <= 239; n++) inc.advanceTo(n * PHYSICS_STEP_MS);
        times.push((now() - t) / 239);
        digest = String(poseDigest(inc.snapshot()));
        inc.dispose();
      }
      lines.push(`${String(half).padStart(2)}  ${String(ground0(half)).padStart(5)}  ${med(times).toFixed(3)}  ${digest}`);
    }
    console.log('\n' + lines.join('\n'));
  }, 300_000);
  it('what would damping the slung things buy (an experiment on the incident, NOT the shipped behaviour)', async () => {
    const R: Rapier = await loadRapier();
    const lines = ['team, angular damping on slung bodies (1/s): steps to freeze, max drift of the MEN (cm) and of the slung thing (cm) against damping 0 at the same step count'];
    for (const team of ['at_team', 'inf_squad', 'breach_team']) {
      const tpl = buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${team}.glb`)), 'kdf', `${team}.glb`);
      const e0 = instantiateMeshUnit(tpl, team);
      const d = deathOf(0);
      const { figures } = buildFigures(e0, tpl, d.at, { entityId: 1, deathTick: d.tick, away: [0.6, 0.8] });
      const slung: boolean[] = figures.flatMap((f) => f.bodies.map((b) => b.slung === true));
      let base: Float64Array | null = null;
      for (const damp of [0, 0.5, 1, 2, 4]) {
        const inc = new RagdollIncident(R, { t0Ms: 0, figures, ground: groundPatch(d.at.x, d.at.z, () => 0), boxes: [] });
        const bodies = (inc as unknown as { bodies: { setAngularDamping(x: number): void }[] }).bodies;
        if (damp > 0) bodies.forEach((b, i) => slung[i] && b.setAngularDamping(damp));
        let at = 0;
        for (let n = 1; n <= 240 && !inc.frozen; n++) {
          inc.advanceTo(n * PHYSICS_STEP_MS);
          at = n;
        }
        const pose = inc.snapshot();
        if (damp === 0) base = pose;
        let men = 0;
        let thing = 0;
        for (let i = 0; i < slung.length; i++) {
          const dd = Math.hypot(pose[i * 7] - (base?.[i * 7] ?? 0), pose[i * 7 + 1] - (base?.[i * 7 + 1] ?? 0), pose[i * 7 + 2] - (base?.[i * 7 + 2] ?? 0)) * 100;
          if (slung[i]) thing = Math.max(thing, dd);
          else men = Math.max(men, dd);
        }
        lines.push(`${team.padEnd(11)} ${String(damp).padStart(3)}  froze at step ${String(at).padStart(3)}${inc.frozen ? '' : ' (not)'}  men ${men.toFixed(1).padStart(5)} cm  slung ${thing.toFixed(1).padStart(5)} cm`);
        inc.dispose();
      }
    }
    console.log('\n' + lines.join('\n'));
  }, 300_000);
});

describe.runIf(ON)('how far does a body move after step N (GH-3000)', () => {
  it('prints the largest move of any body from step N to the 240-step freeze, per team', async () => {
    const R: Rapier = await loadRapier();
    const lines = ['team  N: largest move of any body from step N to step 240 (cm), and the step the freeze rule actually stops at'];
    for (const team of ['at_team', 'inf_squad', 'breach_team', 'sniper_team', 'mortar_team']) {
      const tpl = buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(`${REPO}art/meshes/${team}.glb`)), 'kdf', `${team}.glb`);
      const e0 = instantiateMeshUnit(tpl, team);
      const d = deathOf(0);
      const { figures } = buildFigures(e0, tpl, d.at, { entityId: 1, deathTick: d.tick, away: [0.6, 0.8] });
      const inc = new RagdollIncident(R, { t0Ms: 0, figures, ground: groundPatch(d.at.x, d.at.z, () => 0), boxes: [] });
      const snaps = new Map<number, Float64Array>();
      let stopped = 0;
      for (let n = 1; n <= 240 && !inc.frozen; n++) {
        inc.advanceTo(n * PHYSICS_STEP_MS);
        stopped = n;
        if ([60, 90, 120, 150, 180, 210].includes(n)) snaps.set(n, inc.snapshot());
      }
      const end = inc.snapshot();
      const row = [...snaps].map(([n, a]) => {
        let m = 0;
        for (let i = 0; i < end.length / 7; i++) m = Math.max(m, Math.hypot(end[i * 7] - a[i * 7], end[i * 7 + 1] - a[i * 7 + 1], end[i * 7 + 2] - a[i * 7 + 2]) * 100);
        return `${n}: ${m.toFixed(1)}`;
      });
      lines.push(`${team.padEnd(12)} ${row.join('  ')}   | froze at ${stopped}`);
      inc.dispose();
    }
    console.log('\n' + lines.join('\n'));
  }, 300_000);
});

const ground0 = (half: number): number => 2 * Math.round((2 * half) / 0.5) ** 2;
