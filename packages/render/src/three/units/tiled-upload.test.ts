// GH-3146: a ruin's own 2048 base colour goes to the graphics card in tiles, a frame apart, and never in the frame that first
// draws it. These tests drive the queue against a recording renderer; what the GL calls cost and that they end with the same
// texture is the probe's business (`tools/src/perf/tiled-upload-probe.ts`, read on Metal).
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { TiledUploads, tilesOf, UPLOAD_TILE_SIZE, type TileUploader } from './tiled-upload';

interface Call {
  kind: 'init' | 'copy';
  dataReady: boolean;
  generateMipmaps: boolean;
  onUpdate: boolean;
  region?: [number, number, number, number];
  at?: [number, number];
  src?: THREE.Texture;
  dst: THREE.Texture;
}

function recorder(): { renderer: TileUploader; calls: Call[] } {
  const calls: Call[] = [];
  const state = (t: THREE.Texture): Pick<Call, 'dataReady' | 'generateMipmaps' | 'onUpdate' | 'dst'> => ({
    dataReady: t.source.dataReady,
    generateMipmaps: t.generateMipmaps,
    onUpdate: t.onUpdate !== null,
    dst: t,
  });
  return {
    calls,
    renderer: {
      initTexture: (t) => void calls.push({ kind: 'init', ...state(t) }),
      copyTextureToTexture: (src, dst, region, at) =>
        void calls.push({
          kind: 'copy',
          ...state(dst),
          src,
          region: region ? [region.min.x, region.min.y, region.max.x, region.max.y] : undefined,
          at: at ? [at.x, at.y] : undefined,
        }),
    },
  };
}

/** A decoded picture as the loader leaves it: marked for upload, with the after-upload hook that closes its bitmap. */
function picture(width: number, height: number): { texture: THREE.Texture; close: ReturnType<typeof vi.fn>; uploaded: ReturnType<typeof vi.fn> } {
  const close = vi.fn();
  const texture = new THREE.Texture({ width, height, close } as unknown as HTMLImageElement);
  texture.flipY = false;
  texture.needsUpdate = true;
  const uploaded = vi.fn(() => close());
  texture.onUpdate = uploaded;
  return { texture, close, uploaded };
}

describe('tilesOf', () => {
  it('cuts 2048 into 16 tiles of 512, row by row, covering every texel once', () => {
    const tiles = tilesOf(2048, 2048, 512);
    expect(tiles.length).toBe(16);
    expect(tiles.slice(0, 5)).toEqual([
      { x: 0, y: 0, w: 512, h: 512 },
      { x: 512, y: 0, w: 512, h: 512 },
      { x: 1024, y: 0, w: 512, h: 512 },
      { x: 1536, y: 0, w: 512, h: 512 },
      { x: 0, y: 512, w: 512, h: 512 },
    ]);
    expect(tiles.reduce((n, t) => n + t.w * t.h, 0)).toBe(4194304);
  });

  it('gives a picture that is not a multiple of the tile its smaller edge tiles', () => {
    expect(tilesOf(1100, 600, 512)).toEqual([
      { x: 0, y: 0, w: 512, h: 512 },
      { x: 512, y: 0, w: 512, h: 512 },
      { x: 1024, y: 0, w: 76, h: 512 },
      { x: 0, y: 512, w: 512, h: 88 },
      { x: 512, y: 512, w: 512, h: 88 },
      { x: 1024, y: 512, w: 76, h: 88 },
    ]);
  });
});

describe('TiledUploads', () => {
  it('is cut at 512: the size read on Metal', () => {
    expect(UPLOAD_TILE_SIZE).toBe(512);
  });

  it('allocates first with no data, then one tile a step, and builds the mipmaps with the last tile only', () => {
    const { renderer, calls } = recorder();
    const q = new TiledUploads();
    const { texture, close, uploaded } = picture(2048, 2048);
    expect(q.add(texture)).toBe(true);
    expect(calls.length).toBe(0); // nothing until a frame steps it

    expect(q.step(renderer)).toEqual([]);
    // The allocation: three's own initTexture, told the data is not ready, with the bitmap's closing hook out of the way.
    expect(calls).toEqual([{ kind: 'init', dataReady: false, generateMipmaps: true, onUpdate: false, dst: texture }]);
    expect(texture.source.dataReady).toBe(true);
    expect(close).not.toHaveBeenCalled();

    for (let i = 0; i < 15; i++) expect(q.step(renderer)).toEqual([]);
    expect(q.has(texture)).toBe(true);
    expect(close).not.toHaveBeenCalled();
    expect(q.step(renderer)).toEqual([texture]);
    expect(q.has(texture)).toBe(false);
    expect(q.size).toBe(0);

    const copies = calls.slice(1);
    expect(copies.length).toBe(16);
    expect(copies.map((c) => c.kind)).toEqual(Array(16).fill('copy'));
    // Each tile lands where it was cut from, and the 16 cover the picture.
    expect(copies.map((c) => c.region)).toEqual(tilesOf(2048, 2048, 512).map((t) => [t.x, t.y, t.x + t.w, t.y + t.h]));
    expect(copies.map((c) => c.at)).toEqual(tilesOf(2048, 2048, 512).map((t) => [t.x, t.y]));
    // three builds the mipmaps after every copy into a texture that wants them: only the last may.
    expect(copies.map((c) => c.generateMipmaps)).toEqual([...Array(15).fill(false), true]);
    expect(texture.generateMipmaps).toBe(true);
    // The source is a texture of its own over the same bitmap: three copies from a texture it has uploaded by a framebuffer.
    expect(new Set(copies.map((c) => c.src)).size).toBe(1);
    expect(copies[0].src).not.toBe(texture);
    expect(copies[0].src?.image).toBe(texture.image);
    expect(copies.every((c) => c.dst === texture)).toBe(true);
    // The loader's after-upload hook ran once, after the last tile, and is back in place.
    expect(uploaded).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(texture.onUpdate).toBe(uploaded);

    // Nothing more to do.
    expect(q.step(renderer)).toEqual([]);
    expect(calls.length).toBe(17);
  });

  it('does one step a frame however many pictures wait, first come first served; a budget of 4 does 4', () => {
    const { renderer, calls } = recorder();
    const q = new TiledUploads();
    const a = picture(1024, 1024).texture; // allocate + 4 tiles
    const b = picture(1024, 1024).texture;
    q.add(a);
    q.add(b);
    for (let i = 0; i < 4; i++) q.step(renderer);
    expect(calls.map((c) => c.dst)).toEqual([a, a, a, a]);
    expect(q.step(renderer)).toEqual([a]);
    expect(q.step(renderer, 4).length).toBe(0);
    expect(calls.slice(5).map((c) => c.dst)).toEqual([b, b, b, b]);
    expect(q.step(renderer, 4)).toEqual([b]);
    expect(calls.length).toBe(10);
  });

  it('moves a picture a dead building waits for to the front, behind nothing', () => {
    const { renderer, calls } = recorder();
    const q = new TiledUploads();
    const a = picture(1024, 1024).texture;
    const b = picture(1024, 1024).texture;
    q.add(a);
    q.add(b);
    q.step(renderer); // a allocated
    q.first([b]);
    q.step(renderer);
    expect(calls.map((c) => c.dst)).toEqual([a, b]);
  });

  it('refuses what is not worth cutting or cannot be cut, and leaves it untouched for three', () => {
    const q = new TiledUploads();
    const small = picture(512, 512);
    expect(q.add(small.texture)).toBe(false);
    const flipped = picture(2048, 2048).texture;
    flipped.flipY = true;
    expect(q.add(flipped)).toBe(false);
    const data = new THREE.DataTexture(new Uint8Array(4 * 1024 * 1024), 1024, 1024);
    data.flipY = false;
    expect(q.add(data)).toBe(false);
    const noImage = new THREE.Texture();
    expect(q.add(noImage)).toBe(false);
    const closed = picture(0, 0).texture;
    expect(q.add(closed)).toBe(false);
    expect(q.size).toBe(0);
    expect(small.texture.onUpdate).toBe(small.uploaded);
    // The same picture twice is one job.
    const once = picture(1024, 1024).texture;
    expect(q.add(once)).toBe(true);
    expect(q.add(once)).toBe(true);
    expect(q.size).toBe(1);
  });

  it('finishes what a caller cannot wait for in one call: the tiles that are left, mipmaps on the last', () => {
    const { renderer, calls } = recorder();
    const q = new TiledUploads();
    const a = picture(2048, 2048);
    const b = picture(2048, 2048);
    q.add(a.texture);
    q.add(b.texture);
    for (let i = 0; i < 6; i++) q.step(renderer); // a: allocated and 5 tiles
    expect(q.finish(renderer, [a.texture])).toEqual([a.texture]);
    expect(calls.filter((c) => c.dst === a.texture).length).toBe(17);
    expect(calls.at(-1)?.generateMipmaps).toBe(true);
    expect(a.close).toHaveBeenCalledTimes(1);
    expect(q.has(b.texture)).toBe(true);
    // One that never started is handed back to three whole: untouched, hook in place, to be uploaded by its first draw.
    expect(q.finish(renderer)).toEqual([b.texture]);
    expect(calls.filter((c) => c.dst === b.texture).length).toBe(0);
    expect(b.texture.onUpdate).toBe(b.uploaded);
    expect(b.close).not.toHaveBeenCalled();
    expect(q.size).toBe(0);
  });

  it('drops a started picture back to three: hook restored and marked for a whole upload', () => {
    const { renderer } = recorder();
    const q = new TiledUploads();
    const { texture, uploaded, close } = picture(2048, 2048);
    q.add(texture);
    q.step(renderer);
    q.step(renderer);
    const version = texture.version;
    q.drop(texture);
    expect(q.has(texture)).toBe(false);
    expect(texture.onUpdate).toBe(uploaded);
    expect(texture.generateMipmaps).toBe(true);
    expect(texture.version).toBe(version + 1);
    expect(close).not.toHaveBeenCalled();
  });

  it('forgets a picture disposed while it waits, and copies nothing more into it', () => {
    const { renderer, calls } = recorder();
    const q = new TiledUploads();
    const { texture, close } = picture(2048, 2048);
    q.add(texture);
    q.step(renderer);
    q.step(renderer);
    texture.dispose();
    expect(q.has(texture)).toBe(false);
    q.step(renderer);
    expect(calls.length).toBe(2);
    expect(close).not.toHaveBeenCalled();
  });

  it('puts the source back as ready when the allocation itself throws: three can still upload the picture', () => {
    const { texture, uploaded, close } = picture(2048, 2048);
    const queue = new TiledUploads();
    queue.add(texture);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const renderer: TileUploader = {
      initTexture: () => {
        throw new Error('out of memory');
      },
      copyTextureToTexture: () => {},
    };
    expect(queue.step(renderer)).toEqual([texture]);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
    // Red if `dataReady` stays false: three would allocate at the next draw and never send the data, and the ruin draws black.
    expect(texture.source.dataReady).toBe(true);
    expect(texture.onUpdate).toBe(uploaded);
    expect(close).not.toHaveBeenCalled();
    expect(queue.size).toBe(0);
  });

  it('says which pictures have started', () => {
    const { renderer } = recorder();
    const a = picture(2048, 2048).texture;
    const b = picture(2048, 2048).texture;
    const queue = new TiledUploads();
    queue.add(a);
    queue.add(b);
    expect([queue.started(a), queue.started(b)]).toEqual([false, false]);
    queue.step(renderer);
    expect([queue.started(a), queue.started(b), queue.started(new THREE.Texture())]).toEqual([true, false, false]);
  });

  it('lets go of a picture three uploaded itself before its first step: nothing is copied from a closed bitmap', () => {
    const { renderer, calls } = recorder();
    const queue = new TiledUploads();
    const close = vi.fn();
    const image = { width: 2048, height: 2048, close };
    const texture = new THREE.Texture(image as unknown as HTMLImageElement);
    texture.flipY = false;
    texture.needsUpdate = true;
    const uploaded = vi.fn(() => {
      image.width = 0; // what `ImageBitmap.close()` does
      image.height = 0;
    });
    texture.onUpdate = uploaded;
    expect(queue.add(texture)).toBe(true);
    // Something drew it while it waited: three uploaded it whole and ran the hook, which closed the bitmap.
    texture.onUpdate(texture);
    expect(queue.step(renderer)).toEqual([texture]);
    expect(calls.length).toBe(0);
    expect(queue.size).toBe(0);
    expect(uploaded).toHaveBeenCalledTimes(1);
    expect(texture.onUpdate).toBe(uploaded);
  });

  it('puts the texture back as it was when a renderer call throws, and gives the picture to three', () => {
    const q = new TiledUploads();
    const { texture, uploaded } = picture(2048, 2048);
    q.add(texture);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing: TileUploader = {
      initTexture: () => {},
      copyTextureToTexture: () => {
        throw new Error('lost context');
      },
    };
    q.step(failing);
    expect(q.step(failing)).toEqual([texture]);
    expect(texture.generateMipmaps).toBe(true);
    expect(texture.onUpdate).toBe(uploaded);
    expect(q.size).toBe(0);
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
});
