/**
 * GH-3302: the node renderer's half of the tiled upload (`../units/tiled-upload.ts`). The queue is the legacy renderer's own, with its
 * order, its hook and its fallbacks; what differs is how one tile reaches the graphics card.
 *
 * Why not three's own `WebGPURenderer.copyTextureToTexture`, which the queue calls on `WebGLRenderer`: it runs `updateTexture` on the
 * SOURCE first. On WebGPU that is the whole picture sent in one frame (the pause this exists to remove), and for a source three has
 * never seen, on either backend, it registers a 1 x 1 default texture and copies from that. So a tile is written here:
 *
 *  - **WebGPU:** `queue.copyExternalImageToTexture` straight from the bitmap, with an origin on both sides, into the texture three
 *    allocated. The same call three makes for the whole picture, with the same colour space and premultiply, so the texels are the
 *    same; the last tile then asks three for the mipmaps.
 *  - **three's WebGL2 backend:** the BACKEND's `copyTextureToTexture`, which for a source it has never seen is `texSubImage2D` with the
 *    unpack offsets, exactly the legacy path.
 *
 * The allocation is `renderer.initTexture` with `source.dataReady` false, as on legacy (`Textures.updateTexture` honours it).
 *
 * Reads two of three's internals, named in the two `Like` types and pinned by `node-tile-upload.test.ts` against the installed three.
 */
import type * as THREE from 'three';
import type { TileUploader } from '../units/tiled-upload';

/** `WebGPUBackend`, the parts read here. */
export interface GpuTileBackendLike {
  readonly isWebGPUBackend?: true;
  readonly device: {
    readonly queue: {
      copyExternalImageToTexture(source: unknown, destination: unknown, size: unknown): void;
    };
  };
  get(texture: THREE.Texture): { readonly texture?: unknown };
  generateMipmaps(texture: THREE.Texture): void;
}

/** `WebGLBackend` (three's fallback), the part read here. */
export interface GlTileBackendLike {
  copyTextureToTexture(src: THREE.Texture, dst: THREE.Texture, srcRegion?: THREE.Box2 | null, dstPosition?: THREE.Vector2 | null): void;
}

export interface TileRendererLike {
  initTexture(texture: THREE.Texture): void;
}

/** The tile uploader of a WebGPU boot. */
export function gpuTileUploader(renderer: TileRendererLike, backend: GpuTileBackendLike): TileUploader {
  return {
    initTexture: (t) => renderer.initTexture(t),
    copyTextureToTexture: (src, dst, region, at) => {
      if (region === null || region === undefined || at === null || at === undefined) throw new Error('gpuTileUploader: a tile needs its region and its place');
      const gpu = backend.get(dst).texture;
      if (gpu === undefined) throw new Error('gpuTileUploader: the texture was never allocated');
      backend.device.queue.copyExternalImageToTexture(
        { source: src.image, origin: { x: region.min.x, y: region.min.y }, flipY: false },
        // The two fields three sets for a whole picture (`_copyImageToTexture`): sRGB, and the texture's own premultiply.
        { texture: gpu, mipLevel: 0, origin: { x: at.x, y: at.y, z: 0 }, colorSpace: 'srgb', premultipliedAlpha: dst.premultiplyAlpha },
        { width: region.max.x - region.min.x, height: region.max.y - region.min.y, depthOrArrayLayers: 1 }
      );
      // The queue switches `generateMipmaps` off around every tile but the last (as three's own copy reads it).
      if (dst.generateMipmaps) backend.generateMipmaps(dst);
    },
  };
}

/** The tile uploader of a boot on three's WebGL2 backend: the backend's own copy, past the renderer's `updateTexture` of the source. */
export function glTileUploader(renderer: TileRendererLike, backend: GlTileBackendLike): TileUploader {
  return {
    initTexture: (t) => renderer.initTexture(t),
    copyTextureToTexture: (src, dst, region, at) => backend.copyTextureToTexture(src, dst, region ?? null, at ?? null),
  };
}
