/**
 * GH-3389, the olive basin: a worked grove stands on tilled earth. On a map with the calm land ground whose own `grove`
 * key is the olive, the land field lays earth under each grove tile and a little past its edge, and the ground draws a
 * grove tile as open ground, the slot that earth is drawn on. Nothing new is read by the ground program: the earth is the
 * calm ground's own (`CALM_GROUND_EARTH`), in the field's R channel.
 *
 * Oracles are literals. Each spec names its one-line falsification.
 */
import { describe, expect, it } from 'vitest';
import { parseMap, type MapId, type MapJson } from '@lions/data';
import { maps as shipped } from '@lions/data/content';
import { buildLandField, tileSurface, type TerrainInput } from '@lions/render/terrain';
import { rendererOptionsFor } from './renderer-options';
import { withLandGround } from './land-ground';
import { withTerrain2 } from './terrain2-flag';

type Preset = 'high' | 'medium' | 'low';
const CALM = { cliffs: 'blocks', plants: 'clumps', ground: 'calm', trees: 'olive' } as const;

function tonesOf(json: MapJson, preset: Preset): { landOrchard?: true } {
  const parsed = parseMap(json);
  const params = new URLSearchParams();
  const before = withTerrain2(rendererOptionsFor(parsed, { colorVision: 'default', quality: preset }, '/'), params, false, { theme: parsed.terrain, preset }).options;
  return withLandGround(before, parsed, { preset }, params).options.terrainTones;
}

describe('GH-3389: which maps get the orchard floor', () => {
  it('Umm Zeitoun on High and Medium, by its own grove key; not on Low, where the land program is not drawn', () => {
    // Falsify: drop `...(orchard ? { landOrchard: true as const } : {})` in `withLandGround`.
    expect(tonesOf(shipped.umm_zeitoun as MapJson, 'high').landOrchard).toBe(true);
    expect(tonesOf(shipped.umm_zeitoun as MapJson, 'medium').landOrchard).toBe(true);
    expect(tonesOf(shipped.umm_zeitoun as MapJson, 'low').landOrchard).toBeUndefined();
  });

  it('no map without the olive grove key: Tel Marum has the calm ground and no key, Qarn Hadid with the block has none either', () => {
    // Falsify: `const orchard = !coast && map.grove === ORCHARD_GROVE` -> `const orchard = !coast`.
    expect((shipped.tel_marum as MapJson).grove).toBeUndefined();
    expect(tonesOf(shipped.tel_marum as MapJson, 'high').landOrchard).toBeUndefined();
    expect(tonesOf({ ...(shipped.qarn_hadid as MapJson), land: CALM }, 'high').landOrchard).toBeUndefined();
  });

  it('nor a coastal-plain map handed the olive key, nor an olive map with no land ground', () => {
    // Falsify: `const orchard = !coast && ...` -> `const orchard = ...` without `!coast`.
    expect(tonesOf({ ...(shipped.beit_sahwan_outskirts as MapJson), grove: 'olive' }, 'high').landOrchard).toBeUndefined();
    const bare = { ...(shipped.umm_zeitoun as MapJson) };
    delete bare.land;
    expect(tonesOf(bare, 'high').landOrchard).toBeUndefined();
    for (const id of ['umm_zeitoun_2', 'umm_zeitoun_3', 'umm_zeitoun_4', 'long_crest'] as MapId[]) {
      expect((shipped[id] as MapJson).grove, id).toBe('olive');
      expect(tonesOf({ ...(shipped[id] as MapJson), land: CALM }, 'high').landOrchard, id).toBe(true);
    }
  });
});

const W = 48;
const SIZE = 256;
/** A 3 x 3 grove at tiles (20..22, 20..22), `2` being DECOR_GROVE as a literal, and one building tile at (23, 21). */
function grove(over: Partial<TerrainInput> = {}): TerrainInput {
  const decor = new Uint8Array(W * W);
  const blocked = new Uint8Array(W * W);
  for (let y = 20; y <= 22; y++) for (let x = 20; x <= 22; x++) decor[y * W + x] = 2;
  blocked[21 * W + 23] = 1;
  return { width: W, height: W, decor, elevation: null, blocked, cover: new Uint8Array(W * W), landform: true, ...over };
}
const earth = (f: { data: Uint8Array }, px: number, pz: number): number =>
  f.data[(Math.floor((pz / W) * SIZE) * SIZE + Math.floor((px / W) * SIZE)) * 4] as number;

describe('GH-3389: the land field under a grove', () => {
  const with_ = buildLandField(grove({ landOrchard: true }));
  const without = buildLandField(grove());

  it('lays earth on every grove tile: never under 0.95 x 0.75 of full (182 of 255), and no more than 0.95 (243)', () => {
    // Falsify: `LAND_ORCHARD_BREAK_FLOOR` -> 0.3, or `LAND_ORCHARD_SHARE` -> 0.5.
    for (let y = 20; y <= 22; y++) {
      for (let x = 20; x <= 22; x++) {
        for (const [fx, fz] of [[0.5, 0.5], [0.1, 0.1], [0.9, 0.9], [0.1, 0.9]] as const) {
          const v = earth(with_, x + fx, y + fz);
          expect(v, `${x},${y}`).toBeGreaterThanOrEqual(181);
          expect(v, `${x},${y}`).toBeLessThanOrEqual(243);
        }
      }
    }
  });

  it('the earth fades out past the grove: some half a tile out, none a tile out, none on the building beside it', () => {
    // Falsify: `LAND_ORCHARD_REACH` -> 2 (earth a tile out); or drop `input.blocked[...] === 0` (earth on the pad).
    expect(earth(with_, 19.6, 21.5)).toBeGreaterThan(20);
    expect(earth(with_, 19.6, 21.5)).toBeLessThan(earth(with_, 20.5, 21.5));
    // 0.97 of a tile out (the texel's centre is at 19.03): past the reach of 0.9, and inside the tile the field searches.
    expect(earth(with_, 19.06, 21.5)).toBe(0);
    expect(earth(with_, 18.9, 21.5)).toBe(0);
    expect(earth(with_, 21.5, 24.1)).toBe(0);
    expect(earth(with_, 23.5, 21.5)).toBe(0);
    expect(earth(with_, 24.2, 21.5)).toBe(0);
  });

  it('a map without the switch has none of it, and the rest of the field is the same bytes', () => {
    // Falsify: `const orchard = input.landOrchard === true` -> `const orchard = true` in `buildLandField`.
    expect(earth(without, 21.5, 21.5)).toBe(0);
    let differ = 0;
    for (let i = 0; i < with_.data.length; i += 4) {
      if (with_.data[i + 1] !== without.data[i + 1] || with_.data[i + 2] !== without.data[i + 2]) throw new Error('G or B moved');
      if (with_.data[i] !== without.data[i]) differ++;
    }
    // The grove's 9 tiles and its fringe: 9 tiles are 256 texels at 5.33 a tile; the fringe is under a tile wide.
    expect(differ).toBeGreaterThan(256);
    expect(differ).toBeLessThan(256 * 25 / 9);
  });

  it('the ground draws a grove tile as open ground with the switch, and as a grove without it', () => {
    // Falsify: in `tileSurface`, return the grove kind whatever `landOrchard` says.
    expect(tileSurface(grove({ landOrchard: true }), 21, 21)).toEqual({ kind: 'open', strength: 1 });
    expect(tileSurface(grove(), 21, 21)).toEqual({ kind: 'grove', strength: 1 });
    expect(tileSurface(grove({ landOrchard: true }), 23, 21).kind).toBe('pad');
  });
});
