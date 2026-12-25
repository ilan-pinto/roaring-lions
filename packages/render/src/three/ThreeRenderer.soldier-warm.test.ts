/**
 * GH-3181: the first frame of a mission draws a figure of every soldier type it has loaded, so that no later frame is the first to
 * draw one.
 *
 * What costs the freeze is a first DRAW: three uploads a picture and compiles a program when a mesh is first handed to it, and an
 * enemy in the fog, or a wave that has not arrived, has not been drawn. So the fake `WebGLRenderer` below records what each render
 * really submits (visible, and either in view or not culled), one key per mesh: its geometry, its material and its picture. The claim
 * is that the frame a hidden soldier is first seen in, and the frame a wave's soldier arrives in, submit no key the first frame did
 * not. Real uploads are named on Metal by `tools/src/perf/frame-gap-trace.ts` (`+names`).
 *
 * Falsified by hand, each red: the list is in the commit that added this file.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Sim, fx, type UnitTypeJson } from '@lions/sim';
import type { RendererOptions, TerrainTones } from '../api';
import { ThreeRenderer } from './ThreeRenderer';
import { buildMeshUnitTemplate, type MeshUnitEntity, type MeshUnitTemplate } from './units/mesh-unit';
import { parseFixture } from './units/mesh-fixture';

interface Draw {
  key: string;
  /** Stands off the map, where the warm's figures do. */
  far: boolean;
  inView: boolean;
  culls: boolean;
  shadow: boolean;
  outline: boolean;
}
const seam = vi.hoisted(() => ({ frames: [] as unknown[][], farSkeletons: [] as { boneTexture: unknown }[] }));

vi.mock('three', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three')>();
  class FakeWebGLRenderer {
    outputColorSpace = actual.SRGBColorSpace;
    domElement: unknown = {};
    setClearColor(): void {}
    getContext(): { isContextLost(): boolean } {
      return { isContextLost: () => false };
    }
    forceContextLoss(): void {}
    dispose(): void {}
    render(scene: THREE.Scene, camera: THREE.Camera): void {
      scene.updateMatrixWorld();
      camera.updateMatrixWorld();
      const frustum = new actual.Frustum().setFromProjectionMatrix(new actual.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const frame: Draw[] = [];
      scene.traverseVisible((o) => {
        const mesh = o as THREE.SkinnedMesh;
        if (!mesh.isSkinnedMesh || Array.isArray(mesh.material)) return;
        const p = new actual.Vector3().setFromMatrixPosition(mesh.matrixWorld);
        const inView = frustum.containsPoint(p);
        if (mesh.frustumCulled && !inView) return;
        // As three does at a skinned mesh's first draw: a small picture of its bones, the skeleton's own.
        if (mesh.skeleton.boneTexture === null) mesh.skeleton.computeBoneTexture();
        if (p.x < -1000) seam.farSkeletons.push(mesh.skeleton);
        const m = mesh.material as THREE.MeshStandardMaterial;
        // The three outline materials (own, enemy, neutral) are one program and differ in a colour, so an outline is keyed by its kind.
        frame.push({
          key: [mesh.geometry.uuid, m.type === 'MeshBasicMaterial' ? m.type : m.uuid, m.map?.uuid ?? '-'].join('|'),
          far: p.x < -1000,
          inView,
          culls: mesh.frustumCulled,
          shadow: mesh.castShadow,
          outline: m.type === 'MeshBasicMaterial',
        });
      });
      seam.frames.push(frame);
    }
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

const TONES: TerrainTones = {
  open: '#C8B494', cover: ['#8F9464', '#6E7449', '#4E5433'],
  blocked: '#3A3C33', underBuilding: '#23241F', road: '#E6D8BE', rut: '#4E5433',
  rock: '#8E9491', rockLit: '#F2E8D5', earth: '#6E7449', low: '#8F9464',
  trunk: '#4E5433', trunkLit: '#8F9464', leafDark: '#333821', leafMid: '#4E5433',
  leafLit: '#6E7449', bladeLit: '#8F9464', bladeShade: '#4E5433', spoil: '#6E7449',
  crownRatio: 0.52, scatter: 'stone', groveFamily: 'desert_tree',
  haze: '#E0B87A',
};
const OPTS: RendererOptions = {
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
};
const soldier = (id: string): UnitTypeJson => ({
  id,
  role: 'infantry',
  hull: { hp: 300, armor: { front: 8, side: 8, rear: 8 } },
  mobility: { speed_tiles_s: 1.2 },
  sensors: { optics: 1, sight_tiles: 12, signature: 0.6 },
});

interface Privates {
  meshUnitTemplates: Map<string, readonly MeshUnitTemplate[]>;
  meshUnitEntities: Map<number, MeshUnitEntity>;
  coldUnitTypes: Set<string>;
  soldierWarmFigures: unknown[];
  scene: THREE.Scene;
  isVisible: (wx: number, wy: number) => boolean;
}

/** The fixture's figure, with a picture of its own as a textured team has. */
async function template(): Promise<MeshUnitTemplate> {
  const built = buildMeshUnitTemplate(await parseFixture({ roleName: 'uniform', clipName: ['idle', 'down'] }), 'enemy');
  for (const m of built.materials) (m as THREE.MeshStandardMaterial).map = new THREE.Texture();
  return built;
}

const FIELDED = 'inf_squad';
/** On the field from the start, and hidden from the first frames as an enemy in the fog is. */
const HIDDEN = 'moto_rpg';
const WAVE = 'rpg_team';
const ORDERED = 'sniper_team';

async function setUp(loaded: readonly string[] = [FIELDED, HIDDEN, WAVE, ORDERED], variants = 1) {
  seam.frames.length = 0;
  seam.farSkeletons.length = 0;
  const sim = new Sim({ seed: 1, width: 24, height: 24, capacity: 8 });
  const types = Object.fromEntries([FIELDED, HIDDEN, WAVE, ORDERED].map((id) => [id, sim.addUnitType(soldier(id))]));
  const spawn = (id: string, side: number, x: number): number => sim.spawn(types[id], side, fx.from(x), fx.from(11.5));
  spawn(FIELDED, 0, 9.5);
  const hidden = spawn(HIDDEN, 1, 12.5);
  const renderer = new ThreeRenderer(sim, OPTS);
  const priv = renderer as unknown as Privates;
  for (const id of loaded) priv.meshUnitTemplates.set(id, await Promise.all(Array.from({ length: variants }, template)));
  priv.coldUnitTypes.add(ORDERED);
  /** The fog of war: an enemy is drawn only where the viewer sees, and to begin with that is nowhere. */
  let fog = true;
  priv.isVisible = () => !fog;
  renderer.camera.x = 11;
  renderer.camera.y = 11.5;
  renderer.snapshot();
  renderer.snapshot();
  const frame = (): Draw[] => {
    renderer.frame(1, 16);
    return seam.frames[seam.frames.length - 1] as Draw[];
  };
  const seen = new Set<string>();
  const fresh = (): string[] => {
    const now = frame();
    const out = now.filter((d) => !seen.has(d.key)).map((d) => d.key);
    for (const d of now) seen.add(d.key);
    return out;
  };
  const again = (): void => {
    renderer.snapshot();
    renderer.snapshot();
  };
  return { sim, renderer, priv, spawn, frame, fresh, again, hidden, liftFog: () => void (fog = false) };
}

afterEach(() => {
  delete (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm;
});

describe('GH-3181: the first frame draws a figure of every loaded soldier type', () => {
  it('a soldier coming out of the fog, and a wave arriving, are drawn on nothing the first frame did not draw', async () => {
    const g = await setUp();
    expect(g.fresh().length).toBeGreaterThan(0);
    expect(g.fresh()).toEqual([]);
    g.liftFog();
    const out = g.frame();
    expect(out.filter((d) => d.inView).length).toBeGreaterThanOrEqual(4); // both men and their outlines are really drawn
    expect(g.fresh()).toEqual([]);
    const id = g.spawn(WAVE, 1, 11.5);
    g.again();
    expect(g.fresh()).toEqual([]);
    expect(g.priv.meshUnitEntities.has(id)).toBe(true);
  });

  it('without the warm both frames draw something new (the check can fail)', async () => {
    (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm = false;
    const g = await setUp();
    expect(g.frame().filter((d) => d.far)).toEqual([]);
    g.fresh();
    g.liftFog();
    expect(g.fresh().length).toBeGreaterThan(0);
    g.spawn(WAVE, 1, 11.5);
    g.again();
    expect(g.fresh().length).toBeGreaterThan(0);
  });

  it('the figures are drawn as a living man is: outlined, in the shadow pass, never culled, and out of view', async () => {
    const g = await setUp();
    const far = g.frame().filter((d) => d.far);
    // Three types (the player's own, the hidden one, the wave's), each a body and its outline.
    expect(far.filter((d) => !d.outline).length).toBe(3);
    expect(far.filter((d) => d.outline).length).toBe(3);
    expect(far.filter((d) => d.inView || d.culls)).toEqual([]);
    expect(far.filter((d) => !d.outline && !d.shadow)).toEqual([]);
  });

  it('they stand for one frame, and leave nothing behind', async () => {
    const g = await setUp();
    g.frame();
    expect(g.priv.soldierWarmFigures).toEqual([]);
    expect(g.priv.scene.children.filter((c) => c.position.x < -1000)).toEqual([]);
    expect(g.priv.meshUnitEntities.size).toBe(2);
    // Each figure's own picture of its bones is freed with it; a living man's is not.
    expect(seam.farSkeletons.length).toBe(6);
    expect(seam.farSkeletons.filter((k) => k.boneTexture !== null)).toEqual([]);
    let kept = 0;
    for (const e of g.priv.meshUnitEntities.values()) {
      e.root.traverse((o) => {
        if ((o as THREE.SkinnedMesh).isSkinnedMesh && (o as THREE.SkinnedMesh).skeleton.boneTexture !== null) kept++;
      });
    }
    expect(kept).toBeGreaterThan(0); // the player's own man, who was drawn (the hidden one never was)
    expect(g.frame().filter((d) => d.far)).toEqual([]);
  });

  it('every look of a type is drawn', async () => {
    const g = await setUp([FIELDED, HIDDEN, WAVE], 3);
    expect(new Set(g.frame().filter((d) => d.far && !d.outline).map((d) => d.key)).size).toBe(9);
  });

  it('a build-menu type, whose pictures are not decoded, is left alone', async () => {
    const g = await setUp();
    g.frame();
    expect(g.renderer.soldierWarmReport?.warmed).toEqual([FIELDED, HIDDEN, WAVE]);
  });

  it('a type that lands after the first frame is not warmed in play', async () => {
    const g = await setUp([FIELDED, HIDDEN]);
    g.frame();
    g.priv.meshUnitTemplates.set(WAVE, [await template()]);
    expect(g.frame().filter((d) => d.far)).toEqual([]);
  });

  it('nor does the first type to land, when the first frame found none', async () => {
    const g = await setUp([]);
    g.frame();
    g.priv.meshUnitTemplates.set(WAVE, [await template()]);
    expect(g.frame().filter((d) => d.far)).toEqual([]);
  });

  it('a mission left in that one frame takes its figures down', async () => {
    const g = await setUp();
    const p = g.renderer as unknown as { updateMeshUnits(alpha: number, dtMs: number): void };
    p.updateMeshUnits(1, 16);
    expect(g.priv.soldierWarmFigures.length).toBe(3);
    g.renderer.dispose();
    expect(g.priv.soldierWarmFigures).toEqual([]);
  });
});

/** The memory rule. Pictures are plain sizes: nothing here uploads one. The limit is 865 MiB of what the renderer counts; the fixture mission holds 75.4 of it, the shadow map 64 of that. */
describe('GH-3181: no soldier is warmed in a mission already over its graphics memory limit', () => {
  const ballast = (g: Awaited<ReturnType<typeof setUp>>, mib: number): void => {
    const picture = new THREE.Texture({ width: 1024, height: mib * 192 } as unknown as HTMLImageElement);
    g.priv.scene.add(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ map: picture })));
  };
  it('a megabyte under it, every type is drawn', async () => {
    const g = await setUp();
    ballast(g, 789);
    expect(g.frame().filter((d) => d.far).length).toBe(6);
    expect(g.renderer.soldierWarmReport?.heldMiB).toBeCloseTo(864.4, 1);
  });
  it('a megabyte over it, none is', async () => {
    const g = await setUp();
    ballast(g, 790);
    expect(g.frame().filter((d) => d.far)).toEqual([]);
    expect(g.renderer.soldierWarmReport).toEqual({ heldMiB: expect.closeTo(865.4, 1), warmed: [] });
  });
});
