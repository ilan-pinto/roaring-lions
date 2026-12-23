// GH-3063 report-only: every mission whose own force opens with a drone or a scout: what the fog lights at tick 0 under the old rule
// (flat ground, no windows) and the new one (the sim's relief and windows, as the renderer feeds computeFog), and what stands in the
// dark that stood in the light. Changes nothing. Run (prints JSON, one row a mission; redirect it to a file):
//   cd tools && node_modules/.bin/tsx src/fog-openings-probe.ts > fog-openings.json
import { missions } from '@lions/data/content';
import { computeFog } from '../../packages/render/src/three/fog';
import { fogReliefOf, fogWindowOf } from '../../packages/render/src/three/fog-relief';
import { fx } from '@lions/sim';
import { missionWorld } from './mission-harness';

const SCOUT = new Set(['recon_drone', 'scout_shachaf', 'recon_zikit', 'ugv_recon_dog', 'loiter_drone']);
const rows: unknown[] = [];
for (const id of Object.keys(missions).sort()) {
  let w;
  try { w = missionWorld(id, {}); } catch (e) { rows.push({ id, error: String(e).slice(0, 120) }); continue; }
  const { sim, mission } = w;
  const st = sim.state;
  const own: string[] = [];
  for (let i = 0; i < sim.entityCount; i++) if (st.alive[i] === 1 && st.side[i] === 0) { const t = sim.unitTypes[st.typeIdx[i]]; if (SCOUT.has(t.id) || t.isAir) own.push(t.id); }
  if (own.length === 0) continue;
  const sightByType = new Float64Array(sim.unitTypes.length);
  for (let t = 0; t < sim.unitTypes.length; t++) sightByType[t] = fx.toNumber(sim.unitTypes[t].sight);
  const relief = fogReliefOf(sim);
  const flat = { ...relief, elevation: new Uint8Array(sim.width * sim.height) };
  const input = {
    width: sim.width, height: sim.height, entityCount: sim.entityCount, alive: st.alive, side: st.side, typeIdx: st.typeIdx, posX: st.posX, posY: st.posY,
    sightByType, blocked: sim.blocked,
    isLowProfile: (x: number, y: number) => { const s = sim.structureAt(x, y); return s >= 0 && sim.structureTypes[sim.structures.typeIdx[s]].lowProfile; },
    viewerSide: 0 as const,
  };
  const oldFog = computeFog(new Uint8Array(sim.width * sim.height), { ...input, relief: flat, windowOf: () => null });
  const newFog = computeFog(new Uint8Array(sim.width * sim.height), { ...input, relief, windowOf: fogWindowOf(sim) });
  const lit = (f: Uint8Array) => f.reduce((n, v) => n + (v !== 0 ? 1 : 0), 0);
  const at = (f: Uint8Array, i: number) => f[(st.posY[i] >> 16) * sim.width + (st.posX[i] >> 16)] !== 0;
  const lost: Record<string, number> = {};
  const seenBefore: Record<string, number> = {};
  for (let i = 0; i < sim.entityCount; i++) {
    if (st.alive[i] !== 1 || st.side[i] === 0) continue;
    const key = `${st.side[i] === 1 ? 'enemy' : 'people/other'}:${sim.unitTypes[st.typeIdx[i]].id}`;
    if (at(oldFog, i)) { seenBefore[key] = (seenBefore[key] ?? 0) + 1; if (!at(newFog, i)) lost[key] = (lost[key] ?? 0) + 1; }
  }
  const sc = mission as unknown as { name: string; objectives: { text: string }[] };
  rows.push({ id, scouts: own.join(','), litOld: lit(oldFog), litNew: lit(newFog), seenBefore, wentDark: lost, objectives: sc.objectives.map((o) => o.text) });
}
console.log(JSON.stringify(rows, null, 1));
