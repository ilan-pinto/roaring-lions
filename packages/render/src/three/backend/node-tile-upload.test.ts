// GH-3302: how one tile reaches the graphics card on a node boot. The picture itself, read back and compared on a real WebGPU device and
// on three's WebGL2 backend, is `tools/src/perf/tiled-upload-probe.ts --three --arm=webgpu|webgl2`; here, the calls and three's internals.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { TiledUploads } from '../units/tiled-upload';
import { glTileUploader, gpuTileUploader } from './node-tile-upload';

function picture(size = 1024): { texture: THREE.Texture; closed: () => number } {
  let closed = 0;
  const bitmap = { width: size, height: size, close: () => void closed++ };
  const texture = new THREE.Texture(bitmap as unknown as HTMLImageElement);
  texture.flipY = false;
  texture.onUpdate = () => bitmap.close();
  return { texture, closed: () => closed };
}

interface Copy {
  source: { source: unknown; origin: { x: number; y: number }; flipY: boolean };
  dest: { texture: unknown; mipLevel: number; origin: { x: number; y: number; z: number }; colorSpace: string; premultipliedAlpha: boolean };
  size: { width: number; height: number };
}

function gpuRig() {
  const copies: Copy[] = [];
  const order: string[] = [];
  const handle = { label: 'gpu texture' };
  const allocated = new Set<THREE.Texture>();
  const sentWhole: boolean[] = [];
  const renderer = {
    // `Textures.updateTexture`: it sends the picture unless `dataReady` is false.
    initTexture: (t: THREE.Texture) => {
      order.push('init');
      sentWhole.push(t.source.dataReady === true);
      allocated.add(t);
    },
    copyTextureToTexture: vi.fn(),
  };
  const backend = {
    isWebGPUBackend: true as const,
    device: {
      queue: {
        copyExternalImageToTexture: (source: unknown, dest: unknown, size: unknown) => {
          order.push('tile');
          copies.push({ source, dest, size } as Copy);
        },
      },
    },
    get: (t: THREE.Texture) => (allocated.has(t) ? { texture: handle } : {}),
    generateMipmaps: () => void order.push('mipmaps'),
  };
  return { copies, order, handle, renderer, backend, sentWhole };
}

describe('a tile on WebGPU', () => {
  it('goes straight from the bitmap to its own place, and the mipmaps are built once, after the last', () => {
    const { copies, order, handle, renderer, backend, sentWhole } = gpuRig();
    const { texture, closed } = picture(1024);
    const q = new TiledUploads();
    expect(q.add(texture)).toBe(true);
    const to = gpuTileUploader(renderer, backend);
    for (let i = 0; i < 4; i++) {
      expect(q.step(to), `step ${i + 1} hands nothing back`).toEqual([]);
      expect(closed()).toBe(0);
    }
    expect(q.step(to)).toEqual([texture]);
    expect(order).toEqual(['init', 'tile', 'tile', 'tile', 'tile', 'mipmaps']);
    expect(sentWhole, 'the allocation sends no picture').toEqual([false]);
    expect(copies.map((c) => [c.source.origin.x, c.source.origin.y])).toEqual([[0, 0], [512, 0], [0, 512], [512, 512]]);
    expect(copies.map((c) => [c.dest.origin.x, c.dest.origin.y, c.dest.origin.z])).toEqual([[0, 0, 0], [512, 0, 0], [0, 512, 0], [512, 512, 0]]);
    for (const c of copies) {
      expect(c.source.source).toBe(texture.image);
      expect(c.dest.texture).toBe(handle);
      expect(c.size).toMatchObject({ width: 512, height: 512 });
      expect([c.source.flipY, c.dest.mipLevel, c.dest.colorSpace, c.dest.premultipliedAlpha]).toEqual([false, 0, 'srgb', false]);
    }
    expect(closed(), 'the bitmap is closed once, after the last tile').toBe(1);
    expect(renderer.copyTextureToTexture, "three's own copy would send the whole source first").not.toHaveBeenCalled();
  });

  it('a texture three never allocated is refused, and the queue hands it back to three to send whole', () => {
    const { renderer, backend } = gpuRig();
    const { texture } = picture();
    const q = new TiledUploads();
    q.add(texture);
    const to = gpuTileUploader({ ...renderer, initTexture: () => {} }, backend);
    q.step(to);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const version = texture.version;
    expect(q.step(to)).toEqual([texture]);
    expect(String(error.mock.calls[0]?.[1])).toMatch(/never allocated/);
    error.mockRestore();
    expect([q.size, texture.version]).toEqual([0, version + 1]);
  });
});

describe("a tile on three's WebGL2 backend", () => {
  it("goes through the backend's own copy, never the renderer's", () => {
    const renderer = { initTexture: vi.fn(), copyTextureToTexture: vi.fn() };
    const backend = { copyTextureToTexture: vi.fn() };
    const { texture } = picture();
    const q = new TiledUploads();
    q.add(texture);
    const to = glTileUploader(renderer, backend);
    while (q.size > 0) q.step(to);
    expect(renderer.initTexture).toHaveBeenCalledTimes(1);
    expect(backend.copyTextureToTexture).toHaveBeenCalledTimes(4);
    expect(renderer.copyTextureToTexture).not.toHaveBeenCalled();
  });
});

// The internals this reads, in the installed three: an upgrade that moves one is red here, not a black ruin.
describe("three's own side", () => {
  const src = (p: string): string => readFileSync(path.join(path.dirname(createRequire(import.meta.url).resolve('three')), '../src/renderers', p), 'utf8');
  it('the allocation honours dataReady, and the renderer\'s copy uploads its source first', () => {
    expect(src('common/Textures.js')).toContain('if ( texture.source.dataReady === true ) backend.updateTexture( texture, options );');
    expect(src('common/Renderer.js')).toMatch(/copyTextureToTexture\([^)]*\) \{\s+this\._textures\.updateTexture\( srcTexture \);/);
    expect(src('common/Renderer.js')).toContain('this._isDeviceLost = false;');
  });
  it('WebGPU: the GPU texture is `backend.get( texture ).texture`, sent as sRGB with the texture\'s own premultiply', () => {
    expect(src('webgpu/utils/WebGPUTextureUtils.js')).toContain('textureData.texture = backend.device.createTexture( textureDescriptorGPU );');
    expect(src('webgpu/utils/WebGPUTextureUtils.js')).toContain('_copyExternalImageDestInfo.premultipliedAlpha = premultiplyAlpha;');
    expect(src('webgpu/descriptors/GPUCopyExternalImageDestInfo.js')).toContain("this.colorSpace = 'srgb';");
  });
  it('WebGL2: a source the backend has never seen is sent from its bitmap, not from a framebuffer', () => {
    expect(src('webgl-fallback/utils/WebGLTextureUtils.js')).toContain('} else if ( srcLevel !== 0 || srcTexture.isRenderTargetTexture || backend.has( srcTexture ) ) {');
  });
});
