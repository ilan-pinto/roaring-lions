/**
 * GH-3146: a decoded picture goes to the graphics card in TILES, a frame apart, before anything draws it.
 *
 * three uploads a texture in the frame that first draws it: allocation, the whole picture and the mipmap pass in one go. For
 * a ruin's own 2048 sRGB base colour that frame cost 28 to 39 ms in play (GH-3100's note), and on Metal the cost is all in the
 * upload: read on an M3 Pro with `tools/src/perf/tiled-upload-probe.ts`, the whole picture is 26 to 27 ms at p95 and one tile
 * of 512 is about 3, with the allocation, the mipmap pass and the first draw near 0. So the queue here does the same GL work
 * in 17 steps, one a frame:
 *
 *   1. the allocation, through three's own `initTexture` with `source.dataReady = false` (three then calls `texStorage2D`,
 *      skips the data, and runs its mipmap pass over the empty storage: the one part of this sequence the probe's raw page
 *      did not time in that step), with the texture's after-upload hook set aside so the bitmap is not closed yet;
 *   2. one tile a step through `copyTextureToTexture`, from a second texture over the SAME bitmap that three has never
 *      uploaded (three copies from an uploaded texture by a framebuffer, and from a fresh one by `texSubImage2D` with the
 *      unpack offsets, which is the call the probe timed). three rebuilds the mipmaps after every copy into a texture that
 *      wants them, so `generateMipmaps` is switched off around every tile but the last;
 *   3. after the last tile the hook is put back and called once: the loader's `releaseImageAfterUpload` closes the bitmap.
 *
 * The texture object, its sampling and its name never change, so a material, the shared-texture pool and a clone all keep the
 * object they had, and the finished texture holds what the whole upload would have (the probe refuses a run where it does not).
 *
 * The caller's side of the bargain: NOTHING DRAWS a queued texture until `step` or `finish` hands it back. A texture drawn
 * half-way shows its missing tiles black (one drawn before its first step is simply uploaded whole by three, and let go). `ThreeRenderer` keeps the standing building under its collapse cloud meanwhile, as it
 * already did for a ruin whose textures were still encoded.
 *
 * What a step calls is the `TileUploader`: the legacy `WebGLRenderer` itself, or a node boot's own (`../backend/node-tile-upload.ts`,
 * GH-3302), because `WebGPURenderer.copyTextureToTexture` would send the whole source first.
 */
import * as THREE from 'three';

/** One tile's edge, in texels: the size read on Metal (about 3 ms a tile of an sRGB 2048; 1024 was 7.5, 256 was 2.4). */
export const UPLOAD_TILE_SIZE = 512;

/** The two calls the queue makes. `THREE.WebGLRenderer` has both; a node boot hands its own (`RenderBackend.tiles`). */
export interface TileUploader {
  initTexture(texture: THREE.Texture): void;
  copyTextureToTexture(src: THREE.Texture, dst: THREE.Texture, srcRegion?: THREE.Box2 | null, dstPosition?: THREE.Vector2 | null): void;
}

export interface UploadTile {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** `width` x `height` cut into tiles of at most `tile` a side, row by row; the edge tiles take what is left. */
export function tilesOf(width: number, height: number, tile: number): UploadTile[] {
  const out: UploadTile[] = [];
  for (let y = 0; y < height; y += tile) {
    for (let x = 0; x < width; x += tile) out.push({ x, y, w: Math.min(tile, width - x), h: Math.min(tile, height - y) });
  }
  return out;
}

interface Job {
  readonly texture: THREE.Texture;
  /** A texture of its own over the same bitmap, never uploaded: what three copies FROM. */
  readonly src: THREE.Texture;
  readonly tiles: readonly UploadTile[];
  /** -1 until the allocation is done, then the next tile's index. */
  next: number;
  /** The texture's own after-upload hook, set aside from the allocation to the last tile. */
  hook: THREE.Texture['onUpdate'];
  readonly onDispose: () => void;
}

function sizeOf(image: unknown): { width: number; height: number } | null {
  const i = image as { width?: unknown; height?: unknown } | null | undefined;
  if (i === null || i === undefined || typeof i.width !== 'number' || typeof i.height !== 'number') return null;
  return { width: i.width, height: i.height };
}

export class TiledUploads {
  /** In queue order: a `Map` keeps insertion order, and `first` re-inserts. */
  private jobs = new Map<THREE.Texture, Job>();

  constructor(private readonly tile: number = UPLOAD_TILE_SIZE) {}

  get size(): number {
    return this.jobs.size;
  }

  has(texture: THREE.Texture): boolean {
    return this.jobs.has(texture);
  }

  /** Whether a queued picture has had its allocation: from then on only this queue can make it whole. */
  started(texture: THREE.Texture): boolean {
    const job = this.jobs.get(texture);
    return job !== undefined && job.next !== -1;
  }

  /**
   * Queue a decoded, never-uploaded picture. False, and nothing touched, when it is not worth cutting (one tile or less) or
   * cannot be cut this way (flipped rows, a data, compressed or render-target texture, its own mipmaps, no picture): three
   * then uploads it whole at its first draw, as before.
   */
  add(texture: THREE.Texture): boolean {
    if (this.jobs.has(texture)) return true;
    const t = texture as THREE.Texture & { isDataTexture?: boolean; isCompressedTexture?: boolean; isRenderTargetTexture?: boolean };
    if (t.flipY || t.isDataTexture === true || t.isCompressedTexture === true || t.isRenderTargetTexture === true) return false;
    if (texture.mipmaps !== undefined && texture.mipmaps.length > 0) return false;
    const size = sizeOf(texture.image);
    if (size === null || size.width * size.height <= this.tile * this.tile) return false;
    const src = new THREE.Texture(texture.image as HTMLImageElement);
    const job: Job = {
      texture,
      src,
      tiles: tilesOf(size.width, size.height, this.tile),
      next: -1,
      hook: null,
      onDispose: () => this.forget(job),
    };
    texture.addEventListener('dispose', job.onDispose);
    this.jobs.set(texture, job);
    return true;
  }

  /** Move these to the front of the queue, in the order given: a dead building is waiting for them. */
  first(textures: Iterable<THREE.Texture>): void {
    const front = [...textures].map((t) => this.jobs.get(t)).filter((j): j is Job => j !== undefined);
    if (front.length === 0) return;
    const rest = [...this.jobs.values()].filter((j) => !front.includes(j));
    this.jobs = new Map([...front, ...rest].map((j) => [j.texture, j]));
  }

  /**
   * One frame's work: `budget` steps (an allocation or a tile each), first come first served. Returns the textures that are
   * whole after it; only those may be drawn.
   */
  step(renderer: TileUploader, budget = 1): THREE.Texture[] {
    const done: THREE.Texture[] = [];
    for (let left = budget; left > 0 && this.jobs.size > 0; left--) {
      const job = this.jobs.values().next().value as Job;
      if (this.advance(renderer, job)) done.push(job.texture);
    }
    return done;
  }

  /**
   * What a caller cannot wait for, finished in this call (every queued texture when none is named). A picture that has
   * started gets its remaining tiles now; one that has not is handed back to three untouched, which uploads it whole at its
   * first draw. Returns every texture it settled: all of them may be drawn.
   */
  finish(renderer: TileUploader, textures?: Iterable<THREE.Texture>): THREE.Texture[] {
    const jobs = textures === undefined ? [...this.jobs.values()] : [...textures].map((t) => this.jobs.get(t)).filter((j): j is Job => j !== undefined);
    const done: THREE.Texture[] = [];
    for (const job of jobs) {
      if (job.next === -1) this.forget(job);
      else while (this.jobs.has(job.texture) && !this.advance(renderer, job));
      done.push(job.texture);
    }
    return done;
  }

  /** Take a picture out of the queue and give it back to three: a started one is marked for a whole upload at its next draw. */
  drop(texture: THREE.Texture): void {
    const job = this.jobs.get(texture);
    if (job === undefined) return;
    const started = job.next !== -1;
    this.forget(job);
    if (started) texture.needsUpdate = true;
  }

  /** Give every picture back to three (`drop`): the graphics context was lost, so what was allocated is gone. */
  dropAll(): void {
    for (const texture of [...this.jobs.keys()]) this.drop(texture);
  }

  /** Forget everything, touching no texture's GPU state (the renderer is going away). */
  clear(): void {
    for (const job of [...this.jobs.values()]) this.forget(job);
  }

  private forget(job: Job): void {
    if (!this.jobs.delete(job.texture)) return;
    job.texture.removeEventListener('dispose', job.onDispose);
    if (job.next !== -1) job.texture.onUpdate = job.hook;
  }

  /** One step of one job. True when the texture is settled (whole, or handed back to three after a failure). */
  private advance(renderer: TileUploader, job: Job): boolean {
    const { texture } = job;
    try {
      if (job.next === -1) {
        // Something drew it while it waited, so three uploaded it whole and its hook closed the bitmap (a closed bitmap is
        // 0 x 0). It is on the graphics card already; there is nothing left to copy from.
        const size = sizeOf(texture.image);
        if (size === null || size.width === 0 || size.height === 0) {
          this.forget(job);
          return true;
        }
        job.hook = texture.onUpdate;
        texture.onUpdate = null;
        job.next = 0;
        if (texture.version === 0) texture.needsUpdate = true;
        texture.source.dataReady = false;
        try {
          renderer.initTexture(texture);
        } finally {
          texture.source.dataReady = true;
        }
        return false;
      }
      const tile = job.tiles[job.next];
      const last = job.next === job.tiles.length - 1;
      const mipmaps = texture.generateMipmaps;
      if (!last) texture.generateMipmaps = false;
      try {
        renderer.copyTextureToTexture(job.src, texture, REGION.set(MIN.set(tile.x, tile.y), MAX.set(tile.x + tile.w, tile.y + tile.h)), AT.set(tile.x, tile.y));
      } finally {
        texture.generateMipmaps = mipmaps;
      }
      job.next++;
      if (!last) return false;
      this.forget(job);
      texture.onUpdate?.(texture);
      return true;
    } catch (err) {
      console.error(`[render] the tiled upload of "${texture.name || texture.uuid}" failed; three uploads it whole:`, err);
      this.drop(texture);
      return true;
    }
  }
}

const MIN = new THREE.Vector2();
const MAX = new THREE.Vector2();
const REGION = new THREE.Box2();
const AT = new THREE.Vector2();
