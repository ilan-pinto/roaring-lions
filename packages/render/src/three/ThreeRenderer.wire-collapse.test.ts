/**
 * GH-3002: a cut barbed wire tile drops no building debris. Wire is a per-tile structure, so its death runs the whole
 * building collapse; the design says it is "cut, not blown: no dust" (`docs/design/barriers.md`).
 *
 * Slice 2 adds the other barriers, which break rather than collapse, and pins that every other type keeps the
 * building's look.
 *
 * Every structure type here is `data/structures.json`'s own row, and the chunk counts are literals. A compound wall
 * stands in the same world as the wire, so a harness that throws nothing at all cannot pass.
 *
 * Harness: `ThreeRenderer.collapse-debris.test.ts`'s (an injected box template, no GLB, no GL).
 */
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim, type SimEvent } from '@lions/sim';
import structuresJson from '../../../../data/structures.json';
import collapseEmitter from '../../../../data/vfx/structure_collapse.json';
import type { RendererOptions, TerrainTones } from '../api';
import type { EmitterSpec } from '../vfx/emitters';
import { ThreeRenderer } from './ThreeRenderer';
import { MESH_SCALE } from './units/mesh-anim';
import type { BuildingMeshTemplate } from './units/mesh-building';
import type { DebrisPool } from './units/debris-pool';

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
    render(): void {}
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree', haze: '#E0B87A',
};

function makeOpts(extra: Partial<RendererOptions> = {}): RendererOptions {
  return {
    background: '#14150F',
    teamColors: ['#C8B494', '#6E7449', '#8E9491'],
    hullColors: ['#8F9464', '#6E7449', '#4E5433'],
    infantryColors: ['#8F9464', '#6E7449', '#4E5433'],
    groupColors: ['#C8B494', '#6E7449', '#8E9491', '#3A3C33', '#E6D8BE', '#4E5433', '#8E9491', '#F2E8D5', '#6E7449'],
    terrainTones: TONES,
    tracerColors: ['#F2E8D5', '#E6D8BE'],
    shellColors: ['#FFB43C', '#E8541E'],
    flashColor: '#F2E8D5',
    nearMissColor: '#6E7449',
    interceptColor: '#8E9491',
    ...extra,
  };
}

function template(): BuildingMeshTemplate {
  const root = new THREE.Group();
  root.scale.setScalar(MESH_SCALE);
  const base = new THREE.MeshStandardMaterial({ color: 0xc8b494 });
  root.add(new THREE.Mesh(new THREE.BoxGeometry(8.1, 3, 8.1).translate(0, 1.5, 0), base));
  return { root, materials: [base], geometries: [] };
}

interface Priv {
  debris: DebrisPool | null;
  collapseShrouds: { readonly liveCount: number };
  buildingMeshSwapHold: Map<number, number>;
  buildingMeshIdleTemplates: Map<string, BuildingMeshTemplate>;
  buildingMeshWreckTemplates: Map<string, BuildingMeshTemplate>;
  buildingMeshBounds: Map<string, THREE.Vector3>;
  updateBuildingMeshes(): void;
  spawnCollapseFx(id: string, ...rest: unknown[]): boolean;
  spawnFlatFx(...args: unknown[]): void;
  spawnCollapseFlash(...args: unknown[]): void;
  stampGroundDecal(...args: unknown[]): void;
  spawnBuildingHitFx(s: number, shooter: number, m: { cls: 'direct_he'; splash: number }, tick: number, dustMul?: number): number;
  structFacePuff(s: number, by: number, tick: number): void;
  flashLights: { spawn(...args: unknown[]): void };
  shakeState: { live: readonly unknown[] };
  hitStop: { remainingMs: number };
  lastHitFrom: Map<number, { x: number; y: number }>;
  buildingBurning: Map<number, unknown>;
  buildingMeshSettling: Map<number, unknown>;
  instancedSettling: Map<number, unknown>;
  stepCollapseShrouds(dtMs: number): void;
  structureInstances: {
    setIdleTemplate(id: string, t: BuildingMeshTemplate): void;
    setWreckTemplate(id: string, t: BuildingMeshTemplate): void;
    addWreck(s: number, typeId: string, root: THREE.Matrix4, yaw: number): void;
    hasIdle(s: number): boolean;
    hasWreck(s: number): boolean;
  };
  buildingMeshIdleEntities: Map<number, THREE.Object3D>;
  buildingMeshWreckEntities: Map<number, THREE.Object3D>;
  flipbook: { setAtlases(a: THREE.Texture, b: THREE.Texture): void; spawnRecipe(layers: readonly unknown[], ...rest: unknown[]): number };
}

const W = 40;
type StructureRow = Parameters<Sim['addStructureType']>[0];
const TYPES = structuresJson.types as unknown as Record<string, StructureRow>;

/** One structure of each named type, spaced apart: one tile for a per-tile type, 2x2 otherwise. */
function world(...ids: string[]) {
  return worldDrawn(false, ...ids);
}

/** `instanced`: the per-tile types draw as the game draws them, one instanced set each, not a clone apiece. */
function worldDrawn(instanced: boolean, ...ids: string[]) {
  const sim = new Sim({ seed: 1, width: W, height: W, capacity: 8 });
  const placed = ids.map((id, i) => {
    const row = TYPES[id];
    const side = row.per_tile ? 1 : 2;
    const tiles: number[] = [];
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) tiles.push((10 + y) * W + 10 + i * 8 + x);
    return sim.addStructure(sim.addStructureType(row), tiles);
  });
  const r = new ThreeRenderer(sim, makeOpts());
  r.snapshot();
  r.snapshot();
  const p = r as unknown as Priv;
  for (const id of ids) {
    p.buildingMeshIdleTemplates.set(id, template());
    p.buildingMeshWreckTemplates.set(id, template());
    p.buildingMeshBounds.set(id, new THREE.Vector3(1, 1, 1));
    if (instanced) {
      p.structureInstances.setIdleTemplate(id, p.buildingMeshIdleTemplates.get(id)!);
      p.structureInstances.setWreckTemplate(id, p.buildingMeshWreckTemplates.get(id)!);
    }
  }
  p.updateBuildingMeshes();
  p.flipbook.setAtlases(new THREE.Texture(), new THREE.Texture());
  return { sim, r, p, placed };
}

function destroy(sim: Sim, r: ThreeRenderer, s: number): void {
  sim.debugDestroyStructure(s);
  r.onEvents([{ kind: 'structureDestroyed', tick: sim.tickCount, structure: s, by: -1 } as SimEvent]);
}

const chunks = (pool: DebrisPool): number => pool.meshes[0].count + pool.meshes[1].count + pool.meshes[2].count;

/** The barriers of `data/structure-looks.json`, written out: any other type keeps the building's look. */
const BARRIERS = ['concertina_wire', 'earth_berm', 'fence', 'hesco', 'jersey_barrier', 'sandbag_post', 'sandbag_wall', 't_wall'];
/** Lumps and clods that fly when each breaking barrier falls (the lead's table). */
const FALL_PIECES: readonly (readonly [string, number])[] = [
  ['t_wall', 12], ['hesco', 36], ['sandbag_wall', 5], ['sandbag_post', 5], ['jersey_barrier', 7], ['earth_berm', 10],
];
/** Pieces a heavy (warhead-step) direct hit throws off each barrier that survives it. */
const HIT_PIECES: readonly (readonly [string, number])[] = [
  ['concertina_wire', 0], ['fence', 0], ['t_wall', 8], ['hesco', 14], ['sandbag_wall', 4], ['sandbag_post', 4],
  ['jersey_barrier', 5], ['earth_berm', 8],
];

/** One structure alone in its world, the shipped `structure_collapse.json` loaded: what its death did. Alone, because
 *  hit-stop keeps the larger of two requests, so a second death after a wall's would read as none either way. */
function deathOf(id: string) {
  const { sim, r, p, placed } = world(id);
  r.useEmitters([collapseEmitter as unknown as EmitterSpec], (k) => (k.startsWith('#') ? k : '#C8B494'));
  const rubble = vi.spyOn(p, 'stampGroundDecal');
  const flash = vi.spyOn(p, 'spawnCollapseFlash');
  const light = vi.spyOn(p.flashLights, 'spawn');
  p.lastHitFrom.set(placed[0], { x: 1, y: 1 });
  destroy(sim, r, placed[0]);
  const read = {
    rubble: rubble.mock.calls.length,
    flash: flash.mock.calls.length,
    light: light.mock.calls.length,
    shake: p.shakeState.live.length,
    hitStop: p.hitStop.remainingMs > 0,
    rememberedHit: p.lastHitFrom.has(placed[0]),
  };
  p.updateBuildingMeshes();
  const mesh = { standing: p.buildingMeshIdleEntities.has(placed[0]), cut: p.buildingMeshWreckEntities.has(placed[0]) };
  r.dispose();
  return { read, mesh };
}

/** Grinds one structure to an eighth of its hp (the burning bands are 1 and 2), then cuts it. */
function wornThenCut(id: string) {
  const { sim, r, p, placed } = world(id);
  sim.debugDamageStructure(placed[0], 1);
  const hpLeft = sim.structures.hp[placed[0]];
  r.onEvents([{ kind: 'structureHit', tick: sim.tickCount, structure: placed[0], by: -1, damage: 1, hpLeft } as SimEvent]);
  const worn = p.buildingBurning.has(placed[0]);
  destroy(sim, r, placed[0]);
  p.updateBuildingMeshes();
  const cut = p.buildingBurning.has(placed[0]);
  r.dispose();
  return { worn, cut };
}

/** The wreck's height the frame it appears, as a share of the template's, and whether it is still growing. */
function cutMesh(id: string, instanced: boolean) {
  const { sim, r, p, placed } = worldDrawn(instanced, id);
  const added = vi.spyOn(p.structureInstances, 'addWreck');
  destroy(sim, r, placed[0]);
  p.stepCollapseShrouds(10_000); // past the hold under a building's cloud
  p.updateBuildingMeshes();
  let scaleY: number;
  if (instanced) {
    expect(p.structureInstances.hasWreck(placed[0])).toBe(true);
    const scale = new THREE.Vector3();
    added.mock.calls[0][2].decompose(new THREE.Vector3(), new THREE.Quaternion(), scale);
    scaleY = scale.y;
  } else {
    scaleY = p.buildingMeshWreckEntities.get(placed[0])!.scale.y;
  }
  const growing = p.buildingMeshSettling.has(placed[0]) || p.instancedSettling.has(placed[0]);
  r.dispose();
  return { height: Number((scaleY / MESH_SCALE).toFixed(3)), growing };
}

describe('GH-3002: a cut wire tile drops no building debris', () => {
  /** A wall, then the wire, in one world: what each death added. */
  function wallThenWire(quiet = false) {
    const { sim, r, p, placed } = world('wall', 'concertina_wire');
    r.setQuiet(quiet);
    const dust = vi.spyOn(p.flipbook, 'spawnRecipe');
    const burst = vi.spyOn(p, 'spawnCollapseFx');
    const puffs = vi.spyOn(p, 'spawnFlatFx');
    const read = () => ({
      chunks: chunks(p.debris!),
      billows: dust.mock.calls.length,
      shrouds: p.collapseShrouds.liveCount,
      bursts: burst.mock.calls.length,
      puffs: puffs.mock.calls.length,
      holds: p.buildingMeshSwapHold.size,
    });
    const before = read();
    destroy(sim, r, placed[0]);
    const afterWall = read();
    destroy(sim, r, placed[1]);
    const afterWire = read();
    r.dispose();
    const added = (a: typeof before, b: typeof before) =>
      Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v - a[k as keyof typeof a]]));
    return { wall: added(before, afterWall), wire: added(afterWall, afterWire) };
  }

  it('control: the wall tile throws 6 chunks, dust, a shroud and its burst', () => {
    const { wall } = wallThenWire();
    expect(wall).toMatchObject({ chunks: 6, billows: 1, shrouds: 1, bursts: 1, holds: 1 });
  });

  it('the wire throws no chunk', () => {
    expect(wallThenWire().wire.chunks).toBe(0);
  });

  it('a catch-up places no wire chunk at rest either', () => {
    const { wall, wire } = wallThenWire(true);
    expect(wall.chunks).toBe(6);
    expect(wire.chunks).toBe(0);
  });

  it('the wire raises no dust: no billows, shroud, burst or fallback puffs, and no hold before the cut mesh', () => {
    expect(wallThenWire().wire).toMatchObject({ billows: 0, shrouds: 0, bursts: 0, puffs: 0, holds: 0 });
  });

  const others = Object.keys(TYPES).filter((id) => !BARRIERS.includes(id));

  it('the list of other types is the shipped one', () => {
    expect(BARRIERS.every((id) => TYPES[id] !== undefined)).toBe(true);
    expect(others.length).toBeGreaterThan(20);
  });

  it.each(others)('%s keeps its collapse', (id) => {
    const { sim, r, p, placed } = world(id);
    destroy(sim, r, placed[0]);
    expect(chunks(p.debris!)).toBe(TYPES[id].per_tile ? 6 : 18);
    expect(p.collapseShrouds.liveCount).toBe(1);
    r.dispose();
  });
});

describe('GH-3002: with the collapse effect loaded, a cut marks and shakes nothing', () => {

  it('control: the wall leaves a rubble mark, flashes, lights, shakes and freezes, and keeps standing under its cloud', () => {
    const { read, mesh } = deathOf('wall');
    expect(read).toEqual({ rubble: 1, flash: 1, light: 1, shake: 1, hitStop: true, rememberedHit: false });
    expect(mesh).toEqual({ standing: true, cut: false });
  });

  it('the wire does none of it, and its cut mesh stands at once', () => {
    const { read, mesh } = deathOf('concertina_wire');
    expect(read).toEqual({ rubble: 0, flash: 0, light: 0, shake: 0, hitStop: false, rememberedHit: false });
    expect(mesh).toEqual({ standing: false, cut: true });
  });
});

describe('GH-3002: worn steel wire does not burn', () => {

  it('control: a worn wall burns, and its wreck keeps the fire', () => {
    expect(wornThenCut('wall')).toEqual({ worn: true, cut: true });
  });

  it('a worn wire never catches', () => {
    expect(wornThenCut('concertina_wire')).toEqual({ worn: false, cut: false });
  });
});

describe('GH-3002: the cut mesh stands at its full size at once', () => {

  it.each([
    ['as a clone', false],
    ['instanced', true],
  ])('control, %s: the wall wreck starts squashed and grows', (_, instanced) => {
    const wall = cutMesh('wall', instanced);
    expect(wall.height).toBeLessThan(0.9);
    expect(wall.growing).toBe(true);
  });

  it.each([
    ['as a clone', false],
    ['instanced', true],
  ])('%s, the cut wire is full size and does not grow', (_, instanced) => {
    expect(cutMesh('concertina_wire', instanced)).toEqual({ height: 1, growing: false });
  });
});

describe('GH-3002: a broken barrier flies its own pieces and dust, and no blast', () => {
  it.each(FALL_PIECES)('%s breaks into %i pieces and one dust, with no shroud, burst or hold', (id, n) => {
    const { sim, r, p, placed } = world(id);
    const dust = vi.spyOn(p.flipbook, 'spawnRecipe');
    const burst = vi.spyOn(p, 'spawnCollapseFx');
    destroy(sim, r, placed[0]);
    expect({
      pieces: chunks(p.debris!), dust: dust.mock.calls.length, shrouds: p.collapseShrouds.liveCount,
      bursts: burst.mock.calls.length, holds: p.buildingMeshSwapHold.size,
    }).toEqual({ pieces: n, dust: 1, shrouds: 0, bursts: 0, holds: 0 });
    r.dispose();
  });

  it.each(FALL_PIECES)('%s leaves its mark but neither flashes, lights, shakes nor freezes, and its wreck stands', (id) => {
    const { read, mesh } = deathOf(id);
    expect(read).toEqual({ rubble: 1, flash: 0, light: 0, shake: 0, hitStop: false, rememberedHit: false });
    expect(mesh).toEqual({ standing: false, cut: true });
  });

  it('the broken wreck is full size at once', () => {
    expect(cutMesh('t_wall', true)).toEqual({ height: 1, growing: false });
  });

  it.each(HIT_PIECES)('a worn %s never catches fire', (id) => {
    expect(wornThenCut(id)).toEqual({ worn: false, cut: false });
  });
});

describe('GH-3002: a hit on a barrier that survives it', () => {
  /** One direct_he hit at `dustMul` of the warhead's size (the weapon's step, GH-3088), by whatever stands at the origin. */
  function hit(id: string, dustMul = 1) {
    const { r, p, placed } = world(id);
    const dust = vi.spyOn(p.flipbook, 'spawnRecipe');
    const thrown = vi.spyOn(p.debris!, 'spawn');
    const pieces = p.spawnBuildingHitFx(placed[0], 0, { cls: 'direct_he', splash: 1.3 * dustMul }, 5, dustMul);
    const out = { pieces, dust: dust.mock.calls.length, plans: thrown.mock.calls[0]?.[0] ?? [] };
    r.dispose();
    return out;
  }

  it.each(HIT_PIECES)('%s throws %i pieces from a heavy hit', (id, n) => {
    const got = hit(id);
    expect({ pieces: got.pieces, dust: got.dust }).toEqual({ pieces: n, dust: n === 0 ? 0 : 1 });
  });

  // 0.285 is the light step's size against the warhead's (30 mm, 0.03 kg against 1.3 kg): about a tenth of the pieces.
  it('a 30 mm hit throws about a tenth of them, at least one', () => {
    expect([hit('t_wall', 0.285).pieces, hit('hesco', 0.285).pieces, hit('wall', 0.285).pieces]).toEqual([1, 1, 2]);
  });

  it('control: a compound wall still throws the whole direct row (12 clods and 8 chunks)', () => {
    expect(hit('wall').pieces).toBe(20);
  });

  it('three quarters of a T-wall hit comes off the far face', () => {
    // The tile is at (10.5, 10.5) and the shooter at the origin, so the far face's pieces start beyond the middle.
    const beyond = hit('t_wall').plans.filter((pl) => pl.p0[0] + pl.p0[2] > 21);
    expect(beyond.length).toBe(6);
  });

  /** An unmatched hit (no tracked shot), then a rifle's face puff: the flat puffs and the flipbook puffs. */
  function puffs(id: string) {
    const { sim, r, p, placed } = world(id);
    const flat = vi.spyOn(p, 'spawnFlatFx');
    const soft = vi.spyOn(p.flipbook, 'spawnRecipe');
    r.onEvents([{ kind: 'structureHit', tick: sim.tickCount, structure: placed[0], by: -1, damage: 1, hpLeft: 30 } as SimEvent]);
    p.structFacePuff(placed[0], 0, 5);
    const layers = soft.mock.calls.flatMap((c) => c[0] as readonly { type: string }[]).map((l) => l.type);
    r.dispose();
    return { flat: flat.mock.calls.length, soft: layers };
  }

  it('control: a wall puffs both ways', () => {
    expect(puffs('wall')).toEqual({ flat: 1, soft: ['smoke'] });
  });

  it.each(['concertina_wire', 'fence'])('%s raises no puff of either kind', (id) => {
    expect(puffs(id)).toEqual({ flat: 0, soft: [] });
  });

  it('a rifle round on HESCO spurts soil', () => {
    expect(puffs('hesco').soft).toEqual(['dirt']);
  });
});

describe('GH-3002: no barrier throws a charred piece', () => {
  /** The colour of every piece a heavy hit throws off `id`, or (with `fall`) that its breaking throws. */
  function colours(id: string, fall = false): string[] {
    const { sim, r, p, placed } = world(id);
    const thrown = vi.spyOn(p.debris!, 'spawn');
    if (fall) destroy(sim, r, placed[0]);
    else p.spawnBuildingHitFx(placed[0], 0, { cls: 'direct_he', splash: 1.3 }, 5, 1);
    const out = (thrown.mock.calls[0]?.[1] ?? []) as readonly { getHexString(): string }[];
    r.dispose();
    return out.map((c) => c.getHexString());
  }

  // The control: a building's fourth piece is the charred one, the darkest thing it throws.
  const charred = (): string => colours('wall')[3];

  it('control: a wall hit throws charred pieces', () => {
    expect(colours('wall').filter((c) => c === charred()).length).toBe(5);
  });

  it.each(FALL_PIECES)('%s breaks, and is hit, without one', (id, n) => {
    const fallen = colours(id, true);
    expect(fallen.length).toBe(n);
    expect([...fallen, ...colours(id)].filter((c) => c === charred())).toEqual([]);
  });
});
