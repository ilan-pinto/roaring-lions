/**
 * GH-3136: the minimap's ground photograph never shows an effect.
 *
 * The photograph is retaken a few ticks after a house falls, while the blast's flash, its dust and its smoke are still in the
 * scene. It is then kept until something else retakes it, so a picture of the explosion stayed on the minimap for the rest of
 * the fight. What the photograph must show is the GROUND: the terrain, the decor, the buildings, the craters, scorch and rubble.
 * Nothing that lives for seconds on a clock.
 *
 * Pinned here, through `captureGroundAlbedo()` and the renderer's own scene:
 *  - every effect object is hidden for each render of the photograph, and put back to what it WAS (a layer a debug harness
 *    hid stays hidden), also when the render throws;
 *  - every blast light is at intensity 0 for it (a light that is switched off would change the light count and relink every lit
 *    program, so the intensity is what moves), and put back;
 *  - the marks the fight left stay: both decal pools are drawn;
 *  - the supply route (shown only while the player looks at logistics) and a body fading out of the world are hidden too;
 *  - after a house falls the photograph waits for its ruin: one photograph, of the ruin at rest, never of the house;
 *  - every top-level object the photograph draws is one this spec can NAME. A new effect added to the scene and not to the
 *    photograph's hide list fails here until someone decides what it is.
 *
 * Harness: `ThreeRenderer.rain.test.ts`'s faked `WebGLRenderer` and real `Sim`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { GROUND_PHOTO_HOLD_TICKS, ThreeRenderer } from './ThreeRenderer';
import { DECOR_ROAD } from './terrain/shared';
import { MESH_SCALE } from './units/mesh-anim';

let onRender: (() => void) | null = null;

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    toneMapping = actual.ACESFilmicToneMapping;
    toneMappingExposure = 1;
    domElement: unknown = {};
    shadowMap = { enabled: false, autoUpdate: true, type: 0 };
    private target: unknown = null;
    setClearColor(): void {}
    setRenderTarget(t: unknown): void {
      this.target = t;
    }
    getRenderTarget(): unknown {
      return this.target;
    }
    clear(): void {}
    render(): void {
      onRender?.();
    }
    readRenderTargetPixels(_t: unknown, _x: number, _y: number, w: number, h: number, buffer: Uint8Array): void {
      buffer.fill(255, 0, w * h * 4);
    }
    setPixelRatio(): void {}
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

class ImageDataShim {
  readonly colorSpace: PredefinedColorSpace = 'srgb';
  constructor(
    readonly data: Uint8ClampedArray,
    readonly width: number,
    readonly height: number
  ) {}
}
if (typeof globalThis.ImageData === 'undefined') {
  (globalThis as { ImageData?: typeof ImageData }).ImageData = ImageDataShim as unknown as typeof ImageData;
}

const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree',
  haze: '#E0B87A',
};

function makeOpts(): RendererOptions {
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
    environmentLight: false,
  };
}

type Obj = THREE.Object3D;
interface Zoned {
  readonly zoneMeshes: readonly Obj[];
}
/** The renderer's own fields, by the names it gives them. */
interface Private {
  scene: THREE.Scene;
  particleInstancerBelow: { mesh: Obj };
  particleInstancerAbove: { mesh: Obj };
  particleInstancerBelowAdditive: { mesh: Obj };
  particleInstancerAboveAdditive: { mesh: Obj };
  tracerBatch: { mesh: Obj };
  shellBatch: { mesh: Obj };
  boltBatch: { mesh: Obj };
  beamBatch: { mesh: Obj };
  missileFx: { meshes: readonly Obj[] };
  flipbook: { meshes: readonly Obj[] };
  supportAircraft: { group: Obj };
  blastRings: { group: Obj };
  smokeMesh: { mesh: Obj };
  collapseShrouds: { mesh: Obj };
  debris: { group: Obj } | null;
  muzzleFlashes: Zoned;
  explosionBursts: Zoned;
  collapseFlashBursts: Zoned;
  smokePlumes: Zoned;
  flashLights: { lights: readonly THREE.PointLight[] };
  decalsPersistent: { mesh: Obj };
  decalsFading: { mesh: Obj };
  supplyRoute: { group: Obj };
  meshDeparting: Array<{ entity: { root: Obj } }>;
  buildingMeshIdleTemplates: Map<string, unknown>;
  buildingMeshWreckTemplates: Map<string, unknown>;
  buildingMeshBounds: Map<string, THREE.Vector3>;
  buildingMeshIdleEntities: Map<number, Obj>;
  buildingMeshWreckEntities: Map<number, Obj>;
  buildingMeshSettling: Map<number, unknown>;
  instancedSettling: Map<number, unknown>;
  structureInstances: {
    setIdleTemplate(typeId: string, template: unknown): void;
    setWreckTemplate(typeId: string, template: unknown): void;
    hasIdle(s: number): boolean;
    hasWreck(s: number): boolean;
  };
}
const priv = (r: ThreeRenderer): Private => r as unknown as Private;

/** Every effect the scene holds at boot, by name: literal here, so a list the renderer shortens is seen. */
function bootEffects(p: Private): Array<[string, Obj]> {
  return [
    ['particles, below', p.particleInstancerBelow.mesh],
    ['particles, above', p.particleInstancerAbove.mesh],
    ['particles, below, additive', p.particleInstancerBelowAdditive.mesh],
    ['particles, above, additive', p.particleInstancerAboveAdditive.mesh],
    ['tracers', p.tracerBatch.mesh],
    ['shells', p.shellBatch.mesh],
    ['bolts', p.boltBatch.mesh],
    ['the beam', p.beamBatch.mesh],
    ...p.missileFx.meshes.map((m, i): [string, Obj] => [`missiles ${i}`, m]),
    ...p.flipbook.meshes.map((m, i): [string, Obj] => [`flipbook ${i}`, m]),
    ['support aircraft', p.supportAircraft.group],
    ['blast rings', p.blastRings.group],
    ['the smoke screen', p.smokeMesh.mesh],
    ['the collapse shroud', p.collapseShrouds.mesh],
  ];
}

const MAP = 24;
function setUp(): { r: ThreeRenderer; p: Private } {
  const sim = new Sim({ seed: 1, width: MAP, height: MAP, capacity: 4 });
  const r = new ThreeRenderer(sim, makeOpts());
  const decor = new Uint8Array(MAP * MAP);
  for (let x = 0; x < MAP; x++) decor[12 * MAP + x] = DECOR_ROAD;
  r.setDecor(decor);
  r.frame(1, 0);
  return { r, p: priv(r) };
}

afterEach(() => {
  onRender = null;
  vi.restoreAllMocks();
});

describe('the minimap photograph draws no effect (GH-3136)', () => {
  it('the harness holds every effect this spec names, in the scene: 3 missile meshes, 2 flipbook meshes, 17 objects in all', () => {
    const { r, p } = setUp();
    const effects = bootEffects(p);
    expect(p.missileFx.meshes).toHaveLength(3);
    expect(p.flipbook.meshes).toHaveLength(2);
    expect(effects).toHaveLength(17);
    expect(new Set(effects.map(([, o]) => o)).size).toBe(17);
    for (const [name, o] of effects) expect(o.parent, `${name} is a top-level scene object`).toBe(p.scene);
    r.dispose();
  });

  it('each effect that is showing is hidden for every render of the photograph, and showing again after it', () => {
    const { r, p } = setUp();
    const effects = bootEffects(p);
    for (const [, o] of effects) o.visible = true;
    const seen: Array<Array<[string, boolean]>> = [];
    onRender = () => seen.push(effects.map(([name, o]) => [name, o.visible]));
    expect(r.captureGroundAlbedo(32)).not.toBeNull();
    expect(seen.length, 'the photograph rendered the scene').toBeGreaterThanOrEqual(1);
    for (const render of seen) expect(render.filter(([, v]) => v).map(([name]) => name), 'effects drawn into the photograph').toEqual([]);
    expect(effects.filter(([, o]) => !o.visible).map(([name]) => name), 'effects left hidden after it').toEqual([]);
    r.dispose();
  });

  it('an effect that was hidden before the photograph is hidden after it (put back to what it WAS, not to showing)', () => {
    const { r, p } = setUp();
    const effects = bootEffects(p);
    effects.forEach(([, o], i) => (o.visible = i % 2 === 0));
    expect(r.captureGroundAlbedo(32)).not.toBeNull();
    expect(effects.map(([, o]) => o.visible)).toEqual(effects.map((_, i) => i % 2 === 0));
    r.dispose();
  });

  it('the bursts and plumes whose meshes arrive after boot are hidden too: muzzle flashes, explosion bursts, the collapse flash, smoke plumes', () => {
    const { r, p } = setUp();
    const late = (['muzzleFlashes', 'explosionBursts', 'collapseFlashBursts', 'smokePlumes'] as const).map((field) => {
      const mesh = new THREE.Mesh();
      mesh.name = `late-${field}`;
      p.scene.add(mesh);
      vi.spyOn(p[field], 'zoneMeshes', 'get').mockReturnValue([mesh]);
      return mesh;
    });
    const seen: string[] = [];
    onRender = () => seen.push(...late.filter((m) => m.visible).map((m) => m.name));
    expect(r.captureGroundAlbedo(32)).not.toBeNull();
    expect(seen).toEqual([]);
    expect(late.every((m) => m.visible)).toBe(true);
    r.dispose();
  });

  it('every blast light is at intensity 0 for the photograph and back at its own after: no light is switched off', () => {
    const { r, p } = setUp();
    const lights = p.flashLights.lights;
    expect(lights.length).toBeGreaterThanOrEqual(2);
    lights.forEach((l, i) => (l.intensity = i === 0 ? 3.5 : i === 1 ? 0.25 : 0));
    const during: number[][] = [];
    const shown: boolean[][] = [];
    onRender = () => {
      during.push(lights.map((l) => l.intensity));
      shown.push(lights.map((l) => l.visible));
    };
    expect(r.captureGroundAlbedo(32)).not.toBeNull();
    expect(during.length).toBeGreaterThanOrEqual(1);
    for (const render of during) expect(Math.max(...render)).toBe(0);
    // The count of lights the programs were built for does not move.
    for (const render of shown) expect(render.every(Boolean)).toBe(true);
    expect(lights.map((l) => l.intensity)).toEqual(lights.map((_, i) => (i === 0 ? 3.5 : i === 1 ? 0.25 : 0)));
    r.dispose();
  });

  it('a render that throws still puts every effect and every light back', () => {
    const { r, p } = setUp();
    const effects = bootEffects(p);
    for (const [, o] of effects) o.visible = true;
    (p.flashLights.lights[0] as THREE.PointLight).intensity = 2;
    onRender = () => {
      throw new Error('context lost');
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(r.captureGroundAlbedo(32)).toBeNull();
    expect(warn).toHaveBeenCalled();
    expect(effects.filter(([, o]) => !o.visible).map(([name]) => name)).toEqual([]);
    expect((p.flashLights.lights[0] as THREE.PointLight).intensity).toBe(2);
    r.dispose();
  });
});

describe('the minimap photograph draws no passing display and no leaving body (GH-3136)', () => {
  it('the supply route, drawn only while the player looks at logistics, is hidden for the photograph and showing after', () => {
    const { r, p } = setUp();
    p.supplyRoute.group.visible = true;
    const seen: boolean[] = [];
    onRender = () => seen.push(p.supplyRoute.group.visible);
    expect(r.captureGroundAlbedo(32)).not.toBeNull();
    expect(seen.length).toBeGreaterThanOrEqual(1);
    expect(seen.some(Boolean), 'the route line was drawn into the photograph').toBe(false);
    expect(p.supplyRoute.group.visible).toBe(true);
    r.dispose();
  });

  it('a body fading out as it is evacuated is hidden for the photograph and showing after', () => {
    const { r, p } = setUp();
    const leaving = new THREE.Group();
    p.scene.add(leaving);
    p.meshDeparting.push({ entity: { root: leaving } });
    const seen: boolean[] = [];
    onRender = () => seen.push(leaving.visible);
    expect(r.captureGroundAlbedo(32)).not.toBeNull();
    expect(seen.length).toBeGreaterThanOrEqual(1);
    expect(seen.some(Boolean), 'a body that is leaving was drawn into the photograph').toBe(false);
    expect(leaving.visible).toBe(true);
    p.meshDeparting.length = 0;
    p.scene.remove(leaving);
    r.dispose();
  });
});

/**
 * The photograph is retaken after a house falls, and the house does not turn into its ruin at once: the standing model is kept
 * under the collapse cloud for 420 ms, then the ruin grows in over 350 ms. A photograph taken before that shows a house that is
 * no longer there, and nothing retook it. Each test plays the fall on the frame and sim clocks and records, at every render of
 * a photograph, which of the two models the scene holds.
 */
describe('the photograph after a house falls shows its ruin, not the house (GH-3136)', () => {
  const HOUSE = [10 * MAP + 10, 10 * MAP + 11];
  function model(name: string): { root: Obj; materials: THREE.Material[]; geometries: THREE.BufferGeometry[] } {
    const root = new THREE.Group();
    root.name = name;
    root.scale.setScalar(MESH_SCALE);
    const material = new THREE.MeshStandardMaterial();
    const geometry = new THREE.BoxGeometry(2, 2, 2);
    root.add(new THREE.Mesh(geometry, material));
    return { root, materials: [material], geometries: [geometry] };
  }
  interface Shot {
    /** Ticks since the fall. */
    tick: number;
    standing: boolean;
    ruin: boolean;
    settling: boolean;
  }
  /** One house, felled at tick 0 with the player watching; the minimap asks every 5 ticks, as `minimap.ts` does. */
  function fall(opts: { ruinModel: boolean; instanced?: boolean; framesPerTick: number; frameMs: number; ticks: number }): { shots: Shot[]; standingAtEnd: boolean; ruinAtEnd: boolean } {
    const sim = new Sim({ seed: 1, width: MAP, height: MAP, capacity: 4 });
    const type = sim.addStructureType({ id: 'house', hp_per_tile: 80, height_px: 20, color: 'dust.1' });
    const house = sim.addStructure(type, HOUSE);
    const r = new ThreeRenderer(sim, makeOpts());
    const p = priv(r);
    const standingModel = model('standing');
    const ruinModel = model('ruin');
    p.buildingMeshIdleTemplates.set('house', standingModel);
    if (opts.ruinModel) p.buildingMeshWreckTemplates.set('house', ruinModel);
    // A type drawn instanced (a wall, a house of the instanced list) keeps its models in `structureInstances`, not as clones.
    if (opts.instanced) {
      p.structureInstances.setIdleTemplate('house', standingModel);
      p.structureInstances.setWreckTemplate('house', ruinModel);
    }
    const standing = (): boolean => p.buildingMeshIdleEntities.has(house) || p.structureInstances.hasIdle(house);
    const ruin = (): boolean => p.buildingMeshWreckEntities.has(house) || p.structureInstances.hasWreck(house);
    const settling = (): boolean => p.buildingMeshSettling.has(house) || p.instancedSettling.has(house);
    p.buildingMeshBounds.set('house', new THREE.Vector3(2, 2, 1));
    r.setDecor(new Uint8Array(MAP * MAP));
    r.frame(1, 0);
    expect(r.captureGroundAlbedo(32), 'the first photograph').not.toBeNull();
    expect(standing(), 'the house stands before it falls').toBe(true);
    expect(p.structureInstances.hasIdle(house), 'drawn instanced, or as a clone, as asked').toBe(opts.instanced === true);
    sim.debugDestroyStructure(house);
    r.onEvents([{ kind: 'structureDestroyed', tick: sim.tickCount, structure: house, by: -1 }]);
    const shots: Shot[] = [];
    for (let tick = 0; tick < opts.ticks; tick++) {
      if (tick % 5 === 4) {
        // Only a render of the photograph is recorded: an ordinary frame renders the scene too.
        let drew = false;
        onRender = () => (drew = true);
        r.captureGroundAlbedo(32);
        onRender = null;
        if (drew) shots.push({ tick, standing: standing(), ruin: ruin(), settling: settling() });
      }
      for (let k = 0; k < opts.framesPerTick; k++) r.frame((k + 1) / opts.framesPerTick, opts.frameMs);
      sim.tick();
    }
    const out = { shots, standingAtEnd: standing(), ruinAtEnd: ruin() };
    r.dispose();
    return out;
  }

  it('at game speed ONE photograph follows the fall, and it shows the ruin at rest: not the house, and not a ruin still growing', () => {
    // 3 frames of 16.7 ms a tick: the model is swapped 420 ms after the fall (tick 8) and at rest 350 ms later (tick 15).
    const { shots, standingAtEnd, ruinAtEnd } = fall({ ruinModel: true, framesPerTick: 3, frameMs: 50 / 3, ticks: 60 });
    expect([standingAtEnd, ruinAtEnd], 'the scene ends with the ruin').toEqual([false, true]);
    expect(shots).toEqual([{ tick: 19, standing: false, ruin: true, settling: false }]);
  });

  it(`a wait longer than ${GROUND_PHOTO_HOLD_TICKS} ticks is photographed at the limit, house and all, and ONCE when the ruin is at rest`, () => {
    // One 5 ms frame a tick (a game run fast): the swap comes 84 ticks after the fall and the ruin rests 70 ticks later.
    const { shots } = fall({ ruinModel: true, framesPerTick: 1, frameMs: 5, ticks: 220 });
    expect(shots.length, 'photographs after the fall').toBeGreaterThanOrEqual(2);
    expect(shots[0]).toEqual({ tick: 24, standing: true, ruin: false, settling: false });
    expect(shots[shots.length - 1]).toMatchObject({ standing: false, ruin: true, settling: false });
    // Only the limit photographs the house that is gone or the ruin still growing: every `GROUND_PHOTO_HOLD_TICKS`, no more often.
    const early = shots.filter((s) => s.standing || s.settling).map((s) => s.tick);
    expect(early.length).toBe(shots.length - 1);
    for (let i = 1; i < early.length; i++) expect(early[i]! - early[i - 1]!).toBeGreaterThanOrEqual(GROUND_PHOTO_HOLD_TICKS);
  });

  it('a building drawn instanced is held the same way: ONE photograph, of its ruin at rest', () => {
    const { shots, standingAtEnd, ruinAtEnd } = fall({ ruinModel: true, instanced: true, framesPerTick: 3, frameMs: 50 / 3, ticks: 60 });
    expect([standingAtEnd, ruinAtEnd]).toEqual([false, true]);
    expect(shots).toEqual([{ tick: 19, standing: false, ruin: true, settling: false }]);
  });

  it('a type with no ruin model is photographed ONCE, when its standing model has gone', () => {
    const { shots, standingAtEnd, ruinAtEnd } = fall({ ruinModel: false, framesPerTick: 3, frameMs: 50 / 3, ticks: 60 });
    expect([standingAtEnd, ruinAtEnd]).toEqual([false, false]);
    expect(shots).toEqual([{ tick: 9, standing: false, ruin: false, settling: false }]);
  });
});

describe('the minimap photograph keeps what the fight left on the ground (GH-3136)', () => {
  it('both decal pools (craters, scorch, rubble, tracks) are drawn', () => {
    const { r, p } = setUp();
    const seen: boolean[] = [];
    onRender = () => seen.push(p.decalsPersistent.mesh.visible, p.decalsFading.mesh.visible);
    expect(r.captureGroundAlbedo(32)).not.toBeNull();
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.every(Boolean)).toBe(true);
    r.dispose();
  });
});

describe('everything the photograph draws has a name (GH-3136)', () => {
  /**
   * What a top-level object the photograph DRAWS may be, by the renderer's own field. An object that is none of these is either
   * an effect missing from the photograph's hide list, or new ground that belongs on this list: both are a decision, so both
   * are a failure until it is made.
   */
  interface Kept {
    terrainMesh: Obj | null;
    scatterMesh: Obj | null;
    residualMesh: Obj | null;
    skirtMesh: Obj;
    decorGroup: Obj | null;
    texturedDecorGroup: Obj | null;
    propMesh: Obj | null;
    trailMesh: { mesh: Obj };
    tunnelProps: { group: Obj };
    garrisonBanners: { mesh: Obj };
  }
  function named(r: ThreeRenderer): Map<Obj, string> {
    const p = priv(r);
    const k = r as unknown as Kept;
    const out = new Map<Obj, string>();
    const name = (o: Obj | null | undefined, what: string): void => {
      if (o) out.set(o, what);
    };
    // The land and what stands on it.
    name(k.terrainMesh, 'the ground');
    name(k.scatterMesh, 'the scatter');
    name(k.residualMesh, 'the residual ground');
    name(k.skirtMesh, 'the skirt');
    name(k.decorGroup, 'decor');
    name(k.texturedDecorGroup, 'textured decor');
    name(k.propMesh, 'props');
    // What a fight and the enemy's digging leave on it.
    name(p.decalsPersistent.mesh, 'persistent decals');
    name(p.decalsFading.mesh, 'fading decals');
    name(k.trailMesh.mesh, 'the tunnel trail');
    name(k.tunnelProps.group, 'tunnel props');
    // State the photograph has always held. It ends (a garrison leaves), and the photograph does not follow it: a known limit.
    name(k.garrisonBanners.mesh, 'garrison banners');
    return out;
  }
  const drawn = (p: Private): Obj[] => p.scene.children.filter((o) => o.visible);
  /** A light, or the bare `Object3D` a directional light aims at. */
  const lightOrTarget = (o: Obj, p: Private): boolean =>
    (o as { isLight?: boolean }).isLight === true || p.scene.children.some((l) => (l as { target?: Obj }).target === o);
  const unnamed = (objects: Obj[], r: ThreeRenderer): string[] => {
    const names = named(r);
    const p = priv(r);
    return objects.filter((o) => !lightOrTarget(o, p) && !names.has(o)).map((o) => `${o.type} "${o.name}" (child ${p.scene.children.indexOf(o)})`);
  };

  it('with every effect showing, the photograph draws only lights and named ground', () => {
    const { r, p } = setUp();
    for (const [, o] of bootEffects(p)) o.visible = true;
    let snapshot: Obj[] | null = null;
    onRender = () => (snapshot ??= drawn(p));
    expect(r.captureGroundAlbedo(32)).not.toBeNull();
    expect(snapshot).not.toBeNull();
    const objects = snapshot as unknown as Obj[];
    expect(unnamed(objects, r)).toEqual([]);
    // It is a photograph of something: the ground and both decal pools are among what it drew.
    const names = named(r);
    const what = objects.map((o) => names.get(o));
    expect(what).toContain('the ground');
    expect(what).toContain('persistent decals');
    expect(what).toContain('fading decals');
    r.dispose();
  });

  it('the same question of an ordinary frame is NOT clean: the check can see an effect', () => {
    const { r, p } = setUp();
    for (const [, o] of bootEffects(p)) o.visible = true;
    expect(unnamed(drawn(p), r).length).toBeGreaterThanOrEqual(17);
    r.dispose();
  });

  it('an object added to the scene that nobody named is refused', () => {
    const { r, p } = setUp();
    const stray = new THREE.Mesh();
    stray.name = 'a-new-effect';
    p.scene.add(stray);
    let snapshot: Obj[] | null = null;
    onRender = () => (snapshot ??= drawn(p));
    expect(r.captureGroundAlbedo(32)).not.toBeNull();
    expect(unnamed(snapshot as unknown as Obj[], r)).toEqual([`Mesh "a-new-effect" (child ${p.scene.children.indexOf(stray)})`]);
    r.dispose();
  });
});
