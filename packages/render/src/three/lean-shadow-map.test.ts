import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { FakeWebGL2RenderingContext, fakeCanvas, makeFakeGl } from './fake-gl';
import { createSceneLights, leanShadowMap } from './lighting';

// GH-3173. The renderer is three's REAL WebGLRenderer on `fake-gl.ts`, so what it builds for a sun with no map is three's own.
function frame(lean: boolean, type: THREE.ShadowMapType = THREE.PCFShadowMap): { map: THREE.WebGLRenderTarget; given: unknown } {
  (globalThis as unknown as Record<string, unknown>).WebGL2RenderingContext = FakeWebGL2RenderingContext;
  const r = new THREE.WebGLRenderer({ canvas: fakeCanvas(640, 480), context: makeFakeGl().gl });
  r.shadowMap.enabled = true;
  r.shadowMap.type = type;
  const { sun } = createSceneLights(48, 48, 2048);
  if (lean) leanShadowMap(sun, r);
  const given = sun.shadow.map;
  const scene = new THREE.Scene();
  const box = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial());
  box.position.set(24, 0, 24);
  box.castShadow = box.receiveShadow = true;
  scene.add(sun, sun.target, box);
  const cam = new THREE.OrthographicCamera(-30, 30, 30, -30, 0.1, 200);
  cam.position.set(24, 100, 24);
  cam.lookAt(24, 0, 24);
  r.render(scene, cam);
  return { map: sun.shadow.map as THREE.WebGLRenderTarget, given };
}
const depthOf = (t: THREE.WebGLRenderTarget): Record<string, unknown> => {
  const d = t.depthTexture as THREE.DepthTexture;
  const { name, format, type, compareFunction, minFilter, magFilter, wrapS, wrapT, generateMipmaps, flipY, internalFormat, colorSpace } = d;
  const { width, height } = d.image as { width: number; height: number };
  return { name, format, type, compareFunction, minFilter, magFilter, wrapS, wrapT, generateMipmaps, flipY, internalFormat, colorSpace, width, height };
};

describe('GH-3173: the sun\'s shadow target', () => {
  it('has the depth texture three builds, field for field, under a colour picture of one byte a texel', () => {
    const own = frame(false).map;
    const lean = frame(true).map;
    expect(own.depthTexture).not.toBeNull();
    expect(depthOf(lean)).toEqual(depthOf(own));
    expect([lean.width, lean.height, lean.depthBuffer, lean.stencilBuffer, lean.samples]).toEqual([own.width, own.height, own.depthBuffer, own.stencilBuffer, own.samples]);
    expect([own.texture.format, own.texture.type]).toEqual([THREE.RGBAFormat, THREE.UnsignedByteType]);
    expect([lean.texture.format, lean.texture.type]).toEqual([THREE.RedFormat, THREE.UnsignedByteType]);
  });

  it('is the one three goes on drawing into', () => {
    const { map, given } = frame(true);
    expect(given).not.toBeNull();
    expect(map).toBe(given);
  });

  it('leaves a renderer with another shadow type alone: that type may read the colour', () => {
    expect(frame(true, THREE.VSMShadowMap).given).toBeNull();
  });
});
