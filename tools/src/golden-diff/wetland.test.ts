// GH-2251 (the sun-glint design's D9): the `wetland` scenario frames road puddles and marsh water in the sandbox force's SIGHT, the
// only place the water glitter draws (its fog gate). The pure, Node-only half (no browser, no capture), in the shape of
// `ragdoll.test.ts`: the framing held to the real spawn and the renderer's own fog (`computeFog`, the array the shroud texture is
// built from, with line of sight over ridges and buildings), the URL to what the app parses, and the BASELINES entry to what it
// declares.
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
import { computeFog, type FogInput } from '../../../packages/render/src/three/fog';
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
  // One tick, then the renderer's own fog step over it (`ThreeRenderer.recomputeFog`'s input, field by field): 2 is "in sight now",
  // the level the shroud texture writes as 255 and the glitter's gate lets through whole.
  sim.tick();
  const st = sim.state;
  const sightByType = new Float64Array(sim.unitTypes.length);
  for (let t = 0; t < sim.unitTypes.length; t++) sightByType[t] = (sim.unitTypes[t]?.sight ?? 0) / 65536;
  const fogInput: FogInput = {
    width: sim.width,
    height: sim.height,
    entityCount: sim.entityCount,
    alive: st.alive,
    side: st.side,
    typeIdx: st.typeIdx,
    posX: st.posX,
    posY: st.posY,
    sightByType,
    blocked: sim.blocked,
    isLowProfile: (x, y) => {
      const s = sim.structureAt(x, y);
      return s >= 0 && (sim.structureTypes[sim.structures.typeIdx[s] ?? -1]?.lowProfile ?? false);
    },
    viewerSide: 0,
  };
  const fog = computeFog(new Uint8Array(sim.width * sim.height), fogInput);
  const fogAt = (x: number, y: number): number => fog[y * sim.width + x] ?? 0;
  /** In sight, and so are its four neighbours: the shroud texture is blurred, so a tile on the fog's edge is not fully lit. */
  const inSight = ([cxT, cyT]: [number, number]): boolean => {
    const x = Math.floor(cxT);
    const y = Math.floor(cyT);
    return [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].every(([dx, dy]) => fogAt(x + (dx ?? 0), y + (dy ?? 0)) === 2);
  };

  it('spawns the force it counts on: every table entry, each with a sight', () => {
    expect(eyes).toHaveLength(SANDBOX_KDF.length);
    for (const e of eyes) expect(e.sight, e.type).toBeGreaterThan(0);
    expect(eyes.some((e) => e.type === 'recon_drone')).toBe(true);
  });

  it('frames the marsh edge (`~`) and the road puddles (roads are the only puddles: `wet-masks.ts`)', () => {
    expect(near('~', 3).length).toBeGreaterThanOrEqual(6);
    expect(near('r', 3).length).toBeGreaterThanOrEqual(3);
  });

  it("puts every framed water tile in the renderer's own fog-of-war sight after one tick, with its neighbours, so the gate lets the glitter draw", () => {
    for (const t of [...near('~', 3), ...near('r', 3)]) expect(inSight(t), `tile (${t[0]}, ${t[1]})`).toBe(true);
    // Non-vacuous: the far marsh, by the northern causeway, is NOT in sight, so the check can fail.
    expect(fogAt(22, 12)).toBe(0);
    expect(inSight([22.5, 12.5])).toBe(false);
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

  it('is REPORT-ONLY until its floors exist, with five legacy checks pending their first CI readings', () => {
    // Report-only (the `combat` and `dusk` way): CI captures it and prints the five readings, and nothing votes, so a red shard
    // never hides the gated scenarios beside it. A follow-up writes three readings into `MEASURED` and gates it.
    expect(SCENARIOS).toContain(WETLAND_SCENARIO);
    const spec = BASELINES.wetland;
    expect(isGated(spec)).toBe(false);
    const checks = spec.layerChecks ?? [];
    expect(checks.map((c) => c.layer)).toEqual(['glint', 'wet', 'marsh', 'ripples', 'rain']);
    for (const c of checks) {
      expect(c.arms, c.layer).toEqual(['legacy']);
      expect(c.minDiffPixels, c.layer).toBe(Number.POSITIVE_INFINITY);
      expect(c.minMeanAbsChannelDelta, c.layer).toBe(Number.POSITIVE_INFINITY);
    }
  });

  it('asks the glint check with the units held hidden, so it reads the water glitter and not slice 1\'s lobe on the force\'s metal', () => {
    const glint = (BASELINES.wetland.layerChecks ?? []).find((c) => c.layer === 'glint');
    expect(glint?.holdHidden).toEqual(['units']);
    for (const c of BASELINES.wetland.layerChecks ?? []) if (c.layer !== 'glint') expect(c.holdHidden, c.layer).toBeUndefined();
  });
});
