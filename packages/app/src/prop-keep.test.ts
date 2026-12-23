/**
 * GH-3104: a prop's place is chosen once, when the level loads. A collapse (or a work raised mid-mission) only stops
 * drawing what stood on the changed ground: nothing else moves, nothing new appears, and the placer does not run again.
 *
 * Real collapses on shipped maps through the real `Sim`, each rebuild spliced from the one before.
 */
import { describe, expect, it, vi } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, type MapId } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom, type ComposedTerrainBuild } from '@lions/render/three';
import { SPLICE_RADIUS_TILES } from '@lions/render/terrain';
import { rendererOptionsFor } from './renderer-options';

const calls = vi.hoisted(() => ({ placer: 0 }));
vi.mock('../../render/src/three/terrain/prop-place', async (original) => {
  const real = await original<typeof import('../../render/src/three/terrain/prop-place')>();
  return {
    ...real,
    propPlacements: (...args: Parameters<typeof real.propPlacements>) => {
      calls.placer++;
      return real.propPlacements(...args);
    },
  };
});

/** Maps with many buildings, walls beside props, and fences. */
const MAPS = ['beit_sahwan_4', 'khan_rafid', 'deir_amun_2', 'marj_perimeter'] as const satisfies readonly MapId[];

function rig(id: MapId) {
  const parsed = parseMap(maps[id]);
  const sim = new Sim({ seed: 20261223, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) {
    typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  }
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type)!, b.tiles);
  const tones = rendererOptionsFor(parsed, { colorVision: 'default', quality: 'high' }, '/').terrainTones;
  return {
    sim,
    typeIdx,
    build: (prev: ComposedTerrainBuild | null) =>
      composeTerrainFrom(prev?.state ?? null, sim, parsed.decor, parsed.elevation, () => true, tones, paletteColor, paletteColor('shadow.1')),
  };
}

type Placed = ComposedTerrainBuild['composed']['propPlacements'][number];
const place = (p: Placed): string => `${p.kind} ${p.x} ${p.z} ${p.yawTurns}`;

describe('props keep their places through a collapse (GH-3104)', () => {
  it.each(MAPS)('%s: every prop off the changed tiles stays to the byte, and none appears', (id) => {
    const r = rig(id);
    let build = r.build(null);
    const { width } = r.sim;
    const bad: string[] = [];
    let hidden = 0;
    let fell = 0;
    for (let s = 0; s < r.sim.structureCount; s++) {
      if (r.sim.structures.alive[s] !== 1) continue;
      const tiles: number[] = [];
      for (let t = 0; t < width * r.sim.height; t++) if (r.sim.structureAt(t % width, Math.floor(t / width)) === s) tiles.push(t);
      const before = build.composed.propPlacements;
      r.sim.debugDestroyStructure(s);
      build = r.build(build);
      fell++;
      const after = build.composed.propPlacements;
      const stillThere = new Map(after.map((p) => [place(p), p]));
      const changed = new Set(tiles);
      const onChanged = (p: Placed): boolean => changed.has(Math.floor(p.z) * width + Math.floor(p.x));
      const far = (p: Placed): boolean =>
        tiles.every((t) => Math.max(Math.abs((t % width) - Math.floor(p.x)), Math.abs(Math.floor(t / width) - Math.floor(p.z))) > SPLICE_RADIUS_TILES);
      for (const p of before) {
        const now = stillThere.get(place(p));
        if (!now) {
          hidden++;
          if (!onChanged(p)) bad.push(`structure ${s}: ${place(p)} left, off the changed tiles`);
        } else if (far(p) && now.y !== p.y) bad.push(`structure ${s}: ${place(p)} changed height far from the fall`);
      }
      const was = new Set(before.map(place));
      for (const p of after) if (!was.has(place(p))) bad.push(`structure ${s}: ${place(p)} appeared`);
      if (bad.length > 5) break;
    }
    expect(fell).toBeGreaterThan(20);
    expect(bad.slice(0, 6)).toEqual([]);
    // Over the four maps some fallen wall had a prop on its tile; see the next test for one by construction.
    // Each of these maps has a prop beside a wall whose fall leaves rubble where it stands.
    expect(hidden).toBeGreaterThan(0);
  });

  it('a work raised over a prop stops that prop being drawn, and no other', () => {
    const r = rig('khan_rafid');
    const first = r.build(null);
    const before = first.composed.propPlacements;
    const target = before.find((p) => p.kind === 'tyre_pile')!;
    r.sim.addStructure(r.typeIdx.get('hesco')!, [Math.floor(target.z) * r.sim.width + Math.floor(target.x)]);
    const after = r.build(first).composed.propPlacements;
    expect(after.map(place)).toEqual(before.map(place).filter((k) => k !== place(target)));
  });

  it('runs the placer once for the level, however many rebuilds follow', () => {
    const r = rig('beit_sahwan_4');
    calls.placer = 0;
    let build = r.build(null);
    expect(calls.placer).toBe(1);
    for (let s = 0; s < 12; s++) {
      r.sim.debugDestroyStructure(s);
      build = r.build(build);
    }
    expect(build.composed.propPlacements.length).toBeGreaterThan(0);
    expect(calls.placer).toBe(1);
  });
});
