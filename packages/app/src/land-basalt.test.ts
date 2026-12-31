/**
 * GH-3395: Rujm Sawda's basalt desert, chosen by the map's own `land` block. Every literal is typed here, not imported from the
 * code under test.
 */
import { describe, expect, it } from 'vitest';
import { Sim } from '@lions/sim';
import { applyTerrain, paletteColor, parseMap, structures as structureCatalogue, type MapJson } from '@lions/data';
import { maps } from '@lions/data/content';
import { composeTerrainFrom } from '@lions/render/three';
import { crownMask, liftCrowns } from '@lions/render/terrain';
import { rendererOptionsFor } from './renderer-options';
import { withLandGround } from './land-ground';

const JSON_ = maps.rujm_sawda as MapJson;
const bare = (): MapJson => {
  const copy = { ...(JSON_ as MapJson & { land?: unknown }) };
  delete copy.land;
  return copy;
};
const tonesFor = (json: MapJson) => {
  const parsed = parseMap(json);
  return withLandGround(rendererOptionsFor(parsed, { colorVision: 'default', quality: 'high' }, '/'), parsed, { preset: 'high' }).options.terrainTones;
};

/** How many corners of black marks lie in a box of tiles of the drawn scatter. */
function blackIn(json: MapJson, x0: number, x1: number, z0: number, z1: number): number {
  const scatter = composed(json).scatter;
  const byte = (v: number): string => Math.round(v * 255).toString(16).padStart(2, '0');
  let n = 0;
  for (let o = 0; o < scatter.positions.length; o += 3) {
    const x = scatter.positions[o] as number;
    const z = scatter.positions[o + 2] as number;
    if (x < x0 || x > x1 || z < z0 || z > z1) continue;
    const hex = `#${byte(scatter.colors[o] as number)}${byte(scatter.colors[o + 1] as number)}${byte(scatter.colors[o + 2] as number)}`;
    if (hex === '#524e47' || hex === '#6e6960') n++;
  }
  return n;
}

/** A map's drawn ground and scatter. */
function composed(json: MapJson) {
  const parsed = parseMap(json);
  const sim = new Sim({ seed: 1, width: parsed.width, height: parsed.height, capacity: 64 });
  applyTerrain(parsed, sim);
  const typeIdx = new Map<string, number>();
  for (const [id, spec] of Object.entries(structureCatalogue)) typeIdx.set(id, sim.addStructureType(spec as Parameters<typeof sim.addStructureType>[0]));
  for (const b of parsed.structures) sim.addStructure(typeIdx.get(b.type) as number, b.tiles);
  const crown = crownMask(parsed.decor, sim.blocked, parsed.elevation, parsed.width, parsed.height);
  return composeTerrainFrom(null, sim, parsed.decor, liftCrowns(parsed.elevation, crown), () => true, tonesFor(json), paletteColor, paletteColor('shadow.1'), crown, true).composed;
}

/** The colours the ground lays on the top of the middle mesa (tiles 46 to 49, rows 24 and 25), as hex. */
const mesaTop = (json: MapJson): string[] => groundColours(json, 46.5, 49.5, 24.5, 25.5);

/** The colours the ground lays in a box of tiles, as hex. */
function groundColours(json: MapJson, x0: number, x1: number, z0: number, z1: number): string[] {
  const ground = composed(json).ground;
  const seen = new Set<string>();
  const byte = (v: number): string => Math.round(v * 255).toString(16).padStart(2, '0');
  for (let o = 0; o < ground.positions.length; o += 3) {
    const x = ground.positions[o] as number;
    const z = ground.positions[o + 2] as number;
    if (x < x0 || x > x1 || z < z0 || z > z1) continue;
    seen.add(`#${byte(ground.colors[o] as number)}${byte(ground.colors[o + 1] as number)}${byte(ground.colors[o + 2] as number)}`);
  }
  return [...seen];
}

describe('GH-3395: a basalt desert, by the map\'s own block', () => {
  it('is on Rujm Sawda by its own block, with cut cliffs', () => {
    expect(parseMap(JSON_).land).toEqual({ cliffs: 'blocks', ground: 'basalt', soil: 0.85 });
    expect(tonesFor(JSON_).lowGround).toBe('basalt');
    expect('lowGround' in tonesFor(bare())).toBe(false);
  });

  it('keeps today\'s tone on the ground a unit stands on, and puts the black in the rock and the boulders', () => {
    // Falsify: `BASALT_GROUND.open` -> 'karst.4'; `BASALT_ROCK.shade` -> 'limestone.5'; `BASALT_GROUND.layer1` -> 'karst.1'; drop the block's `soil`.
    const tones = tonesFor(JSON_);
    expect(tones.open).toBe(paletteColor('limestone.3'));
    expect(tones.rock).toBe(paletteColor('karst.4'));
    expect(tones.rockLit).toBe(paletteColor('karst.3'));
    expect(tones.blocked).toBe(paletteColor('karst.3'));
    // The boulders a shade off the darkest, and a warm pale mudflat, mixed in a step over the ground's own 0.7.
    expect(tones.earth).toBe(paletteColor('sand.0'));
    expect(tones.earthStrength).toBe(0.85);
    expect(tones.decorColors?.['boulder:rock']).toBe(paletteColor('karst.3'));
    expect(tones.paletteRamps).toContain('karst');
  });

  it('draws the mesa\'s top a shade off black, where today it is limestone', () => {
    // Falsify: `BASALT_ROCK.top` -> 'karst.4' (the snap then lands off the ramp).
    expect(mesaTop(bare())).toEqual(['#8c7659']); // limestone.6
    expect(mesaTop(JSON_)).toEqual(['#6e6960']); // karst.3
  });

  it('ends the mesa\'s dark at the top of its slope: one tone on the open tile at its foot', () => {
    // Falsify: drop `input.lowGround === 'basalt'` from `crownEdgeMask`, and the rock's tone wanders down the slope.
    // The open tiles north and south of it, tiles 46 to 49 of rows 23 and 26.
    for (const [z0, z1] of [[23.1, 23.9], [26.1, 26.9]] as const) expect(groundColours(JSON_, 46.1, 49.9, z0, z1), `rows ${z0}`).toEqual(['#c8b494']); // limestone.3
  });

  it('lies far more black stones on a knoll than on the plain', () => {
    // Falsify: drop the basalt marks from the knoll's branch in `scatter.ts`. Marks are counted by their two tones, the
    // knoll's own blobs among them, on the four knoll tiles beside the mesa and on four open tiles of the plain.
    const knolls = [[44, 22], [45, 23], [50, 22], [51, 23]] as const;
    const plain = [[43, 21], [49, 21], [43, 28], [50, 21]] as const;
    for (const [x, y] of knolls) expect(JSON_.rows[y]?.[x], `${x},${y}`).toBe('n');
    for (const [x, y] of plain) expect(JSON_.rows[y]?.[x], `${x},${y}`).toBe('.');
    const count = (tiles: readonly (readonly [number, number])[]): number => tiles.reduce((n, [x, y]) => n + blackIn(JSON_, x, x + 1, y, y + 1), 0);
    expect(count(knolls)).toBeGreaterThan(count(plain) * 1.8);
  });

  it('keeps the mudflat smooth: no black stone and no crack line lies on it', () => {
    // Falsify: add `...crustCracks(input, x, y)` to the basalt marks in `scatter.ts`; or `BASALT_FLAT_CLEAR` -> 1.
    // Tiles 37 to 40, rows 24 to 26.
    expect(blackIn(JSON_, 37, 41, 24, 27)).toBe(0);
  });

  it('adds no tree, boulder, shrub or loose stone to open ground', () => {
    // Falsify: `openScatter: GRAVEL_SCATTER` with `boulderPlain` over 0.
    const scatter = tonesFor(JSON_).openScatter;
    expect(scatter).toBeDefined();
    for (const key of ['treePlain', 'treeFoothill', 'boulderPlain', 'boulderFoothill', 'bush', 'chipPlain', 'chipFoothill', 'chipCluster'] as const) expect(scatter?.[key], key).toBe(0);
  });

  it('changes no tile and no height', () => {
    const a = parseMap(JSON_);
    const b = parseMap(bare());
    expect(a.decor).toEqual(b.decor);
    expect(a.cover).toEqual(b.cover);
    expect(a.blocked).toEqual(b.blocked);
    expect(a.boulder).toEqual(b.boulder);
    expect(a.elevation).toEqual(b.elevation);
  });
});
