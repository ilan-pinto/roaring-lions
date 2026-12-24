/**
 * A rigged figure as the GAME has it, for a test (GH-3140).
 *
 * A test that builds a figure with `buildMeshUnitTemplate` and reads or kills it has a figure the game never draws: its
 * geometry still holds every vertex array. In the game the template is held (`holdMeshTemplateOnGpu`) and the arrays are gone
 * after the first draw, and a clone wears outline shells, which are skinned meshes that are not its body. Code that reads a
 * figure's arrays late passes every test built the first way and throws in the game: GH-3140's ground hold did exactly that,
 * and a headless browser run found it, not a test.
 *
 * `heldFigure` gives the second kind: built, held, uploaded once through three's real `WebGLRenderer` on the fake GL, and
 * checked to hold no array. `figure-life-held.test.ts` takes every shipped figure file through its life that way. A new
 * reader of a figure's vertices gets its case there, or a test of its own through this helper.
 *
 * Test-only: imported by `*.test.ts` files and nothing else.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { FakeWebGL2RenderingContext, fakeCanvas, makeFakeGl } from '../fake-gl';
import { parseGlbHeadless } from './headless-gltf';
import { holdMeshTemplateOnGpu } from './mesh-geometry-hold';
import { buildMeshUnitTemplate, instantiateMeshUnit, type MeshUnitEntity, type MeshUnitTemplate } from './mesh-unit';
import { attachMeshSilhouette, createMeshSilhouetteMaterial } from './silhouette';
import { TEXTURED_INFANTRY_TYPES } from './textured-infantry';

const MESHES = fileURLToPath(new URL('../../../../../art/meshes/', import.meta.url));

/** One rigged figure file the renderer loads. */
export interface ShippedFigure {
  readonly id: string;
  readonly file: string;
  readonly faction: 'kdf' | 'civilian';
  readonly textured: boolean;
}

/** Every rigged figure file: the GLBs directly under `art/meshes/`, and the civilians. */
export function shippedFigures(): ShippedFigure[] {
  const glbs = (dir: string): string[] =>
    readdirSync(`${MESHES}${dir}`, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.glb'))
      .map((e) => e.name.slice(0, -4))
      .sort();
  return [
    ...glbs('').map((id) => ({
      id,
      file: `${MESHES}${id}.glb`,
      faction: 'kdf' as const,
      textured: TEXTURED_INFANTRY_TYPES.has(id),
    })),
    ...glbs('civilians').map((id) => ({
      id: `civilians/${id}`,
      file: `${MESHES}civilians/${id}.glb`,
      faction: 'civilian' as const,
      textured: TEXTURED_INFANTRY_TYPES.has('civilians'),
    })),
  ];
}

/** `f`'s template, built as the loader builds it and NOT held: every array is still there. */
export async function plainTemplate(f: ShippedFigure): Promise<MeshUnitTemplate> {
  return buildMeshUnitTemplate(await parseGlbHeadless(readFileSync(f.file)), f.faction, `${f.id}.glb`, f.textured);
}

/** three's real renderer on the fake GL: it uploads, and so it calls the hook that lets an array go. */
export function fakeRenderer(): THREE.WebGLRenderer {
  (globalThis as unknown as Record<string, unknown>).WebGL2RenderingContext = FakeWebGL2RenderingContext;
  const { gl } = makeFakeGl();
  return new THREE.WebGLRenderer({ canvas: fakeCanvas(640, 480), context: gl });
}

/** Draws `scene` once: the first upload of every attribute of every visible mesh in it that has not been drawn before. */
export function drawScene(r: THREE.WebGLRenderer, scene: THREE.Scene): void {
  const cam = new THREE.PerspectiveCamera(40, 4 / 3, 0.01, 1000);
  cam.position.set(0, 30, 60);
  cam.lookAt(0, 0, 0);
  r.render(scene, cam);
}

/** Draws `root` once in a scene of its own, and takes it out again. */
export function drawOnce(r: THREE.WebGLRenderer, root: THREE.Object3D): void {
  const scene = new THREE.Scene();
  scene.add(root);
  drawScene(r, scene);
  scene.remove(root);
}

/** What holds the arrays of `g`: each plain attribute, each interleaved buffer once, the index. */
export function backingsOf(g: THREE.BufferGeometry): (THREE.BufferAttribute | THREE.InterleavedBuffer)[] {
  const out = new Set<THREE.BufferAttribute | THREE.InterleavedBuffer>();
  for (const a of Object.values(g.attributes)) {
    out.add(
      (a as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute
        ? (a as THREE.InterleavedBufferAttribute).data
        : (a as THREE.BufferAttribute)
    );
  }
  if (g.index) out.add(g.index);
  return [...out];
}

/** The meshes under `root` that still hold a vertex array, by name: empty for a figure as the game has it. */
export function meshesHoldingArrays(root: THREE.Object3D): string[] {
  const out: string[] = [];
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && backingsOf(mesh.geometry).some((a) => (a.array as unknown) !== null)) out.push(mesh.name);
  });
  return out;
}

export interface HeldFigure {
  readonly figure: ShippedFigure;
  readonly template: MeshUnitTemplate;
  readonly renderer: THREE.WebGLRenderer;
  /** A new clone with its outline shells on, drawn once: nothing under it holds an array, or this throws. */
  spawn(): MeshUnitEntity;
}

/** `f` as the game has it: its template built, held and uploaded. */
export async function heldFigure(f: ShippedFigure): Promise<HeldFigure> {
  const template = await plainTemplate(f);
  holdMeshTemplateOnGpu(template);
  const renderer = fakeRenderer();
  const outline = createMeshSilhouetteMaterial('#2F6FD9');
  const spawn = (): MeshUnitEntity => {
    const entity = instantiateMeshUnit(template, f.id);
    attachMeshSilhouette(entity.root, outline);
    drawOnce(renderer, entity.root);
    const holding = meshesHoldingArrays(entity.root);
    if (holding.length > 0)
      throw new Error(`heldFigure: ${f.id} still holds vertex arrays after its first draw (${holding.join(', ')})`);
    return entity;
  };
  // The first spawn is the first upload.
  spawn();
  return { figure: f, template, renderer, spawn };
}
