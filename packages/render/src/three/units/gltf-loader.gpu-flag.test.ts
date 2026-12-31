// GH-943 P0: `&gpu=auto|webgpu|webgl2` in the URL turns the load-time bitmap release OFF at module load, because the app
// starts loading GLBs before `ThreeRenderer.init` and WebGPU uploads a texture more than once (a closed bitmap draws black).
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';

/** Whether the bitmap of a picture the loader arms on this URL is closed after three uploads it. The wait for that upload is recorded either way. */
async function closedAfterUpload(search: string, pathname = '/'): Promise<boolean> {
  vi.resetModules();
  vi.stubGlobal('location', { search, pathname });
  const m = await import('./gltf-loader');
  let closed = false;
  const tex = new THREE.Texture({ width: 4, height: 4, close: () => void (closed = true) } as unknown as HTMLImageElement);
  expect(m.awaitsFirstUpload(tex)).toBe(false);
  m.releaseImageAfterUpload(tex);
  expect([m.awaitsFirstUpload(tex), closed]).toEqual([true, false]);
  tex.onUpdate?.(tex); // three's own after-upload callback
  m.releaseImageAfterUpload(tex); // armed once: a second load of the model does not make it wait again
  expect(m.awaitsFirstUpload(tex)).toBe(false);
  return closed;
}

describe('gltf-loader image release and the WebGPU flag', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('closes the bitmap on a normal URL', async () => {
    expect(await closedAfterUpload('?sandbox=wadi_halam_4')).toBe(true);
  });
  it.each(['webgpu', 'webgl2', 'auto'])('keeps the bitmap with &gpu=%s', async (v) => {
    expect(await closedAfterUpload(`?sandbox=wadi_halam_4&gpu=${v}`)).toBe(false);
  });
  it('keeps the bitmap on the /free-play/<map> path form too', async () => {
    expect(await closedAfterUpload('?gpu=webgpu', '/free-play/wadi_halam_4')).toBe(false);
  });
  it.each(['/mission/beit_sahwan_1', '/', '/free-play', '/campaign'])('closes the bitmap outside a sandbox: %s?gpu=webgpu (GH-943 T1)', async (p) => {
    expect(await closedAfterUpload('?gpu=webgpu', p)).toBe(true);
  });
  it('closes the bitmap for &gpu=legacy, so the shipping path is untouched', async () => {
    expect(await closedAfterUpload('?sandbox=wadi_halam_4&gpu=legacy')).toBe(true);
  });
});
