import { describe, expect, it } from 'vitest';
import { LATE_SCRIPT, lateProblem, type LateReport } from './memory-late';

const ok: LateReport = { vehicles: ['jeep'], infantry: ['rifles'], fell: ['wall'], ruins: ['wall'], aircraft: ['barrage', 'strike'], raised: [], unraised: [], unseen: [], missing: [], wrecksReady: true };

describe('GH-3173: a late reading that is not one is refused', () => {
  it('takes a whole report', () => expect(lateProblem(ok)).toBeNull());
  it('takes a mission on foot', () => expect(lateProblem({ ...ok, vehicles: [] })).toBeNull());
  it.each([
    [{ vehicles: [], infantry: [] }, /no unit type/],
    [{ fell: [] }, /no building fell/],
    [{ ruins: [] }, /no ruin/],
    [{ wrecksReady: false }, /failed to load/],
    [{ aircraft: ['barrage'] }, /only 1 of the two/],
    [{ unraised: ['hesco: no open tile'] }, /1 building.*never raised: hesco: no open tile/],
    [{ unseen: ['camp ruin: map'] }, /1 picture.*camp ruin: map/],
    [{ missing: ['jeep: normalMap'] }, /1 picture.*jeep: normalMap/],
  ])('%o', (over, why) => expect(lateProblem({ ...ok, ...over })).toMatch(why));
});

// GH-3446. A page small enough to read: a picture is on the card only once a frame was drawn with its owner standing
// within 4 tiles of the camera (a ruin's, with its building fallen there). The script under test is the real one.
interface FakeWorld {
  /** Building types the mission loaded a model for, each with one picture. */
  loaded: string[];
  /** Of those, the ones standing on the map at the start. */
  standing: string[];
  /** Building types the sim knows: the default is every loaded one. */
  known?: string[];
  /** A loaded type whose picture never reaches the card, however it is looked at. */
  dead?: string;
  /** Every tile of the map is blocked, so nothing can be raised. */
  full?: boolean;
  /** A wheeled barrier under the camera: the sim holds a building there and leaves the tile unblocked. */
  barrier?: boolean;
}

async function late(world: FakeWorld): Promise<LateReport> {
  const W = 16;
  const uploaded = new Set<object>();
  const template = () => ({ materials: [{ map: { isTexture: true } }] });
  const idle = new Map(world.loaded.map((id) => [id, template()]));
  const ruin = new Map(world.loaded.map((id) => [id, template()]));
  const types = (world.known ?? world.loaded).map((id) => ({ id }));
  const blocked = new Uint8Array(W * W).fill(world.full ? 1 : 0);
  const stTiles: number[][] = [];
  const structures = { typeIdx: [] as number[], alive: [] as number[] };
  const addStructure = (typeIdx: number, tiles: number[]) => {
    const s = stTiles.push(tiles) - 1;
    structures.typeIdx[s] = typeIdx;
    structures.alive[s] = 1;
    for (const t of tiles) blocked[t] = 1;
    return s;
  };
  world.standing.forEach((id, i) => addStructure(types.findIndex((t) => t.id === id), [2 * W + 2 + 3 * i]));
  if (world.barrier) {
    addStructure(types.findIndex((t) => t.id === world.standing[0]), [8 * W + 8]);
    blocked[8 * W + 8] = 0;
  }
  const camera = { x: 8, y: 8, zoom: 1 };
  const frame = () => {
    stTiles.forEach((tiles, s) => {
      const t = tiles[0]!;
      if (Math.abs((t % W) + 0.5 - camera.x) > 4 || Math.abs(Math.floor(t / W) + 0.5 - camera.y) > 4) return;
      const id = types[structures.typeIdx[s]!]!.id;
      if (id === world.dead) return;
      const shown = structures.alive[s] === 1 ? idle.get(id) : ruin.get(id);
      for (const m of shown?.materials ?? []) uploaded.add(m.map);
    });
  };
  const sim = {
    width: W, height: W, tickCount: 0, blocked, stTiles, structures, structureTypes: types, unitTypes: [{ id: 'rifles' }],
    get structureCount() { return stTiles.length; },
    structureAt: (x: number, y: number) => stTiles.findIndex((tiles, s) => structures.alive[s] === 1 && tiles.includes(y * W + x)),
    spawn: () => 0,
    addStructure,
    debugDestroyStructure: (s: number) => { structures.alive[s] = 0; },
  };
  const renderer = {
    camera, frame,
    renderer: { properties: { get: (t: object) => ({ __webglTexture: uploaded.has(t) }) } },
    vehicleMeshTemplates: new Map(),
    meshUnitTemplates: new Map([['rifles', [{ materials: [] }]]]),
    buildingMeshIdleTemplates: idle,
    buildingMeshWreckTemplates: ruin,
    buildingMeshLod1Templates: new Map(),
    buildingMeshConstructionTemplates: new Map(),
    supportAircraft: { call: () => undefined, isWarm: true, jetOwned: { materials: [{}] }, heliTemplate: { materials: [{}] } },
  };
  const window = { __lions: { renderer, sim, step: () => undefined, wrecksReady: () => Promise.resolve(true) } };
  const run = new Function('window', 'requestAnimationFrame', `return ${LATE_SCRIPT}`) as (w: object, raf: (d: () => void) => void) => Promise<LateReport>;
  return run(window, (d) => d());
}

describe('GH-3446: a building the mission loaded and nobody has built is raised, or the reading is refused', () => {
  it('raises a field work that stands nowhere, so its pictures are read', async () => {
    const r = await late({ loaded: ['wall', 'hesco'], standing: ['wall'] });
    expect(r.unseen).toEqual([]);
    expect(r.fell).toEqual(['wall', 'hesco']);
    expect(r.ruins).toEqual(['wall', 'hesco']);
    expect(r.raised).toEqual([expect.stringMatching(/^hesco at \d+,\d+$/)]);
    expect(lateProblem(r)).toBeNull();
  });
  it('does not raise one on a tile a building already holds, blocked or not', async () => {
    const r = await late({ loaded: ['wall', 'hesco'], standing: ['wall'], barrier: true });
    expect(r.raised).toEqual([expect.stringMatching(/^hesco at \d+,\d+$/)]);
    expect(r.raised).not.toContain('hesco at 8,8');
    expect(lateProblem(r)).toBeNull();
  });
  it('stops for a building whose picture really never arrives, naming it and its tile', async () => {
    const r = await late({ loaded: ['wall', 'hesco'], standing: ['wall'], dead: 'hesco' });
    expect(lateProblem(r)).toMatch(/hesco: map \(at \d+,\d+\)/);
    expect(r.unseen).toContainEqual(expect.stringMatching(/^hesco building: map \(at \d+,\d+\)$/));
  });
  it('stops for a loaded model the sim has no building type for', async () => {
    const r = await late({ loaded: ['wall', 'hesco'], standing: ['wall'], known: ['wall'] });
    expect(lateProblem(r)).toMatch(/never raised: hesco: the sim has no such building type/);
  });
  it('stops when there is no open tile to raise it on, even with no picture owed', async () => {
    const r = await late({ loaded: ['wall', 'hesco'], standing: ['wall'], full: true });
    expect(lateProblem(r)).toMatch(/never raised: hesco: no open tile/);
  });
});
