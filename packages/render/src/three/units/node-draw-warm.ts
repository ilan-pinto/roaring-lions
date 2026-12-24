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
 * The cost moves, it does not vanish: the frame that first draws a type pays it (the first frame of a mission for a starting force).
 * Presentation only: nothing here reads or writes the sim.
 */
import type * as THREE from 'three';
import { BLOOD_USERDATA_KEY } from './blood';

/** Tiles from the origin: past every map and the backdrop, near enough that a float32 position is still sane. */
export const WARM_DISTANCE = 4096;

interface Waiting {
  readonly root: THREE.Object3D;
  drawn: boolean;
}

export class NodeDrawWarm {
  private waiting: Waiting[] = [];

  /** Puts `root` (the caller's own throwaway, its materials already the ones to warm) in `scene` until a frame has drawn it. */
  add(scene: THREE.Scene, root: THREE.Object3D): void {
    const entry: Waiting = { root, drawn: false };
    root.position.set(-WARM_DISTANCE, 0, -WARM_DISTANCE);
    root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh !== true) return;
      o.frustumCulled = false;
      o.onAfterRender = () => {
        entry.drawn = true;
      };
    });
    scene.add(root);
    this.waiting.push(entry);
  }

  /**
   * After every render: takes out what that render drew. A second `frame()` inside one animation frame runs the post chain and does
   * not draw the scene (three draws a `PassNode` once per frame id), so "a render was called" is not "it was drawn".
   */
  afterRender(): void {
    if (this.waiting.length === 0) return;
    this.waiting = this.waiting.filter((w) => {
      if (w.drawn) release(w.root);
      return !w.drawn;
    });
  }

  dispose(): void {
    for (const w of this.waiting) release(w.root);
    this.waiting = [];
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
