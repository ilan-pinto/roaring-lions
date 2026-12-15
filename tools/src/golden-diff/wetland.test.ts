// GH-2251 (the sun-glint design's D9): the `wetland` scenario frames road puddles and marsh water in the sandbox force's SIGHT, the
// only place the water glitter draws (its fog gate). The pure, Node-only half (no browser, no capture), in the shape of
// `ragdoll.test.ts`: the framing held to the real spawn and the units' own sight, the URL to what the app parses, and the BASELINES
// entry to what it declares.
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { applyTerrain, parseMap, units } from '@lions/data';
import { maps } from '@lions/data/content';
import { sandboxAnchors } from '../../../packages/app/src/sandbox-anchors';
import { SANDBOX_KDF } from '../../../packages/app/src/sandbox-force';
import { sandboxSpawns } from '../../../packages/app/src/sandbox-spawn';
import { standMapStructures } from '../../../packages/app/src/map-sim';
import { unknownParams } from '../../../packages/app/src/sandbox-help';
import { TERRAIN_WEATHER } from '../../../packages/app/src/terrain-themes';
import { SCENARIOS, WETLAND_SCENARIO, threeUrl } from './capture-protocol';
import { BASELINES, isGated } from './baseline';

describe('the wetland scenario frames water the sandbox force can see (GH-2251, D9)', () => {
  const parsed = parseMap(maps.ein_qasab);
  const sim = new Sim({ seed: 20261215, width: parsed.width, height: parsed.height, capacity: 256 });
  applyTerrain(parsed, sim);
  standMapStructures(sim, parsed);
  const typeOf = new Map<string, number>();
  for (const u of Object.values(units)) typeOf.set(u.id, sim.addUnitType(u as never));
  // The gate's own layout: its captures pass `&layout=table` (asserted below), so the force stands on the table's offsets.
  const spawned = sandboxSpawns(sim, typeOf, sandboxAnchors(parsed), { tunnel: false, sur: false, civ: false, works: false, layout: 'table' });
  const eyes = spawned.player.map((id, i) => {
    const type = SANDBOX_KDF[i]?.[0] ?? '';
    const sight = (units as Record<string, { sensors: { sight_tiles: number } }>)[type]?.sensors.sight_tiles ?? 0;
    return { type, x: sim.state.posX[id] / 65536, y: sim.state.posY[id] / 65536, sight };
  });
  const [cx, cy] = WETLAND_SCENARIO.cameraTile ?? [Number.NaN, Number.NaN];
  /** Tiles of `symbol` within `r` tiles of the camera's centre, as their centres. */
  const near = (symbol: string, r: number): [number, number][] => {
    const out: [number, number][] = [];
    maps.ein_qasab.rows.forEach((row: string, y: number) => {
      for (let x = 0; x < row.length; x++) if (row[x] === symbol && Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= r) out.push([x + 0.5, y + 0.5]);
    });
    return out;
  };
  /** The margin by which the best-placed unit sees a tile centre (its sight minus its distance), in tiles. */
  const seenBy = ([x, y]: [number, number]): number => Math.max(...eyes.map((e) => e.sight - Math.hypot(x - e.x, y - e.y)));

  it('spawns the force it counts on: every table entry, each with a sight', () => {
    expect(eyes).toHaveLength(SANDBOX_KDF.length);
    for (const e of eyes) expect(e.sight, e.type).toBeGreaterThan(0);
    expect(eyes.some((e) => e.type === 'recon_drone')).toBe(true);
  });

  it('frames the marsh edge (`~`) and the road puddles (roads are the only puddles: `wet-masks.ts`)', () => {
    expect(near('~', 3).length).toBeGreaterThanOrEqual(6);
    expect(near('r', 3).length).toBeGreaterThanOrEqual(3);
  });

  it("puts every framed water tile at least a tile inside some unit's sight at boot, so the fog gate lets the glitter draw", () => {
    for (const t of [...near('~', 3), ...near('r', 3)]) expect(seenBy(t), `tile (${t[0]}, ${t[1]})`).toBeGreaterThanOrEqual(1);
    // Non-vacuous: the far marsh, by the northern causeway, is NOT in sight, so the check can fail.
    expect(seenBy([22.5, 12.5])).toBeLessThan(0);
  });

  it('captures at tick 200, zoom 1.6, no orders', () => {
    expect(WETLAND_SCENARIO.targetTick).toBe(200);
    expect(WETLAND_SCENARIO.zoom).toBe(1.6);
    expect(WETLAND_SCENARIO.orders).toBeUndefined();
  });

  it('boots ein_qasab, which rains (the only key the wet terms read), on the table layout, with nothing the app would warn about', () => {
    expect(maps.ein_qasab.terrain).toBe('wetland');
    expect(TERRAIN_WEATHER.wetland).toBe('rain');
    const url = new URL(threeUrl(5195, WETLAND_SCENARIO));
    expect(url.searchParams.get('sandbox')).toBe('ein_qasab');
    expect(url.searchParams.get('layout')).toBe('table');
    expect(unknownParams(url.searchParams)).toEqual([]);
  });

  it("is gated, under aftermath's ceilings, with five legacy checks pending their first CI readings", () => {
    expect(SCENARIOS).toContain(WETLAND_SCENARIO);
    const spec = BASELINES.wetland;
    expect(isGated(spec)).toBe(true);
    expect(spec.maxDiffPixels).toBe(40);
    expect(spec.maxMeanAbsChannelDelta).toBe(0.004);
    const checks = spec.layerChecks ?? [];
    expect(checks.map((c) => c.layer)).toEqual(['glint', 'wet', 'marsh', 'ripples', 'rain']);
    for (const c of checks) {
      expect(c.arms, c.layer).toEqual(['legacy']);
      expect(c.minDiffPixels, c.layer).toBe(Number.POSITIVE_INFINITY);
      expect(c.minMeanAbsChannelDelta, c.layer).toBe(Number.POSITIVE_INFINITY);
    }
  });
});
