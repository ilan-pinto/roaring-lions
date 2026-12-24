// GH-3063 report-only: which hostile unit or person stood on lit ground at tick 0 under the old fog rule (flat ground, no windows) and stands
// in the dark under the new one, for the missions named on the command line, with its type and tile. Changes nothing. A companion to
// fog-openings-probe.ts, which reads every mission and counts them.
//   cd tools && node_modules/.bin/tsx src/fog-dark-probe.ts <mission id> [<mission id> ...]
// With no id it reads qarn_hadid_2_foothold and umm_zeitoun_3_clearance (the two the GH-3063 table names).
import { computeFog } from '../../packages/render/src/three/fog';
import { fogReliefOf, fogWindowOf } from '../../packages/render/src/three/fog-relief';
import { fx } from '@lions/sim';
import { missionWorld } from './mission-harness';
const ids = process.argv.slice(2).length > 0 ? process.argv.slice(2) : ['qarn_hadid_2_foothold', 'umm_zeitoun_3_clearance'];
for (const id of ids) {
  const { sim, mission } = missionWorld(id, {});
  const st = sim.state;
  const sightByType = new Float64Array(sim.unitTypes.length);
  for (let t = 0; t < sim.unitTypes.length; t++) sightByType[t] = fx.toNumber(sim.unitTypes[t].sight);
  const relief = fogReliefOf(sim);
  const flat = { ...relief, elevation: new Uint8Array(sim.width * sim.height) };
  const input = { width: sim.width, height: sim.height, entityCount: sim.entityCount, alive: st.alive, side: st.side, typeIdx: st.typeIdx, posX: st.posX, posY: st.posY, sightByType, blocked: sim.blocked,
    isLowProfile: (x: number, y: number) => { const s = sim.structureAt(x, y); return s >= 0 && sim.structureTypes[sim.structures.typeIdx[s]].lowProfile; }, viewerSide: 0 as const };
  const o = computeFog(new Uint8Array(sim.width * sim.height), { ...input, relief: flat, windowOf: () => null });
  const n = computeFog(new Uint8Array(sim.width * sim.height), { ...input, relief, windowOf: fogWindowOf(sim) });
  for (let i = 0; i < sim.entityCount; i++) {
    if (st.alive[i] !== 1 || st.side[i] === 0) continue;
    const k = (st.posY[i] >> 16) * sim.width + (st.posX[i] >> 16);
    if (o[k] !== 0 && n[k] === 0) console.log(id, 'entity', i, sim.unitTypes[st.typeIdx[i]].id, 'at', st.posX[i] / 65536, st.posY[i] / 65536);
  }
  const m = mission as unknown as { enemy?: { placements?: unknown[] }; objectives: { id: string; type: string; target?: unknown; tag?: string; zone?: string }[] };
  console.log(JSON.stringify(m.objectives.filter((x) => x.target !== undefined), null, 0));
}
