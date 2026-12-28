/**
 * A terrain layer (the ground, the scatter) as a group of chunk meshes, kept in step with the
 * whole-map tiled build it is cut from -- the scene-graph half of `chunks.ts`, whose top comment
 * says what a chunk is and why a seam cannot open.
 *
 * Two behaviours, chosen by `chunkGridFor`:
 *
 *  - a map that stays whole (every 48 x 48 map): ONE mesh from `toGeo(tiled.mesh)`, rebuilt on
 *    every update, exactly the mesh `rebuildTerrain` always built;
 *  - a chunked map: one mesh per non-empty chunk. A full update builds them all. An update that
 *    names the tiles a splice re-emitted (`dirty`, from `composeTerrainFrom`) rebuilds only the
 *    chunks holding one, and leaves every other chunk's mesh, geometry and GPU buffers alone -- so
 *    a building collapse re-uploads a few chunks where it used to re-upload the map. A tile a
 *    splice COPIED is byte-identical to what the last build held, and a chunk's mesh is a function
 *    of its tiles' bytes alone, so skipping it is exact, not approximate.
 *
 * Every mesh is frozen static (`static-matrix.ts`) and frustum-culled by three's default bounding
 * sphere, which is now measured over the chunk's own vertices.
 */
import * as THREE from 'three';
import { releaseAfterUpload } from '../array-release';
import { freezeStatic } from '../static-matrix';
import { chunkCount, chunkGridFor, chunkSourceOfTiled, chunksTouching, orderChunksByPriority, type ChunkGrid, type ChunkSource } from './chunks';
import { srgbToLinearByte, type GeometryOptions } from './mesh';
import type { TiledMeshData } from './tiled-mesh';
import type { MeshData } from './types';

export class ChunkedMeshLayer {
  /** Holds the chunk meshes of a chunked map; never in the scene on a map left whole. */
  private readonly container: THREE.Group;
  private grid: ChunkGrid | null = null;
  /** Indexed by chunk; a chunk that draws nothing holds null. One entry when the map is whole. */
  private meshes: (THREE.Mesh | null)[] = [];
  /** The map the current meshes were cut from, so a different one rebuilds everything. */
  private built: { width: number; height: number } | null = null;
  /** Where the meshes were last cut from, kept so `refresh` can cut them again (a chunk's own arrays are dropped after its
   *  upload: `array-release.ts`). For a source built from an emitter this is the ONLY thing that can make a chunk again, and it
   *  holds the inputs the emitter reads; for one over a whole-map build it holds that build, which the caller holds too. */
  private source: ChunkSource | null = null;

  /**
   * `parent` is the scene. A map left whole puts its ONE mesh straight into `parent`, exactly where
   * `rebuildTerrain` always put it (the scene-graph census `theme-identity.test.ts` pins would see an
   * extra `Group` otherwise); a chunked map puts a group there and the chunk meshes in it.
   */
  constructor(
    private readonly parent: THREE.Object3D,
    name: string,
    private readonly material: THREE.Material,
    private readonly receiveShadow: boolean,
    private readonly toGeo: (data: MeshData, opts?: GeometryOptions) => THREE.BufferGeometry,
    /** Which grid a map gets; the game's rule unless a spec or the census says otherwise. */
    private readonly gridFor: (width: number, height: number) => ChunkGrid | null = (w, h) => chunkGridFor(w, h, 'ground')
  ) {
    this.container = freezeStatic(new THREE.Group());
    this.container.name = name;
  }

  /** What is in the scene for this layer: the mesh of a whole map, the group of a chunked one; null
   *  before the first update. Visibility, labels and the memory inventory hang off it. */
  get root(): THREE.Object3D | null {
    if (this.built === null) return null;
    return this.grid === null ? this.meshes[0] : this.container;
  }

  /** How many chunk meshes the layer holds. */
  get meshCount(): number {
    let n = 0;
    for (const m of this.meshes) if (m !== null) n++;
    return n;
  }

  /** The mesh of chunk `c`, or null when it draws nothing (specs). */
  meshAt(c: number): THREE.Mesh | null {
    return this.meshes[c] ?? null;
  }

  /** The meshes themselves (specs and the census). */
  get chunkMeshes(): readonly THREE.Mesh[] {
    return this.meshes.filter((m): m is THREE.Mesh => m !== null);
  }

  /** Chunks a collapse touched that have not been re-cut yet, in the order they will be (`advance`). Their old meshes are
   *  still in the scene. Empty unless an update was paced (`perFrame`). */
  private pending: number[] = [];

  /** How many chunks are still waiting to be re-cut. */
  get pendingCount(): number {
    return this.pending.length;
  }

  /**
   * Brings the layer to `from`. `dirty` is the tiles a splice re-emitted since the last call, or null when everything may have
   * changed (a full build, always cut at once). Returns the chunks it cut NOW.
   *
   * `opts.perFrame` paces a splice (GH-1819, cut C): at most that many touched chunks are cut now, in the order
   * `orderChunksByPriority` gives (the chunks holding a `priority` tile, the collapsed footprint, first), and the rest wait in
   * `pending`, to be cut by `advance`, one call a frame. A waiting chunk keeps its OLD mesh (already uploaded) until it is cut,
   * so with `perFrame: 1` a collapse is exact in the chunk that holds the footprint on the frame it falls and at most
   * `touched - 1` frames late in the others; with `perFrame: 0` (what the renderer passes, GH-3100) the update cuts nothing and
   * the footprint's chunk is the first `advance` cuts. A later update's chunks go BEHIND the ones already waiting, and every
   * chunk is cut from the LATEST source. Absent `perFrame`, everything touched is cut now.
   */
  update(from: TiledMeshData | ChunkSource, dirty: Uint8Array | null, opts: { priority?: Uint8Array | null; perFrame?: number } = {}): number {
    const source = 'cut' in from ? from : chunkSourceOfTiled(from, srgbToLinearByte);
    this.source = source;
    const tiled = source;
    const grid = this.gridFor(tiled.width, tiled.height);
    const same = this.built !== null && this.built.width === tiled.width && this.built.height === tiled.height;
    if (grid === null) {
      // A map left whole is ONE mesh over the whole-map build (its arrays ARE the build's): it needs the build itself.
      if (source.whole === undefined) throw new Error('ChunkedMeshLayer: a map left whole needs a whole-map build, not an emitter source');
      this.clear();
      this.grid = null;
      this.built = { width: tiled.width, height: tiled.height };
      this.meshes = [this.place(source.whole.mesh, this.parent)];
      return 1;
    }
    if (dirty === null || !same || this.grid === null) {
      this.clear();
      this.pending = [];
      this.grid = grid;
      this.built = { width: tiled.width, height: tiled.height };
      this.parent.add(this.container);
      this.meshes = new Array<THREE.Mesh | null>(chunkCount(grid)).fill(null);
      for (let c = 0; c < this.meshes.length; c++) this.meshes[c] = this.place(source.cut(grid, c), this.container, true);
      return this.meshes.length;
    }
    const ordered = orderChunksByPriority(grid, chunksTouching(grid, dirty), opts.priority ?? null);
    // Oldest first (GH-3100): the chunks already waiting keep their places and this update's go behind them, its footprint
    // leading its own. A chunk touched again stays where it was and is cut once, from the latest source.
    const queue = [...this.pending, ...ordered.filter((c) => !this.pending.includes(c))];
    const now = Math.min(queue.length, opts.perFrame ?? Infinity);
    for (const c of queue.slice(0, now)) this.cutChunk(source, grid, c);
    this.pending = queue.slice(now);
    return now;
  }

  /** Cuts the next `max` waiting chunks from the latest source (one call a frame). Returns how many it cut. */
  advance(max = 1): number {
    if (this.source === null || this.grid === null || this.pending.length === 0) return 0;
    const now = Math.min(this.pending.length, max);
    for (const c of this.pending.slice(0, now)) this.cutChunk(this.source, this.grid, c);
    this.pending = this.pending.slice(now);
    return now;
  }

  private cutChunk(source: ChunkSource, grid: ChunkGrid, c: number): void {
    const old = this.meshes[c];
    if (old !== null) {
      this.container.remove(old);
      old.geometry.dispose();
    }
    this.meshes[c] = this.place(source.cut(grid, c), this.container, true);
  }

  /**
   * Cuts every chunk again from the build it was last cut from, as a splice that touched them all would, and forgets any that
   * were waiting. Needed after a lost graphics context comes back: three re-uploads every attribute from its `array`, and a
   * chunk's arrays were dropped after its first upload (GH-1819, cut B), so the old chunk geometries cannot be uploaded again
   * (a waiting chunk's old mesh included). A map left whole keeps its arrays and is left alone. Returns the chunks rebuilt.
   */
  refresh(): number {
    if (this.source === null || this.grid === null) return 0;
    this.pending = [];
    return this.update(this.source, new Uint8Array(this.source.width * this.source.height).fill(1));
  }

  dispose(): void {
    this.clear();
    this.meshes = [];
    this.built = null;
    this.source = null;
    this.pending = [];
  }

  private clear(): void {
    for (const mesh of this.meshes) {
      if (mesh === null) continue;
      mesh.parent?.remove(mesh);
      mesh.geometry.dispose();
    }
    this.meshes = [];
    this.parent.remove(this.container);
  }

  /** `linear`: `data.colors` was sliced straight into linear (`sliceChunk`'s `mapColor`), so the geometry wraps it. */
  private place(data: MeshData | null, into: THREE.Object3D, linear = false): THREE.Mesh | null {
    if (data === null) return null;
    // A CHUNK is a copy of the whole-map build (`sliceChunk`), so its JS arrays are duplicates of what the GPU holds once
    // uploaded and are dropped then (GH-1819, cut B). The ONE mesh of a map left whole wraps the build's own arrays, which
    // a splice reads again, so it keeps them.
    const geometry = this.toGeo(data, linear ? { colorsLinear: true } : undefined);
    const mesh = freezeStatic(new THREE.Mesh(linear ? releaseAfterUpload(geometry) : geometry, this.material));
    mesh.receiveShadow = this.receiveShadow;
    into.add(mesh);
    return mesh;
  }
}

/**
 * Re-cuts the terrain chunks when the browser gives a lost graphics context back (GH-1819, cut B). three restores its own
 * state on `webglcontextrestored` and re-uploads every geometry the next frame from `attribute.array`; the chunks have dropped
 * theirs, so without this the first draw after a restore would throw on every chunk. This listener is registered AFTER three's
 * own (the renderer is built first), so it runs after three has reset and before any frame. Returns the function that removes it.
 * A canvas with no `addEventListener` (a test double) is left alone.
 */
export function refreshOnContextRestore(
  canvas: { addEventListener?: unknown; removeEventListener?: unknown },
  layers: () => readonly (ChunkedMeshLayer | null)[]
): () => void {
  const target = canvas as { addEventListener?: (t: string, f: () => void) => void; removeEventListener?: (t: string, f: () => void) => void };
  if (typeof target.addEventListener !== 'function') return () => {};
  const onRestored = (): void => {
    let rebuilt = 0;
    for (const layer of layers()) rebuilt += layer?.refresh() ?? 0;
    if (rebuilt > 0) console.warn(`[lions] the graphics context came back: ${rebuilt} terrain chunks were cut again`);
  };
  target.addEventListener('webglcontextrestored', onRestored);
  return () => target.removeEventListener?.('webglcontextrestored', onRestored);
}
