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
import { crownMask, DECOR_MARSH, liftCrowns } from '@lions/render/terrain';
import type { TerrainTones } from '@lions/render';
import { rendererOptionsFor } from './renderer-options';
import { withLandGround } from './land-ground';

type Preset = 'high' | 'medium' | 'low';
const VALLEY = { cliffs: 'blocks', ground: 'valley' };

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

  it('reaches the drawn ground: the silt is in the vertex colours at the water', () => {
    // Falsify: `landBake: true` left out of the valley's tones.
    const parsed = parseMap(mapOf('ein_qasab'));
    const water: { x: number; y: number }[] = [];
    for (let t = 0; t < parsed.decor.length; t++) if (parsed.decor[t] === DECOR_MARSH) water.push({ x: t % parsed.width, y: Math.floor(t / parsed.width) });
    expect(water.length).toBeGreaterThan(20);
    /** Tiles from a point to the nearest `~` tile: 0 on one. */
    const fromWater = (px: number, pz: number): number =>
      Math.min(...water.map((w) => Math.hypot(Math.max(w.x - px, 0, px - (w.x + 1)), Math.max(w.y - pz, 0, pz - (w.y + 1)))));
    /** How much greener than red the ground is, on average, over the ground just off the water. */
    const greenAtTheWater = (tones: TerrainTones): number => {
      const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
      applyTerrain(parsed, sim);
      const typeIdx = new Map<string, number>();
      for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
      for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
      const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
      const ground = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tones, paletteColor, paletteColor('shadow.1'), crown, true).composed.ground;
      let sum = 0;
      let n = 0;
      // By triangle, so a corner on the water's line counts with the land it belongs to: the water's own tiles are brown already.
      for (let k = 0; k < ground.indices.length; k += 3) {
        const corners = [0, 1, 2].map((c) => (ground.indices[k + c] as number) * 3);
        const mid = (axis: number): number => corners.reduce((a, o) => a + (ground.positions[o + axis] as number), 0) / 3;
        const d = fromWater(mid(0), mid(2));
        if (d <= 0 || d > 0.25) continue;
        for (const o of corners) {
          sum += (ground.colors[o + 1] as number) - (ground.colors[o] as number);
          n++;
        }
      }
      expect(n).toBeGreaterThan(50);
      return sum / n;
    };
    const tones = boot(mapOf('ein_qasab')).choice.options.terrainTones;
    // A greyer rim: the silt takes green out of the ground beside the water.
    const unbaked = greenAtTheWater(without(tones, 'landBake'));
    expect(unbaked).toBeGreaterThan(0);
    expect(greenAtTheWater(tones)).toBeLessThan(unbaked * 0.92);
  });

  it('the renderer hands the flag to the terrain: without it the same tones bake another ground', () => {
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
      return JSON.stringify(Array.from(built.composed.ground.colors));
    };
    expect(placed(tones)).not.toBe(placed(coastal));
  });
});
