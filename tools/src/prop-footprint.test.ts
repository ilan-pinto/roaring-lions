/**
 * GH-2648: the wrecked car grew to a real 4.2 m, longer than a 3 m tile, so the placer turns it (and nudges it) clear of
 * walls and the road surface. Walked on the shipped map with the most prop triangles. The footprint is written here by
 * hand, not read from the placer.
 */
import { describe, expect, it } from 'vitest';
import { maps } from '../../packages/data/src/content';
import { parseMap, type MapJson } from '../../packages/data/src/map';
import structures from '../../data/structures.json';
import { cachedRoadGraph } from '../../packages/render/src/three/terrain/decor-place';
import { PROP_CAP, propPlacements } from '../../packages/render/src/three/terrain/prop-place';
import { ROAD_HALF_WIDTH, roadDistanceAt } from '../../packages/render/src/three/terrain/road-graph';
import type { TerrainInput } from '../../packages/render/src/three/terrain/types';
import { terrainTonesFor } from '../../packages/app/src/terrain-themes';

/** A 4.2 x 1.757 m car on 3 m tiles. */
const LONG = 4.2 / 3;
const WIDE = 1.757 / 3;

const lowProfile = new Set(
  Object.entries(structures.types as Record<string, { low_profile?: boolean }>)
    .filter(([, t]) => t.low_profile === true)
    .map(([id]) => id)
);

function inputOf(id: keyof typeof maps): TerrainInput {
  const m = parseMap(maps[id] as unknown as MapJson);
  // The draw mask: a low fence or wall stands on open ground (`draw-mask.ts`).
  const blocked = m.blocked.slice();
  for (const s of m.structures) if (lowProfile.has(s.type)) for (const t of s.tiles) blocked[t] = 0;
  return { width: m.width, height: m.height, decor: m.decor, elevation: m.elevation, blocked, cover: m.cover, boulder: m.boulder, propMix: terrainTonesFor(m).propMix };
}

describe('a wrecked car stands clear (GH-2648)', () => {
  it('moves no other prop and loses no wreck, on any shipped map', () => {
    const ids = Object.keys(maps) as (keyof typeof maps)[];
    expect(ids.length).toBeGreaterThanOrEqual(59);
    let turned = 0;
    for (const id of ids) {
      const input = inputOf(id);
      const off = propPlacements(input, PROP_CAP, false);
      const on = propPlacements(input, PROP_CAP, true);
      expect(on.map((p) => p.kind), id).toEqual(off.map((p) => p.kind));
      on.forEach((p, i) => {
        if (p.kind !== 'wrecked_car') expect(p, id).toEqual(off[i]);
        else if (p.x !== off[i].x || p.z !== off[i].z || p.yawTurns !== off[i].yawTurns) turned++;
      });
    }
    // The two runs do differ, so the comparison above is not of a thing with itself.
    expect(turned).toBeGreaterThan(0);
  });

  it.each(['khan_rafid_3', 'khan_rafid_2', 'qasr_liwan_5'] as const)('%s: no wreck in a wall or on the road', (id) => {
    const input = inputOf(id);
    const graph = cachedRoadGraph(input);
    const cars = propPlacements(input).filter((p) => p.kind === 'wrecked_car');
    expect(cars.length).toBeGreaterThan(0);
    const bad: string[] = [];
    expect(lowProfile.has('wall')).toBe(true);
    for (const p of cars) {
      const th = p.yawTurns * Math.PI * 2;
      for (let i = 0; i <= 28; i++) {
        for (let j = 0; j <= 12; j++) {
          const a = (i / 28 - 0.5) * LONG;
          const b = (j / 12 - 0.5) * WIDE;
          // three.js yaw about +Y maps +X to (cos, -sin).
          const x = p.x + a * Math.cos(th) + b * Math.sin(th);
          const z = p.z - a * Math.sin(th) + b * Math.cos(th);
          const t = Math.floor(z) * input.width + Math.floor(x);
          if (input.blocked[t] !== 0 || roadDistanceAt(graph, x, z) < ROAD_HALF_WIDTH) {
            bad.push(`${p.x.toFixed(2)},${p.z.toFixed(2)} yaw ${p.yawTurns.toFixed(3)}`);
          }
        }
      }
    }
    expect([...new Set(bad)]).toEqual([]);
  });
});
