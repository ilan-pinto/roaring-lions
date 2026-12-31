/**
 * GH-3325: on the Low preset the ground program does not read the land field, so the coast's field soil and house dust are
 * laid into the ground's vertex colours at load (`TerrainTones.landBake`, `ground.ts`). The expected colours are literals
 * worked from the palette by hand (sand.0 #D1BE9E under terracotta.2 #7A3B24 at 0.55, mixed in linear light), so the test
 * imports no colour from the code it checks.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { parseMap, applyTerrain, structures as structureCatalogue, paletteColor, type MapId, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom, type ComposedTerrainBuild } from '@lions/render/three';
import { buildGroundTiled, buildLandField, landSample } from '@lions/render/terrain';
import { rendererOptionsFor } from './renderer-options';
import { withLandGround } from './land-ground';

const BACKGROUND = paletteColor('shadow.1');

function tonesFor(id: MapId, preset: 'low' | 'medium' | 'high') {
  const parsed = parseMap(maps[id] as MapJson);
  const options = rendererOptionsFor(parsed, { colorVision: 'default', quality: preset }, '/');
  return { parsed, tones: withLandGround(options, parsed, { preset }).options.terrainTones };
}

function world(id: MapId, preset: 'low' | 'high', bake = true) {
  const { parsed, tones: asked } = tonesFor(id, preset);
  const tones = { ...asked };
  if (!bake) delete tones.landBake;
  const sim = new Sim({ seed: 20261230, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) {
    typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  }
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const build = (prev: ComposedTerrainBuild | null) =>
    composeTerrainFrom(prev?.state ?? null, sim, parsed.decor, parsed.elevation, () => true, tones, paletteColor, BACKGROUND, null, false);
  return { sim, tones, build };
}

/** Every open-ground top vertex of a flat map's build, with the field's earth and dust under it. */
function tops(build: ComposedTerrainBuild): { r: number; g: number; c: [number, number, number]; plain: boolean; cover: number }[] {
  const { input, ground } = build.composed;
  const field = buildLandField(input);
  const out: { r: number; g: number; c: [number, number, number]; plain: boolean; cover: number }[] = [];
  const plainAt = (x: number, z: number): boolean => {
    const t = z * input.width + x;
    return x >= 0 && z >= 0 && x < input.width && z < input.height && input.blocked[t] === 0 && input.cover[t] === 0 && input.decor?.[t] === 0;
  };
  for (let v = 0; v < ground.positions.length / 3; v++) {
    const x = ground.positions[v * 3] as number;
    const z = ground.positions[v * 3 + 2] as number;
    // A vertex inside its tile, or shared along an open edge: read the tile it was emitted for off its own quad's middle.
    const tx = Math.floor(x);
    const tz = Math.floor(z);
    if (tx >= input.width || tz >= input.height || x === tx || z === tz) continue;
    const t = tz * input.width + tx;
    if (input.blocked[t] !== 0) continue;
    const [r, g] = landSample(field, input.width, input.height, x, z);
    const c = [0, 1, 2].map((k) => ground.colors[v * 3 + k] as number) as [number, number, number];
    const around = [-1, 0, 1].every((dz) => [-1, 0, 1].every((dx) => plainAt(tx + dx, tz + dz)));
    out.push({ r, g, c, plain: around, cover: input.cover[t] as number });
  }
  return out;
}

const SAND = [0.8196, 0.7451, 0.6196];
const SOILED = [0.6606, 0.5428, 0.4412];

describe('the coast ground on the Low preset (GH-3325)', () => {
  it('is asked for on Low alone: High and Medium draw the field in their program, and the highland has none', () => {
    expect(tonesFor('beit_sahwan_outskirts', 'low').tones.landBake).toBe(true);
    expect(tonesFor('beit_sahwan_outskirts', 'medium').tones.landBake).toBeUndefined();
    expect(tonesFor('beit_sahwan_outskirts', 'high').tones.landBake).toBeUndefined();
    expect(tonesFor('tel_marum', 'low').tones.landBake).toBeUndefined();
  });

  it('lays red-brown soil where the field is full, and leaves the plain its sand', () => {
    const baked = tops(world('beit_sahwan_outskirts', 'low').build(null));
    const soil = baked.filter((v) => v.plain && v.r > 0.999 && v.g === 0);
    const plain = baked.filter((v) => v.plain && v.r === 0 && v.g === 0);
    expect(soil.length).toBeGreaterThan(100);
    expect(plain.length).toBeGreaterThan(100);
    for (const v of soil) v.c.forEach((c, k) => expect(c).toBeCloseTo(SOILED[k] as number, 3));
    for (const v of plain) v.c.forEach((c, k) => expect(c).toBeCloseTo(SAND[k] as number, 3));
  });

  it('soils none of the middle of a grove or a cover tile, as High soils none, and shades off toward the open ground', () => {
    // beit_sahwan_3 (2, 5) is a grove with the field full under it: the High program gives it no open-ground weight.
    const green = (bake: boolean): { centre: number; edges: number[] } => {
      const w = world('beit_sahwan_3', 'low', bake);
      const { input } = w.build(null).composed;
      const t = 5 * input.width + 2;
      expect(input.decor?.[t]).toBe(2);
      expect(landSample(buildLandField(input), input.width, input.height, 2.5, 5.5)[0]).toBeGreaterThan(0.95);
      const { mesh, vertexStart } = buildGroundTiled(input, w.tones, BACKGROUND);
      let centre = -1;
      const edges: number[] = [];
      for (let v = vertexStart[t] as number; v < (vertexStart[t + 1] as number); v++) {
        const x = mesh.positions[v * 3] as number;
        const z = mesh.positions[v * 3 + 2] as number;
        const g = mesh.colors[v * 3 + 1] as number;
        if (x === 2.5 && z === 5.5) centre = g;
        else if (x === 2 || x === 3 || z === 5 || z === 6) edges.push(g);
      }
      return { centre, edges };
    };
    const baked = green(true);
    // The control build keeps the tile one quad of one tone, and has no centre vertex.
    const [tone] = green(false).edges;
    expect(tone).toBeDefined();
    expect(baked.centre).toBeCloseTo(tone as number, 3);
    expect(Math.min(...baked.edges)).toBeLessThan((tone as number) - 0.03);
  });

  it('greys the sand against a building, between the sand and the concrete', () => {
    const dusty = tops(world('beit_sahwan_outskirts', 'low').build(null)).filter((v) => v.cover === 0 && v.r === 0 && v.g > 0.5);
    expect(dusty.length).toBeGreaterThan(20);
    // karst.1 #ABA698 is darker than the sand in red and green.
    for (const v of dusty) {
      expect(v.c[0]).toBeLessThan((SAND[0] as number) - 0.05);
      expect(v.c[0]).toBeGreaterThan(0.6706 - 0.001);
      expect(v.c[1]).toBeLessThan((SAND[1] as number) - 0.03);
      expect(v.c[1]).toBeGreaterThan(0.651 - 0.001);
    }
  });

  it('is the only thing that moves: without it every open vertex is plain sand', () => {
    const plain = tops(world('beit_sahwan_outskirts', 'low', false).build(null)).filter((v) => v.plain);
    for (const v of plain) v.c.forEach((c, k) => expect(c).toBeCloseTo(SAND[k] as number, 3));
  });

  it('keeps the mission’s field through a fallen building, and the splice matches a full build of it', () => {
    const w = world('beit_sahwan_outskirts', 'low');
    const first = w.build(null);
    w.sim.debugDestroyStructure(0);
    w.sim.debugDestroyStructure(1);
    const after = w.build(first);
    expect(after.rebuiltTiles).toBeGreaterThan(0);
    expect(after.rebuiltTiles).toBeLessThan((48 * 48) / 4);
    expect(after.composed.input.landBake).toBe(first.composed.input.landBake);
    const full = buildGroundTiled(after.composed.input, w.tones, BACKGROUND);
    expect(after.composed.ground.colors).toEqual(full.mesh.colors);
    expect(after.composed.ground.positions).toEqual(full.mesh.positions);
  });

  it('takes a map’s own weaker soil: Beit Sahwan II, which is played at dusk', () => {
    expect(tonesFor('beit_sahwan_2', 'high').tones.earthStrength).toBe(0.3);
    expect(tonesFor('beit_sahwan_2', 'low').tones.earthStrength).toBe(0.3);
    expect(tonesFor('beit_sahwan_4', 'high').tones.earthStrength).toBe(0.55);
  });

  it('refuses a soil that is not a share', () => {
    const json = maps.beit_sahwan_2 as MapJson;
    for (const soil of [0, 1.5, 'weak']) {
      expect(() => parseMap({ ...json, land: { ...json.land, soil } } as unknown as MapJson)).toThrow(/land soil must be a number/);
    }
  });
});
