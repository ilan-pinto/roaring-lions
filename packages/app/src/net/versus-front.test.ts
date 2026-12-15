// GH-2031: a map may author the front each versus end deploys facing (`start_fronts`). milh_flats' seats sit on an exact diagonal, where the
// derived front ties toward x and sends both armies east and west into the centre ridge's cover (tank hit chance 0.27 -> 0.12).
import { describe, it, expect } from 'vitest';
import { parseMap } from '@lions/data';
import { maps } from '@lions/data/content';
import { startFaceOf, type StartFront } from '@lions/sim';
import { versusSpawns } from './versus-force';
import { versusAnchors } from './versus-seats';
import { frontOf } from '../start-force-layout';
import { buildWorld } from './versus-world.test-helper';

const facings = (mapId: string, side: 0 | 1): number[] => {
  const { sim, typeOf, map } = buildWorld(mapId as never);
  const force = versusSpawns(sim, typeOf, versusAnchors(map));
  return [...new Set(force.bySide[side].map((id) => sim.state.facing[id]))];
};
const faceOf = (front: StartFront): number => startFaceOf(front);

describe('start_fronts (GH-2031)', () => {
  it('milh_flats deploys its west seat facing north and its east seat facing south, a half-turn twin pair', () => {
    expect(facings('milh_flats', 0)).toEqual([faceOf('N')]);
    expect(facings('milh_flats', 1)).toEqual([faceOf('S')]);
  });

  it('a map with no field deploys exactly as the derived front says (wadi_tarfan ties to x: east and west)', () => {
    const map = parseMap(maps.wadi_tarfan);
    expect(map.startFronts).toBeUndefined();
    const a = versusAnchors(map);
    expect(a.fronts).toBeUndefined();
    expect(frontOf(a.friendly, a.hostile)).toBe('E');
    expect(facings('wadi_tarfan', 0)).toEqual([faceOf('E')]);
    expect(facings('wadi_tarfan', 1)).toEqual([faceOf('W')]);
  });

  it('refuses a pair that is not a half-turn twin', () => {
    const bad = { ...maps.milh_flats, start_fronts: { friendly: 'N', hostile: 'W' } };
    expect(() => parseMap(bad as never)).toThrow(/start_fronts/);
  });
});
