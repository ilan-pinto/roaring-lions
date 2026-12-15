/**
 * GH-2217: compile, before it is needed, every GPU program a vehicle's DEATH draws.
 *
 * A living hull never draws its own parts: GH-2099 draws them through instanced sets, and its wreck subtree is hidden. The frame it
 * dies, `releaseVehicleParts` hands the parts back to the clone (plain meshes, not instanced) and the wreck subtree appears (its
 * `WRECK_` meshes on the charred `rl-soot` material). None of those programs exists yet, so three compiles 4-5 of them inside that
 * one frame, and the shadow pass compiles the wreck's depth program a few frames later. On ANGLE/Metal (M3 Pro) at the 150 and
 * 400 checkpoints of `backend-curve-gate.ts` that frame read 46.2 and 48.0 ms with the machine quiet (1-minute load 6-15, the
 * GH-2217 A/B and the figures PR 2219 quotes), and up to 136 ms with it busy (load 16-46, GH-2215's runs).
 *
 * `warm` compiles them when the first clone of a template is set up -- at mission boot for a starting force -- so the death
 * finds them cached. `opaque` is itself a program parameter, so the death FADE (transparent clones of every material) is a second
 * variant: the caller passes it as `variants`, a mutation of the subtree that returns its undo, compiled in turn. Presentation
 * only: nothing here reads or writes the sim.
 *
 * Two facts the match depends on, both read from three r186:
 *  - Of a program's parameters only the tone mapping and the output colour space depend on the bound render target, and both read
 *    the same for ANY off-screen target (`WebGLPrograms.getParameters`). The game draws its scene into the composer's target, so the
 *    warm compiles with a 1x1 off-screen target of its own bound; with the canvas bound it would build the wrong variant.
 *  - `WebGLRenderer.compile` walks the whole subtree (`traverse`, not `traverseVisible`), so the hidden parts and the hidden wreck are
 *    compiled with their real objects (instancing, skinning, shadow flags), but it never runs the shadow pass. Each shadow-casting
 *    part's depth program is warmed through a stand-in built the way `WebGLShadowMap.getDepthMaterial` builds the one it draws
 *    with (`shadowDepthStandIn`), compiled from an orthographic camera like the sun's. A stand-in is kept for the renderer's life:
 *    three releases a program when the last material holding it is disposed. A part with its own `customDepthMaterial` (the debris
 *    pool) is compiled on that material, but `getDepthMaterial` writes the part's side (flipped), `visible` and `wireframe` onto it
 *    before every shadow draw, so the warm sets the same three for the compile (`shadowSideOf`) and puts them back after.
 */
import * as THREE from 'three';

/**
 * The switch the renderer reads: on, unless the page set `window.__rlProgramWarm = false` before it booted (the A/B and the
 * falsification arm of `backend-curve-gate.ts --no-program-warm`). Nothing in the app sets it, and the sim never reads it.
 */
export function programWarmOn(): boolean {
  return (globalThis as { __rlProgramWarm?: unknown }).__rlProgramWarm !== false;
}

const SHADOW_SIDE: Record<number, THREE.Side> = {
  [THREE.FrontSide]: THREE.BackSide,
  [THREE.BackSide]: THREE.FrontSide,
  [THREE.DoubleSide]: THREE.DoubleSide,
};

/** The side `WebGLShadowMap.getDepthMaterial` gives the depth material of a part drawn with `material`. */
export function shadowSideOf(material: THREE.Material, vsm: boolean): THREE.Side {
  return material.shadowSide !== null ? material.shadowSide : vsm ? material.side : SHADOW_SIDE[material.side];
}

/**
 * The depth material `WebGLShadowMap.getDepthMaterial` draws `material` with for a directional or spot light: a `MeshDepthMaterial`
 * with the same side (flipped unless `shadowSide` is set, or as is under VSM), alpha, map, clipping and displacement.
 */
export function shadowDepthStandIn(material: THREE.Material, vsm: boolean): THREE.MeshDepthMaterial {
  const src = material as THREE.Material & {
    alphaMap?: THREE.Texture | null;
    map?: THREE.Texture | null;
    displacementMap?: THREE.Texture | null;
    displacementScale?: number;
    displacementBias?: number;
    wireframe?: boolean;
  };
  const out = new THREE.MeshDepthMaterial();
  out.name = 'rl-warm-depth';
  out.visible = src.visible;
  out.wireframe = src.wireframe === true;
  out.side = shadowSideOf(src, vsm);
  out.alphaMap = src.alphaMap ?? null;
  out.alphaTest = src.alphaToCoverage ? 0.5 : src.alphaTest;
  out.map = src.map ?? null;
  out.clipShadows = src.clipShadows;
  out.clippingPlanes = src.clippingPlanes;
  out.clipIntersection = src.clipIntersection;
  out.displacementMap = src.displacementMap ?? null;
  out.displacementScale = src.displacementScale ?? 1;
  out.displacementBias = src.displacementBias ?? 0;
  return out;
}

/** What decides a depth stand-in's program, so one stand-in serves every part that would compile the same one. */
function depthKey(mesh: THREE.Mesh, d: THREE.MeshDepthMaterial): string {
  const m = mesh as THREE.Mesh & { isSkinnedMesh?: boolean; isInstancedMesh?: boolean; isBatchedMesh?: boolean };
  const morph = mesh.geometry.morphAttributes.position !== undefined ? 'morph' : '';
  return [
    m.isSkinnedMesh === true ? 'skin' : '',
    m.isInstancedMesh === true ? 'inst' : '',
    m.isBatchedMesh === true ? 'batch' : '',
    morph,
    d.side,
    d.map !== null ? `map${d.map.channel}` : '',
    d.alphaMap !== null ? 'amap' : '',
    d.alphaTest > 0 ? 'atest' : '',
    d.displacementMap !== null ? 'disp' : '',
    d.clippingPlanes !== null && d.clippingPlanes.length > 0 ? `clip${d.clippingPlanes.length}` : '',
    d.wireframe ? 'wire' : '',
  ].join('|');
}

/** The highest id among this renderer's programs (-1 for none). Ids are never reused, so a program with a higher id is newer. */
export function topProgramId(renderer: THREE.WebGLRenderer): number {
  let top = -1;
  for (const p of (renderer.info as Partial<THREE.WebGLInfo> | undefined)?.programs ?? []) if (p.id > top) top = p.id;
  return top;
}

/**
 * How many of this renderer's programs are newer than `top` (a `topProgramId` read). Counted as programs, not as an id
 * difference: three numbers programs from ONE counter shared by every renderer on the page, so on a renderer that has drawn
 * nothing yet an id difference also counts what the page's other renderers compiled (a first warm read 62 for its 4).
 */
export function programsSince(renderer: THREE.WebGLRenderer, top: number): number {
  let n = 0;
  for (const p of (renderer.info as Partial<THREE.WebGLInfo> | undefined)?.programs ?? []) if (p.id > top) n++;
  return n;
}

export class ProgramWarmer {
  /** Bound while compiling, so a program's colour space and tone mapping read as they do in the composer's scene pass. */
  private readonly target = new THREE.WebGLRenderTarget(1, 1);
  /** The sun's kind of camera: the depth programs are compiled from it. */
  private readonly shadowCamera = new THREE.OrthographicCamera();
  /** One stand-in per depth program, kept so three keeps the program (`depthKey`). */
  private readonly depthStandIns = new Map<string, THREE.MeshDepthMaterial>();
  private readonly warmed = new Set<string>();
  /** Materials a variant made (the fade clones), kept so three keeps their programs. */
  private readonly kept: THREE.Material[] = [];
  /** Programs compiled by `warm`, summed, and the wall time it took: the load-time cost GH-2217 reports. */
  compiled = 0;
  ms = 0;
  /** The same two per `warm` key, so a caller can tell one group's cost from the rest (the blast pools' `fx:` keys). */
  readonly byKey = new Map<string, { programs: number; ms: number }>();

  constructor(private readonly renderer: THREE.WebGLRenderer) {}

  /**
   * Compiles every program `root` draws (colour, and depth for each part that casts a shadow), once per `key`. Returns how many
   * programs this call compiled (0 for a key already warmed).
   */
  warm(
    key: string,
    root: THREE.Object3D,
    camera: THREE.Camera,
    scene: THREE.Scene,
    /** Further states of the subtree to compile: each mutates it and returns the undo, which runs before the next. */
    variants: readonly ((root: THREE.Object3D) => () => void)[] = []
  ): number {
    if (this.warmed.has(key)) return 0;
    this.warmed.add(key);
    const r = this.renderer;
    // A renderer that cannot compile (the unit tests' stand-in WebGLRenderer) is skipped, not faked.
    if (typeof r.compile !== 'function' || typeof r.getRenderTarget !== 'function' || typeof r.setRenderTarget !== 'function') return 0;
    const t0 = performance.now();
    const before = topProgramId(r);
    const previous = r.getRenderTarget();
    const vsm = r.shadowMap.type === THREE.VSMShadowMap;
    const swaps: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
    const customs: [THREE.Material, THREE.Side, boolean, boolean][] = [];
    try {
      r.setRenderTarget(this.target);
      r.compile(root, camera, scene);
      for (const variant of variants) {
        const undo = variant(root);
        try {
          r.compile(root, camera, scene);
        } finally {
          undo();
        }
      }
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || !mesh.castShadow || Array.isArray(mesh.material) || !mesh.material.visible) return;
        let depth: THREE.Material;
        if (mesh.customDepthMaterial !== undefined) {
          depth = mesh.customDepthMaterial;
          const d = depth as THREE.Material & { wireframe?: boolean };
          const src = mesh.material as THREE.Material & { wireframe?: boolean };
          customs.push([depth, depth.side, depth.visible, d.wireframe === true]);
          depth.side = shadowSideOf(src, vsm);
          depth.visible = src.visible;
          d.wireframe = src.wireframe === true;
        } else {
          const candidate = shadowDepthStandIn(mesh.material, vsm);
          const k = depthKey(mesh, candidate);
          const kept = this.depthStandIns.get(k);
          if (kept !== undefined) {
            candidate.dispose();
            depth = kept;
          } else {
            this.depthStandIns.set(k, candidate);
            depth = candidate;
          }
        }
        swaps.push([mesh, mesh.material]);
        mesh.material = depth;
      });
      if (swaps.length > 0) r.compile(root, this.shadowCamera, scene);
    } finally {
      for (const [mesh, material] of swaps) mesh.material = material;
      for (const [m, side, visible, wireframe] of customs) {
        m.side = side;
        m.visible = visible;
        (m as THREE.Material & { wireframe?: boolean }).wireframe = wireframe;
      }
      r.setRenderTarget(previous);
    }
    const n = programsSince(r, before);
    const ms = performance.now() - t0;
    this.compiled += n;
    this.ms += ms;
    this.byKey.set(key, { programs: n, ms });
    return n;
  }

  /** Holds `material` for the renderer's life, so the program a variant compiled for it is not released when its maker lets go. */
  keep(material: THREE.Material): void {
    this.kept.push(material);
  }

  dispose(): void {
    for (const m of this.kept) m.dispose();
    this.kept.length = 0;
    for (const m of this.depthStandIns.values()) m.dispose();
    this.depthStandIns.clear();
    this.target.dispose();
  }
}
