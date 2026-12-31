/**
 * GH-3302: the node backend offers its tiled upload. `ThreeRenderer` asks for `RenderBackend.tiles` and quietly sends every picture
 * whole without it, so nothing else notices when it is gone. The real `createNodeBackend` runs here; only the renderer under it is a
 * stand-in, because the real one needs a graphics device.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { AO_MATHS, BLOOM_MATHS, READBACK_MATHS } from '../output-maths';
import { MATERIAL_MATHS } from '../material-maths';
import { TiledUploads } from '../units/tiled-upload';
import { createNodeBackend } from './node-backend';

const made = vi.hoisted(() => ({ sent: [] as string[], renderer: null as { _isDeviceLost: boolean } | null }));

vi.mock('three/webgpu', async (importOriginal) => {
  const actual = await importOriginal<typeof import('three/webgpu')>();
  class StandIn {
    _isDeviceLost = false;
    _attributes = { update: () => {}, delete: () => {} };
    _nodes = { needsRefresh: () => false, nodeFrame: {} };
    backend: Record<string, unknown>;
    debug = {};
    shadowMap = {};
    info = { render: {} };
    domElement = { remove: () => {} };
    constructor(params: { forceWebGL: boolean }) {
      made.renderer = this;
      this.backend = params.forceWebGL
        ? { isWebGLBackend: true, copyTextureToTexture: () => void made.sent.push('webgl2 tile') }
        : {
            isWebGPUBackend: true,
            device: { queue: { copyExternalImageToTexture: () => void made.sent.push('webgpu tile') } },
            get: () => ({ texture: {} }),
            generateMipmaps: () => void made.sent.push('mipmaps'),
          };
    }
    async init(): Promise<void> {}
    initTexture(): void {
      made.sent.push('init');
    }
    copyTextureToTexture(): void {
      made.sent.push("three's own copy"); // sends the whole picture first
    }
    render(): void {}
    setClearColor(): void {}
    getRenderTarget(): null {
      return null;
    }
    hasFeature(): boolean {
      return false;
    }
    dispose(): void {}
  }
  return { ...actual, WebGPURenderer: StandIn };
});

afterEach(() => void (made.sent.length = 0));

describe('the node backend offers its tiled upload', () => {
  it.each([
    [false, ['init', 'webgpu tile', 'webgpu tile', 'webgpu tile', 'webgpu tile', 'mipmaps']],
    [true, ['init', 'webgl2 tile', 'webgl2 tile', 'webgl2 tile', 'webgl2 tile']],
  ])('forceWebGL %s: a picture goes up in tiles through this backend, and not at all once the device is lost', async (forceWebGL, sent) => {
    const out = await createNodeBackend({
      background: '#000000', adapter: 'spec', forceWebGL, bloomMaths: BLOOM_MATHS, aoMaths: AO_MATHS, readbackMaths: READBACK_MATHS, materialMaths: MATERIAL_MATHS,
    });
    if (!('backend' in out)) throw new Error(out.reason);
    const to = out.backend.tiles?.() ?? null;
    if (to === null) throw new Error('the node backend offers no tiles: every picture goes up whole');
    const texture = new THREE.Texture({ width: 1024, height: 1024 } as unknown as HTMLImageElement);
    texture.flipY = false;
    const queue = new TiledUploads();
    queue.add(texture);
    while (queue.size > 0) queue.step(to);
    expect(made.sent).toEqual(sent);

    if (made.renderer !== null) made.renderer._isDeviceLost = true;
    expect(out.backend.tiles?.()).toBeNull();
  });
});
