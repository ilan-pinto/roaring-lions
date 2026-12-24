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
 *  - every top-level object the photograph draws is one this spec can NAME. A new effect added to the scene and not to the
 *    photograph's hide list fails here until someone decides what it is.
 *
 * Harness: `ThreeRenderer.rain.test.ts`'s faked `WebGLRenderer` and real `Sim`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { DECOR_ROAD } from './terrain/shared';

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
    supplyRoute: { group: Obj };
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
    // Standing state the photograph has always held (not effects; left as they were).
    name(k.supplyRoute.group, 'the supply route');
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
