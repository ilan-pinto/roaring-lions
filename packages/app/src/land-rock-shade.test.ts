/**
 * GH-3390: on a map that darkens its rock (`land.rock_step`) a bank's sides turned from the sun take a lighter tone
 * (`terrain/rock-shade.ts`). No other map is handed one, at any hour, on any preset; and on the maps that are, nothing but those
 * sides moves: not the rock's top, not a sunlit side, not the ground, not a vertex's place or normal.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { applyTerrain, paletteColor, parseMap, structures as structureCatalogue, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import type { TerrainTones } from '@lions/render';
import { composeTerrainFrom } from '@lions/render/three';
import { buildGroundTiled, crownMask, liftCrowns, type TerrainInput } from '@lions/render/terrain';
import { rendererOptionsFor } from './renderer-options';
import { withLandGround } from './land-ground';

const BG = paletteColor('shadow.1');
const PRESETS = ['high', 'medium', 'low'] as const;
const HOURS = ['day', 'dawn', 'dusk', 'night'] as const;
const STEPPED = ['deir_amun', 'deir_amun_2', 'deir_amun_3'] as const;

function tones(json: MapJson, preset: (typeof PRESETS)[number], timeOfDay?: string): TerrainTones {
  const parsed = parseMap(json);
  const before = rendererOptionsFor(parsed, { colorVision: 'default', quality: preset }, '/');
  return withLandGround(before, parsed, { preset, ...(timeOfDay === undefined ? {} : { timeOfDay }) }).options.terrainTones;
}

function ground(json: MapJson, t: TerrainTones): ReturnType<typeof buildGroundTiled>['mesh'] {
  const parsed = parseMap(json);
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, t, paletteColor, BG, crown, false);
  return buildGroundTiled(built.composed.input as TerrainInput, t, BG).mesh;
}

describe('GH-3390: the lighter tone of a bank\'s shaded sides', () => {
  it('is handed to the three maps that darken their rock and to no other, at any hour, on any preset', () => {
    // Falsify: `rockStep > 0` -> `rockStep >= 0` in `land-ground.ts`: every map with a land ground joins the list.
    const given = new Set<string>();
    let asked = 0;
    for (const [id, json] of Object.entries(maps)) {
      for (const preset of PRESETS) {
        for (const hour of HOURS) {
          asked++;
          if (Object.hasOwn(tones(json as MapJson, preset, hour), 'rockShade')) given.add(id);
        }
      }
    }
    expect(asked).toBeGreaterThan(600);
    expect([...given].sort()).toEqual([...STEPPED]);
  });

  it('is dust.0 by day and dust.3 at a low sun, with the hour\'s own sun', () => {
    // Literals: the sun's three directions, typed from the presets' angles (day; 35 degrees back at 22 high; 35 on at 18).
    const sun = { day: [-0.406, 0.819, 0.406], dawn: [-0.913, 0.375, 0.161], dusk: [-0.165, 0.309, 0.937] } as const;
    for (const hour of ['day', 'dawn', 'dusk'] as const) {
      const shade = tones(maps.deir_amun_3 as MapJson, 'high', hour).rockShade;
      expect(shade?.tone).toBe(hour === 'day' ? '#E0B87A' : '#AC8248');
      sun[hour].forEach((v, i) => expect(shade?.sun[i], `${hour} ${i}`).toBeCloseTo(v, 2));
    }
  });

  it.each([
    ['deir_amun', 20, 600],
    ['deir_amun_2', 600, 350],
    ['deir_amun_3', 230, 1200],
  ] as const)('%s: only the sides turned from the sun change, and every one of those does', (id, shaded, sunlit) => {
    // Falsify: hand `shadeRock` `cliffShared.tread` for the face, or skip the border wall: a dark side is left.
    const json = maps[id] as MapJson;
    const t = tones(json, 'high', 'day');
    const sun = (t.rockShade as NonNullable<TerrainTones['rockShade']>).sun;
    const plain = { ...t };
    delete plain.rockShade;
    const [a, b] = [ground(json, plain), ground(json, t)];
    expect(b.positions).toEqual(a.positions);
    expect(b.indices).toEqual(a.indices);
    expect(b.normals).toEqual(a.normals);
    expect(b.wallAlbedo).toEqual(a.wallAlbedo);
    const N = a.normals as Float32Array;
    const W = a.wallAlbedo as Float32Array;
    const FACE = [140, 118, 89]; // limestone.6, the rock top at step 2
    let lifted = 0;
    let lit = 0;
    for (let v = 0; v < W.length; v++) {
      const o = v * 3;
      const toSun = (N[o] as number) * sun[0] + (N[o + 1] as number) * sun[1] + (N[o + 2] as number) * sun[2];
      const own = FACE.every((c, i) => Math.round((a.colors[o + i] as number) * 255) === c);
      const moved = [0, 1, 2].some((i) => a.colors[o + i] !== b.colors[o + i]);
      if (moved && !(W[v] === 1 && own && toSun < 0.4)) throw new Error(`vertex ${v} moved: wall ${W[v]}, ${toSun.toFixed(2)} to the sun`);
      if (W[v] === 1 && own && toSun <= 0) {
        lifted++;
        if ([224, 184, 122].some((c, i) => Math.abs((b.colors[o + i] as number) * 255 - c) > 0.01)) throw new Error(`vertex ${v}: a side in shade kept its tone`);
      }
      if (W[v] === 1 && own && toSun > 0.45) lit++;
    }
    // 22 and 664, 642 and 373, 249 and 1294 the day this was written.
    expect(lifted).toBeGreaterThanOrEqual(shaded);
    expect(lit).toBeGreaterThanOrEqual(sunlit);
  });
});
