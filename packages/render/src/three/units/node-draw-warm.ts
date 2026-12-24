/**
 * GH-3117: the node path's warm-up. A real draw, out of sight, of what a later frame would otherwise be the first to draw.
 *
 * The legacy path compiles ahead (`program-warm.ts`). On `WebGPURenderer` the equivalent, `compileAsync`, builds the wrong pipelines
 * here (three r186, read and measured): a WebGPU pipeline is keyed by the formats and the depth/stencil state of the pass it is drawn
 * in, `compileAsync` takes the depth and stencil flags from the RENDERER and not from the target it is given, it creates the pipeline
 * some awaits later from a render context the live frame has rewritten by then, and it knows nothing of the AO pre-pass, which draws
 * the same mesh again under its own override material. A first try (7e0e1499b) left one pipeline to the fall and logged four errors.
 *
 * So the object is put in the scene for ONE drawn frame, and every pass of that frame (scene, AO pre-pass, shadow) asks for exactly the
 * pipeline it will ask for later. It stands `WARM_DISTANCE` tiles off, outside every camera and shadow box, with culling off so it is
 * still submitted: the GPU clips every triangle and no pixel changes. three gives a pipeline back only when its material or geometry is
 * DISPOSED, and a figure draws its template's geometry and its type's one shared twin, so taking the figure out loses nothing.
 *
 * The cost moves, it does not vanish. The first frame of a mission, drawn behind the loading screen, pays it for every type the mission
 * has loaded. What lands later (a build-menu type decoded when it is ordered) is drawn ONE MESH A FRAME, so no frame in play carries it.
 * Presentation only: nothing here reads or writes the sim.
 */
import * as THREE from 'three';
import { BLOOD_USERDATA_KEY } from './blood';

/** Tiles from the origin: past every map and the backdrop, near enough that a float32 position is still sane. */
export const WARM_DISTANCE = 4096;

interface Waiting {
  readonly root: THREE.Object3D;
  /** One mesh a frame: the meshes still to draw, each hidden by its LAYERS until its turn (`visible` would hide its children too). */
  readonly queue: { mesh: THREE.Mesh; mask: number }[] | null;
  drawn: boolean;
}

export class NodeDrawWarm {
  private waiting: Waiting[] = [];
  private readonly empty = new Map<THREE.Mesh, { drawn: boolean; hook: THREE.Object3D['onAfterRender'] }>();

  /**
   * Puts `root` (the caller's own throwaway, its materials already the ones to warm) in `scene` until a frame has drawn it. With
   * `oneAFrame`, its meshes are drawn one after another, and no two such figures at once.
   */
  add(scene: THREE.Scene, root: THREE.Object3D, oneAFrame = false): void {
    const entry: Waiting = { root, queue: oneAFrame ? [] : null, drawn: false };
    root.position.set(-WARM_DISTANCE, 0, -WARM_DISTANCE);
    let meshes = 0;
    root.traverseVisible((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh !== true) return;
      meshes++;
      mesh.frustumCulled = false;
      mesh.onAfterRender = () => {
        entry.drawn = true;
      };
      if (entry.queue === null) return;
      entry.queue.push({ mesh, mask: mesh.layers.mask });
      mesh.layers.disableAll();
    });
    if (meshes === 0) return release(root); // nothing to draw: it would wait for ever
    scene.add(root);
    this.waiting.push(entry);
  }

  /** A batch already in the scene that hides itself while it holds nothing: shown empty for one drawn frame, which asks for its pipelines. */
  addEmpty(mesh: THREE.Mesh): void {
    const entry = { drawn: false, hook: mesh.onAfterRender };
    mesh.onAfterRender = () => {
      entry.drawn = true;
    };
    this.empty.set(mesh, entry);
  }

  /** Just before every render, after the frame's own writes to `visible`. */
  beforeRender(): void {
    for (const mesh of this.empty.keys()) mesh.visible = true;
    const next = this.waiting.find((w) => w.queue !== null)?.queue?.[0];
    if (next !== undefined) next.mesh.layers.mask = next.mask;
  }

  /**
   * After every render: takes out what that render drew. A second `frame()` inside one animation frame runs the post chain and does
   * not draw the scene (three draws a `PassNode` once per frame id), so "a render was called" is not "it was drawn".
   */
  afterRender(): void {
    for (const [mesh, entry] of this.empty) {
      if (!entry.drawn) continue;
      mesh.onAfterRender = entry.hook;
      this.empty.delete(mesh);
    }
    if (this.waiting.length === 0) return;
    this.waiting = this.waiting.filter((w) => {
      if (w.drawn && w.queue !== null) {
        w.queue.shift()?.mesh.layers.disableAll();
        w.drawn = w.queue.length === 0;
      }
      if (w.drawn || w.queue?.length === 0) {
        release(w.root);
        return false;
      }
      return true;
    });
  }

  dispose(): void {
    for (const w of this.waiting) release(w.root);
    this.waiting = [];
    this.empty.clear();
  }
}

/** Leaves only the meshes `bloodifyEntity` cut (`BLOOD_USERDATA_KEY`) to draw. By `visible` on the mesh, not on a bone: a hidden bone still poses. */
export function hideUncut(root: THREE.Object3D): void {
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh === true && o.userData[BLOOD_USERDATA_KEY] !== true) o.visible = false;
  });
}

/** Out of the scene. Its skeletons' bone textures are its own; its geometry and materials are the template's and stay. */
function release(root: THREE.Object3D): void {
  root.removeFromParent();
  root.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh === true) (o as THREE.SkinnedMesh).skeleton.dispose();
  });
}
