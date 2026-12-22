// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { withGroundPhoto } from './ground-photo';

beforeAll(() => {
  if (typeof globalThis.ImageData === 'undefined') {
    class ImageDataShim {
      constructor(public data: Uint8ClampedArray, public width: number, public height: number) {}
    }
    (globalThis as { ImageData?: unknown }).ImageData = ImageDataShim;
  }
});

/** 1 x 2, bottom row red, top row blue (GL order). */
const gl = (): ImageData => new ImageData(new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]), 1, 2);
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('withGroundPhoto', () => {
  it('legacy is SYNCHRONOUS: then has run before the call returns, rows flipped', () => {
    const then = vi.fn();
    withGroundPhoto({ backendInfo: () => ({ kind: 'legacy-gl' }), captureGroundAlbedo: gl, captureGroundAlbedoAsync: async () => gl() }, 210, () => false, then);
    expect(then).toHaveBeenCalledTimes(1);
    expect((then.mock.calls[0]?.[0] as ImageData).data[0]).toBe(0);
  });
  it('a node backend awaits the async photograph', async () => {
    const then = vi.fn();
    withGroundPhoto({ backendInfo: () => ({ kind: 'node-webgpu' }), captureGroundAlbedo: () => null, captureGroundAlbedoAsync: async () => gl() }, 210, () => false, then);
    expect(then).not.toHaveBeenCalled();
    await tick();
    expect(then).toHaveBeenCalledTimes(1);
    expect((then.mock.calls[0]?.[0] as ImageData).data[0]).toBe(0);
  });
  it('a screen disposed while the photograph flew writes nothing', async () => {
    const then = vi.fn();
    let disposed = false;
    withGroundPhoto({ backendInfo: () => ({ kind: 'node-webgpu' }), captureGroundAlbedoAsync: async () => gl() }, 210, () => disposed, then);
    disposed = true;
    await tick();
    expect(then).not.toHaveBeenCalled();
  });
  it('a failed photograph is a null, not a lost report', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const then = vi.fn();
    withGroundPhoto({ backendInfo: () => ({ kind: 'node-webgpu' }), captureGroundAlbedoAsync: () => Promise.reject(new Error('lost')) }, 210, () => false, then);
    await tick();
    expect(then).toHaveBeenCalledWith(null);
  });
});

// GH-2492: `.then(topDown, failed)` handed `failed` only the capture's own rejection. A throw inside topDown -- `new
// ImageData` on a zero-width or mis-sized readback throws in a browser -- became an unhandled rejection and `then` was
// never called, against this file's contract that a failure is a warning and a null. jsdom has no ImageData, so these
// install one that refuses a bad size the way the browser's does (IndexSizeError).
describe('withGroundPhoto, a readback the conversion refuses (GH-2492)', () => {
  class StrictImageData {
    readonly data: Uint8ClampedArray;
    readonly width: number;
    readonly height: number;
    constructor(data: Uint8ClampedArray, width: number, height: number) {
      if (width <= 0 || height <= 0 || data.length !== width * height * 4) {
        throw new DOMException('The source width is zero or not a number.', 'IndexSizeError');
      }
      this.data = data;
      this.width = width;
      this.height = height;
    }
  }
  const node = (shot: { data: Uint8ClampedArray; width: number; height: number }) => ({
    backendInfo: () => ({ kind: 'webgpu' }),
    captureGroundAlbedo: () => null,
    captureGroundAlbedoAsync: () => Promise.resolve(shot as unknown as ImageData),
  });

  it('a zero-width readback is one warning and then(null), and rejects nothing', async () => {
    vi.stubGlobal('ImageData', StrictImageData);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const then = vi.fn();
    try {
      withGroundPhoto(node({ data: new Uint8ClampedArray(4), width: 0, height: 1 }), 210, () => false, then);
      await tick();
      await tick();
    } finally {
      process.off('unhandledRejection', unhandled);
      vi.unstubAllGlobals();
    }
    const warned = [...warn.mock.calls];
    warn.mockRestore();
    expect(unhandled).not.toHaveBeenCalled();
    expect(then).toHaveBeenCalledTimes(1);
    expect(then).toHaveBeenCalledWith(null);
    expect(warned).toHaveLength(1);
    expect(warned[0]?.[1]).toBeInstanceOf(DOMException);
  });

  it('a good readback under the same strict ImageData still yields the photograph, rows flipped, with no warning', async () => {
    vi.stubGlobal('ImageData', StrictImageData);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const then = vi.fn();
    try {
      withGroundPhoto(node({ data: new Uint8ClampedArray([255, 0, 0, 255, 0, 0, 255, 255]), width: 1, height: 2 }), 210, () => false, then);
      await tick();
    } finally {
      vi.unstubAllGlobals();
    }
    const warned = [...warn.mock.calls];
    warn.mockRestore();
    expect(then).toHaveBeenCalledTimes(1);
    const photo = then.mock.calls[0]?.[0] as ImageData;
    expect([...photo.data]).toEqual([0, 0, 255, 255, 255, 0, 0, 255]);
    expect(warned).toEqual([]);
  });

  it('an async capture that answers null is a null with no warning, not a throw', async () => {
    vi.stubGlobal('ImageData', StrictImageData);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const then = vi.fn();
    try {
      withGroundPhoto({ backendInfo: () => ({ kind: 'node-webgpu' }), captureGroundAlbedoAsync: () => Promise.resolve(null) }, 210, () => false, then);
      await tick();
    } finally {
      vi.unstubAllGlobals();
    }
    const warned = [...warn.mock.calls];
    warn.mockRestore();
    expect(then).toHaveBeenCalledTimes(1);
    expect(then).toHaveBeenCalledWith(null);
    expect(warned).toEqual([]);
  });

  it('a screen disposed while a refused readback flew writes nothing, and still rejects nothing', async () => {
    vi.stubGlobal('ImageData', StrictImageData);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const then = vi.fn();
    try {
      withGroundPhoto(node({ data: new Uint8ClampedArray(8), width: 1, height: 1 }), 210, () => true, then);
      await tick();
      await tick();
    } finally {
      process.off('unhandledRejection', unhandled);
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
    expect(unhandled).not.toHaveBeenCalled();
    expect(then).not.toHaveBeenCalled();
  });
});
