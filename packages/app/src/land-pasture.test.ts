/**
 * GH-3392: `land.ground: "pasture"`, as the app hands it to the renderer and as Wadi Halam II composes. Colour oracles are literals
 * typed from `data/palette.json`. Each spec names its one-line falsification.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { applyTerrain, paletteColor, parseMap, structures as structureCatalogue, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom } from '@lions/render/three';
import { buildGround, buildLandField, buildScatter, crownMask, landFieldSize, liftCrowns, pastureShares, tileSurface, type DecorPlacement, type TerrainInput } from '@lions/render/terrain';
import { rendererOptionsFor } from './renderer-options';
import { withLandGround } from './land-ground';

const JSON2 = maps.wadi_halam_2 as MapJson;
/** The same map as it is on dev: no block. */
const BARE = Object.fromEntries(Object.entries(JSON2).filter(([k]) => k !== 'land')) as unknown as MapJson;

function choice(json: MapJson, quality: 'high' | 'medium' | 'low' = 'high'): ReturnType<typeof withLandGround> {
  const parsed = parseMap(json);
  return withLandGround(rendererOptionsFor(parsed, { colorVision: 'default', quality }, '/'), parsed, { preset: quality });
}
function compose(json: MapJson, quality: 'high' | 'medium' | 'low' = 'high'): { input: TerrainInput; decor: readonly DecorPlacement[] } {
  const parsed = parseMap(json);
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [sid, spec] of Object.entries(structureCatalogue)) typeIdx.set(sid, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  const built = composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, choice(json, quality).options.terrainTones, paletteColor, paletteColor('shadow.1'), crown, false);
  return { input: built.composed.input as TerrainInput, decor: built.composed.decorPlacements };
}

describe('GH-3392: the pasture\'s tones', () => {
  it('reads the block and no map id, and the grass keeps its tone, its image and the haze', () => {
    // Falsify: hand the pasture the calm ground's image (`groundTextureUrl`), or key it on the map's id.
    const now = choice(JSON2);
    const today = choice(BARE);
    expect(now.ground).toBe('land');
    expect(today.ground).toBe('none');
    expect(choice({ ...JSON2, id: 'other' }).options.terrainTones.pasture).toBe(true);
    expect('pasture' in today.options.terrainTones).toBe(false);
    expect(now.options.terrainTones.open).toBe('#A6BC66');
    expect(now.options.terrainTones.haze).toEqual(today.options.terrainTones.haze);
    expect(now.options.groundTextureUrl).toBe(today.options.groundTextureUrl);
  });

  it('Medium draws the same ground as High, stone and all; Low alone does not', () => {
    // Falsify: take 'medium' out of `TERRAIN2_CANDIDATE_PRESETS`.
    expect(choice(JSON2, 'medium').ground).toBe('land');
    expect(choice(JSON2, 'medium').options.terrainTones).toEqual(choice(JSON2).options.terrainTones);
    expect(choice(JSON2, 'medium').options.terrain2).toBe(true);
    expect(choice(JSON2, 'low').ground).toBe('tones');
  });

  it('on the WebGPU path, which draws no stone, the grass stays whole as on Low, and the other land grounds are as they were', () => {
    // Falsify: drop `asked === 'pasture' && at.node === true` from `land-ground.ts`, or its `asked === 'pasture'` alone.
    const on = (json: MapJson, node: boolean): ReturnType<typeof withLandGround> => {
      const parsed = parseMap(json);
      return withLandGround(rendererOptionsFor(parsed, { colorVision: 'default', quality: 'high' }, '/'), parsed, { preset: 'high', node });
    };
    const node = on(JSON2, true);
    expect(node.ground).toBe('tones');
    expect(node.warning).toBeUndefined();
    expect('pasture' in node.options.terrainTones).toBe(false);
    expect(node.options.terrainTones).toEqual(choice(JSON2, 'low').options.terrainTones);
    const [calm, calmNode] = [on(maps.tel_marum as MapJson, false), on(maps.tel_marum as MapJson, true)];
    expect(calmNode.ground).toBe('land');
    expect(calmNode.options.terrainTones).toEqual(calm.options.terrainTones);
  });

  it('stone is limestone.2 at 0.8 with limestone.5 at 0.4 in its cracks, a hollow grass.3 at 0.5', () => {
    // Falsify: any one number of `PASTURE_GROUND`.
    const t = choice(JSON2).options.terrainTones;
    expect([t.landRock, t.landRockStrength, t.landJoint, t.landJointStrength, t.landDust, t.landDustStrength]).toEqual(['#D9C7A7', 0.8, '#A28C6E', 0.4, '#8AB04E', 0.5]);
    // A boulder stops a vehicle: it keeps well darker than the stone in the ground.
    expect([t.decorColors?.['boulder:rock'], t.decorColors?.['rock:rock'], t.decorColors?.['slab:rock']]).toEqual(['limestone.6', 'limestone.6', 'limestone.7'].map((k) => paletteColor(k)));
  });
});

describe('GH-3392: Wadi Halam II as it composes', () => {
  const now = compose(JSON2);
  const today = compose(BARE);
  const stone = pastureShares(now.input);

  it('no grass stands on the stone, no tree moves, and no plant or rock is added', () => {
    // Falsify: drop `|| onStone(mx, mz)` from `emitOpenGround`.
    const key = (p: DecorPlacement): string => `${p.family}:${p.variant}:${p.x.toFixed(3)},${p.z.toFixed(3)}`;
    const was = new Set(today.decor.map(key));
    expect(now.decor.filter((p) => !was.has(key(p))).map(key)).toEqual([]);
    const gone = today.decor.filter((p) => !now.decor.some((q) => key(q) === key(p)));
    expect(gone.length).toBeGreaterThan(20);
    for (const p of gone) expect(['grass', 'sand', 'fern'], p.family).toContain(p.family);
    expect(now.decor.filter((p) => p.family === 'grass' && stone.rockAt(p.x, p.z) > 0.6)).toEqual([]);
  });

  it('on the other green maps too: no tree moves, nothing is added, and stone shows on open ground', () => {
    // Falsify: take the `land` block off any one of the five (its grass keeps today's count).
    for (const id of ['wadi_halam_basin', 'wadi_halam_3', 'wadi_halam_4', 'wadi_halam_5', 'tile_green'] as const) {
      const json = maps[id] as MapJson;
      const drawn = compose(json);
      const bare = compose(Object.fromEntries(Object.entries(json).filter(([k]) => k !== 'land')) as unknown as MapJson);
      const key = (p: DecorPlacement): string => `${p.family}:${p.variant}:${p.x.toFixed(3)},${p.z.toFixed(3)}`;
      const was = new Set(bare.decor.map(key));
      const is = new Set(drawn.decor.map(key));
      expect(drawn.decor.filter((p) => !was.has(key(p))).map(key), id).toEqual([]);
      const gone = bare.decor.filter((p) => !is.has(key(p)));
      expect(gone.length, id).toBeGreaterThan(20);
      for (const p of gone) expect(['grass', 'sand', 'fern'], `${id} ${p.family}`).toContain(p.family);
    }
  });

  it('Low draws no stone, so it keeps today\'s ground, its plants and its blades whole, and takes the boulders\' tones alone', () => {
    // Falsify: hand today's program `tones` in `land-ground.ts`, as the other grounds do.
    const low = compose(JSON2, 'low');
    const lowToday = compose(BARE, 'low');
    expect(low.decor).toEqual(lowToday.decor);
    const t = choice(JSON2, 'low').options.terrainTones;
    const was = choice(BARE, 'low').options.terrainTones;
    const blades = (input: TerrainInput, tones: typeof t): number => buildScatter(input, tones, paletteColor('shadow.1')).positions.length;
    expect(blades(low.input, t)).toBe(blades(lowToday.input, was));
    const { decorColors, ...ground } = t;
    const { decorColors: wasColors, ...groundWas } = was;
    expect(ground).toEqual(groundWas);
    expect(decorColors).toEqual({ ...wasColors, 'boulder:rock': '#8C7659', 'rock:rock': '#8C7659', 'slab:rock': '#75624A' });
  });

  it('every built tone is today\'s, the map\'s cut edge too: the stone and the hollows are the program\'s alone', () => {
    // Falsify: drop `&& tones.pasture !== true` from `edgeOwn` in `ground.ts` (the map's side turns green).
    const colors = (made: { input: TerrainInput }, json: MapJson): Float32Array => buildGround(made.input, choice(json).options.terrainTones, paletteColor('shadow.1')).colors as Float32Array;
    expect(Array.from(colors(now, JSON2))).toEqual(Array.from(colors(today, BARE)));
  });

  it('the grass blades keep off the stone too', () => {
    // Falsify: drop the blade's own `rockAt` test in `scatter.ts` (the tussocks alone leave under 1%).
    const tones = choice(JSON2).options.terrainTones;
    const marks = (input: TerrainInput): number => buildScatter(input, tones, paletteColor('shadow.1')).positions.length;
    const plain = Object.fromEntries(Object.entries(now.input).filter(([k]) => k !== 'pasture')) as unknown as TerrainInput;
    const share = 1 - marks(now.input) / marks(plain);
    expect(share).toBeGreaterThan(0.03);
    expect(share).toBeLessThan(0.2);
  });

  it('no tussock stands on a stony tile, and without the stone some would', () => {
    // Falsify: drop the tussock's own `rockAt` test in `scatter.ts` (the blades' share above moves by under 1%).
    const tones = choice(JSON2).options.terrainTones;
    const plain = Object.fromEntries(Object.entries(now.input).filter(([k]) => k !== 'pasture')) as unknown as TerrainInput;
    /** The tiles with a tussock: a mark over 3 px wide on open ground, where a blade is 1 px wide. Four corners a mark. */
    const tussocks = (input: TerrainInput): number[] => {
      const p = buildScatter(input, tones, paletteColor('shadow.1')).positions;
      const tiles: number[] = [];
      for (let m = 0; m < p.length; m += 12) {
        const at = [0, 3, 6, 9].map((k) => [p[m + k] as number, p[m + k + 2] as number] as const);
        const across = at.map(([x, z]) => (x - z) * 32);
        if (Math.max(...across) - Math.min(...across) < 3) continue;
        const [x, z] = [Math.floor(at.reduce((s, [v]) => s + v, 0) / 4), Math.floor(at.reduce((s, [, v]) => s + v, 0) / 4)];
        // The marks on the map's own cut side lie just past its last tile.
        if (x < 48 && z < 48 && tileSurface(input, x, z).kind === 'open') tiles.push(z * 48 + x);
      }
      return tiles;
    };
    const stony = (t: number): boolean => stone.rockAt((t % 48) + 0.5, Math.floor(t / 48) + 0.5) > 0.35;
    expect(tussocks(plain).filter(stony).length).toBeGreaterThan(5);
    expect(tussocks(now.input).filter(stony)).toEqual([]);
    expect(tussocks(now.input)).toEqual(tussocks(plain).filter((t) => !stony(t)));
  });

  it('the field carries stone in its fourth byte and hollows in its second, and no hollow reaches a cover tile\'s middle', () => {
    // Falsify: write `data[o + 3] = 0`, or drop the open share from the hollow.
    const f = buildLandField(now.input);
    const size = landFieldSize(now.input);
    expect(f.data.length).toBe(size * size * 4);
    const at = (x: number, z: number, c: number): number => f.data[(Math.floor((z / 48) * size) * size + Math.floor((x / 48) * size)) * 4 + c] as number;
    let rock = 0;
    let hollow = 0;
    for (let i = 3; i < f.data.length; i += 4) {
      rock += f.data[i] as number;
      hollow += f.data[i - 2] as number;
    }
    const n = (f.data.length / 4) * 255;
    expect(rock / n).toBeGreaterThan(0.08);
    expect(rock / n).toBeLessThan(0.16);
    expect(hollow / n).toBeGreaterThan(0.01);
    for (let t = 0; t < 48 * 48; t++) if (now.input.cover[t] !== 0) expect(at((t % 48) + 0.5, Math.floor(t / 48) + 0.5, 1), `tile ${t}`).toBeLessThan(26);
  });
});
