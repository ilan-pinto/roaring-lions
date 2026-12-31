/**
 * GH-3393: a wet valley's ground (`land.ground: "valley"`), as the app hands it to the renderer. It is drawn on today's wet ground
 * program: other tones, and the two layers laid into the ground's vertex colours at load, on every preset.
 * Colour oracles are literals typed from `data/palette.json`. Each spec names its one-line falsification.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { applyTerrain, paletteColor, parseMap, structures as structureCatalogue, type MapId, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom } from '@lions/render/three';
import { crownMask, liftCrowns } from '@lions/render/terrain';
import { rendererOptionsFor } from './renderer-options';
import { withLandGround } from './land-ground';

type Preset = 'high' | 'medium' | 'low';
const VALLEY = { cliffs: 'blocks', plants: 'clumps', ground: 'valley' };

function boot(json: MapJson, preset: Preset = 'high'): { before: ReturnType<typeof rendererOptionsFor>; choice: ReturnType<typeof withLandGround> } {
  const parsed = parseMap(json);
  const before = rendererOptionsFor(parsed, { colorVision: 'default', quality: preset }, '/');
  return { before, choice: withLandGround(before, parsed, { preset }) };
}
const mapOf = (id: string): MapJson => maps[id as MapId] as MapJson;
const without = <T extends object>(value: T, key: keyof T): T => {
  const rest = { ...value };
  delete rest[key];
  return rest;
};
const bare = (json: MapJson): MapJson => without(json as MapJson & { land?: unknown }, 'land');

describe('GH-3393: a wet valley, by the map\'s own block', () => {
  it('ein_qasab names it; the other two rain maps name nothing and boot as before', () => {
    // Falsify: add a block to jebel_matar.
    expect(parseMap(mapOf('ein_qasab')).land).toEqual(VALLEY);
    for (const id of ['ein_qasab_3', 'jebel_matar']) {
      const b = boot(mapOf(id));
      expect(b.choice.options, id).toBe(b.before);
      expect(b.choice.ground, id).toBe('none');
    }
  });

  it('is drawn on every preset on today\'s wet ground, its layers laid into the vertex colours', () => {
    // Falsify: hand the valley to the two-layer program (`return { options: land, ground: 'land' }`).
    for (const preset of ['high', 'medium', 'low'] as Preset[]) {
      const b = boot(mapOf('ein_qasab'), preset);
      const t = b.choice.options.terrainTones;
      expect(b.choice.ground, preset).toBe('tones');
      expect(b.choice.options.weather, preset).toBe('rain');
      expect(b.choice.options.terrain2, preset).toBeUndefined();
      expect(b.choice.options.groundTextureUrl, preset).toBe(b.before.groundTextureUrl);
      expect([t.valley, t.landFields, t.landBake], preset).toEqual([true, true, true]);
    }
  });

  it('keeps today\'s open ground, darkens the rock, and takes its silt and stones from the palette', () => {
    // Falsify: `mud` -> 'mud.1', or any one key of `VALLEY_GROUND`.
    const t = boot(mapOf('ein_qasab')).choice.options.terrainTones;
    expect(t.open).toBe('#7F9F57');
    expect([t.rock, t.rockLit, t.blocked]).toEqual(['#524E47', '#6E6960', '#524E47']);
    expect([t.earth, t.landDust]).toEqual(['#4A4F54', '#8A857A']);
    expect(t.paletteRamps).toContain('karst');
    expect([t.decorColors?.['rock:rock'], t.decorColors?.['slab:rock']]).toEqual(['#6E6960', '#524E47']);
    // No more willows than today: twice as many stood in front of the squads.
    expect(t.waterside).toEqual({ tree: 'willow', p: 0.12, reach: 1 });
  });

  it('is wet only in the rain: a clear sky draws none of it', () => {
    // Falsify: drop the weather test.
    const parsed = parseMap(mapOf('ein_qasab'));
    const dry = { ...rendererOptionsFor(parsed, { colorVision: 'default', quality: 'high' }, '/'), weather: 'clear' as const };
    const c = withLandGround(dry, parsed, { preset: 'high' });
    expect(c.options).toBe(dry);
    expect(c.ground).toBe('none');
  });

  it('is chosen by the block and by no map id', () => {
    // Falsify: test the map's id in `withLandGround`.
    expect(boot({ ...mapOf('ein_qasab_3'), land: VALLEY }).choice.options.terrainTones.valley).toBe(true);
    expect(boot({ ...mapOf('ein_qasab'), id: 'jebel_matar' }).choice.options.terrainTones.valley).toBe(true);
    expect('valley' in boot(bare(mapOf('ein_qasab'))).choice.options.terrainTones).toBe(false);
  });

  it('reaches the drawn ground: the silt is in the vertex colours', () => {
    // Falsify: `landBake: true` left out of the valley's tones.
    const colours = (json: MapJson): Float32Array => {
      const parsed = parseMap(json);
      const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
      applyTerrain(parsed, sim);
      const typeIdx = new Map<string, number>();
      for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
      for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
      const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
      const tones = boot(json).choice.options.terrainTones;
      const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tones, paletteColor, paletteColor('shadow.1'), crown, true);
      return Float32Array.from(built.composed.ground.colors);
    };
    const json = mapOf('ein_qasab');
    const muddy = colours(json);
    // The same block with the layers taken out again: only the bake differs.
    const parsed = parseMap(json);
    const tones = boot(json).choice.options.terrainTones;
    const unbaked = without(tones, 'landBake');
    const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
    applyTerrain(parsed, sim);
    const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
    const flat = Float32Array.from(
      composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, unbaked, paletteColor, paletteColor('shadow.1'), crown, true).composed.ground.colors
    );
    // A greyer ground: the silt takes some of the green out, over the whole build (which lays its vertices differently when baked,
    // so they are not compared one for one).
    const green = (c: Float32Array): number => {
      let sum = 0;
      for (let o = 0; o < c.length; o += 3) sum += (c[o + 1] as number) - (c[o] as number);
      return sum / (c.length / 3);
    };
    expect(green(muddy)).toBeLessThan(green(flat) * 0.97);
  });

  it('the renderer hands the flag to the terrain: without it the same tones lay other plants', () => {
    // Falsify: drop the `valley` line of `composeTerrainFrom`.
    const parsed = parseMap(mapOf('ein_qasab'));
    const tones = boot(mapOf('ein_qasab')).choice.options.terrainTones;
    const coastal = without(tones, 'valley');
    const placed = (t: typeof tones): string => {
      const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
      applyTerrain(parsed, sim);
      const typeIdx = new Map<string, number>();
      for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
      for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
      const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
      const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, t, paletteColor, paletteColor('shadow.1'), crown, true);
      return JSON.stringify(built.composed.decorPlacements.map((p) => [p.family, p.x.toFixed(2), p.z.toFixed(2)]));
    };
    expect(placed(tones)).not.toBe(placed(coastal));
  });
});
