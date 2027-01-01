// GH-3295: every building with room for two squads or more, on every shipped map: the squads let out of it stand on their own side of every
// wall. The first form of the rule put one 2 tiles from a door in Qasr Liwan V that is an 18-tile walk away, and two on Wadi Tarfan, a versus
// map, across a wall. The walk is counted by this file's own flood (8 ways, no corner cutting), never by the sim's.
import { describe, expect, it } from 'vitest';
import { applyTerrain, parseMap, structures } from '@lions/data';
import { maps } from '@lions/data/content';
import { fx, Sim, type UnitTypeJson } from '@lions/sim';
import type { StructureTypeJson } from '../../packages/sim/src/structures';

const SQUAD: UnitTypeJson = {
  id: 'he_squad', role: 'infantry', abilities: ['garrison'],
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1, footprint: { half_length_tiles: 0.45, half_width_tiles: 0.45 } },
  sensors: { optics: 1, sight_tiles: 2, signature: 1 },
};
const types = structures as unknown as Record<string, StructureTypeJson>;

/** Walked tiles from (sx, sy) to every tile, -1 where nobody gets. */
function walks(blocked: Uint8Array, w: number, h: number, sx: number, sy: number): Int32Array {
  const d = new Int32Array(w * h).fill(-1);
  const q = [sy * w + sx];
  d[q[0]] = 0;
  for (const t of q) {
    const x = t % w;
    const y = (t - x) / w;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const [nx, ny] = [x + dx, y + dy];
      if (nx < 0 || ny < 0 || nx >= w || ny >= h || blocked[ny * w + nx] !== 0 || d[ny * w + nx] >= 0) continue;
      if (blocked[y * w + nx] !== 0 || blocked[ny * w + x] !== 0) continue;
      d[ny * w + nx] = d[t] + 1;
      q.push(ny * w + nx);
    }
  }
  return d;
}

describe('out of every shipped building (GH-3295)', () => {
  it('no squad comes out on the far side of a wall', () => {
    let houses = 0;
    const bad: string[] = [];
    for (const [id, file] of Object.entries(maps)) {
      const map = parseMap(file);
      const { width: w, height: h } = map;
      const sim = new Sim({ seed: 1, width: w, height: h, capacity: 4096 });
      const squad = sim.addUnitType(SQUAD);
      const typeId = new Map(Object.entries(types).map(([k, t]) => [k, sim.addStructureType(t)]));
      const slots = map.structures.map((st) => {
        sim.addStructure(typeId.get(st.type) ?? -1, st.tiles);
        return types[st.type].garrison_slots ?? 0;
      });
      applyTerrain(map, sim);
      slots.forEach((n, s) => {
        if (n < 2) return;
        const [ex, ey] = sim.structureExit(s);
        const [sx, sy] = [ex >> 16, ey >> 16];
        if (sim.blocked[sy * w + sx] !== 0) return; // shut in: he stays where he is
        houses++;
        const men = Array.from({ length: Math.min(n, 5) }, () => sim.spawn(squad, 0, fx.from(0.5), fx.from(0.5), 0));
        for (const m of men) (sim as unknown as { enterStructure(id: number, s: number): void }).enterStructure(m, s);
        sim.queueCommand({ kind: 'halt', ids: men });
        sim.tick();
        const d = walks(sim.blocked, w, h, sx, sy);
        men.forEach((m, k) => {
          const [tx, ty] = [sim.state.posX[m] >> 16, sim.state.posY[m] >> 16];
          const straight = Math.max(Math.abs(tx - sx), Math.abs(ty - sy));
          const walk = d[ty * w + tx];
          if (sim.state.garrisonedIn[m] !== -1 || walk < 0 || walk > straight + 1) bad.push(`${id} building ${s} (${sx},${sy}) squad ${k + 1} at (${tx},${ty}): ${straight} away, ${walk} to walk`);
          sim.debugKill(m);
        });
      });
    }
    expect(bad).toEqual([]);
    expect(houses).toBeGreaterThan(500);
  }, 120_000);
});
