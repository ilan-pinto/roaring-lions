import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FAR_SHADOW_ZOOM, FAR_SHADOW_ZOOM_NEAR, followFarShadow, nextFarShadow, setFarShadow } from './far-shadow';

/** A figure like the ramp-built ones: two casting body meshes, one casting kit part, and a non-casting silhouette outline. */
function figure(): { root: THREE.Group; casters: THREE.Mesh[]; silhouette: THREE.Mesh } {
  const root = new THREE.Group();
  const mk = (cast: boolean): THREE.Mesh => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    m.castShadow = cast;
    return m;
  };
  const casters = [mk(true), mk(true), mk(true)];
  const silhouette = mk(false);
  const nested = new THREE.Group();
  nested.add(casters[2]);
  root.add(casters[0], casters[1], nested, silhouette);
  return { root, casters, silhouette };
}

describe('GH-2067: nextFarShadow, the zoom switch with hysteresis', () => {
  it('goes far below FAR_SHADOW_ZOOM and comes back only at FAR_SHADOW_ZOOM_NEAR', () => {
    expect(nextFarShadow(false, 0.5)).toBe(true);
    expect(nextFarShadow(false, FAR_SHADOW_ZOOM - 0.001)).toBe(true);
    expect(nextFarShadow(false, FAR_SHADOW_ZOOM)).toBe(false);
    // Held far through the band, so a zoom hovering at the threshold does not flip every frame.
    expect(nextFarShadow(true, FAR_SHADOW_ZOOM)).toBe(true);
    expect(nextFarShadow(true, FAR_SHADOW_ZOOM_NEAR - 0.001)).toBe(true);
    expect(nextFarShadow(true, FAR_SHADOW_ZOOM_NEAR)).toBe(false);
  });
  it('play zoom (1 and above) is never far, from either state', () => {
    for (const z of [1, 1.5, 2.5]) {
      expect(nextFarShadow(false, z)).toBe(false);
      expect(nextFarShadow(true, z)).toBe(false);
    }
  });
  it('the band is real: the switch-off sits strictly below the switch-on (a hysteresis that is zero wide cannot hold)', () => {
    expect(FAR_SHADOW_ZOOM).toBeLessThan(FAR_SHADOW_ZOOM_NEAR);
    expect(FAR_SHADOW_ZOOM_NEAR).toBeLessThan(1);
  });
});

describe('GH-2067: setFarShadow', () => {
  it('far takes every casting mesh out of the shadow pass, nested ones included, and near puts back exactly those', () => {
    const { root, casters, silhouette } = figure();
    expect(setFarShadow(root, true)).toBe(3);
    expect(casters.map((m) => m.castShadow)).toEqual([false, false, false]);
    expect(setFarShadow(root, false)).toBe(3);
    expect(casters.map((m) => m.castShadow)).toEqual([true, true, true]);
    // The silhouette never cast and coming back never turns it on.
    expect(silhouette.castShadow).toBe(false);
  });
  it('a mesh that was not casting stays off through a far and a near (no outline starts casting)', () => {
    const { root, silhouette } = figure();
    setFarShadow(root, true);
    setFarShadow(root, false);
    expect(silhouette.castShadow).toBe(false);
  });
  it('is idempotent: the second call in the same state touches nothing, and a never-far root asked for near touches nothing', () => {
    const { root, casters } = figure();
    expect(setFarShadow(root, false)).toBe(0);
    expect(casters.every((m) => m.castShadow)).toBe(true);
    expect(setFarShadow(root, true)).toBe(3);
    expect(setFarShadow(root, true)).toBe(0);
    expect(setFarShadow(root, false)).toBe(3);
    expect(setFarShadow(root, false)).toBe(0);
  });
  it('a mesh turned off by something else while far is not turned on by coming back', () => {
    const { root, casters } = figure();
    setFarShadow(root, true);
    // Another system never owned this mesh's flag: it had been off before the far state (it is not marked), so near leaves it.
    const stranger = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial());
    stranger.castShadow = false;
    root.add(stranger);
    setFarShadow(root, false);
    expect(stranger.castShadow).toBe(false);
    expect(casters.every((m) => m.castShadow)).toBe(true);
  });
  it('counts what the shadow pass would draw: a figure of N casters submits N shadow draws near and 0 far', () => {
    const { root } = figure();
    const drawn = (): number => {
      let n = 0;
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.castShadow) n++;
      });
      return n;
    };
    expect(drawn()).toBe(3);
    setFarShadow(root, true);
    expect(drawn()).toBe(0);
    setFarShadow(root, false);
    expect(drawn()).toBe(3);
  });
});

describe('GH-2067: followFarShadow, the dead follow the state', () => {
  it('leaves a root the cut never saw (a vehicle wreck) casting, far or near', () => {
    const { root, casters } = figure();
    expect(followFarShadow(root, true)).toBe(0);
    expect(casters.every((m) => m.castShadow)).toBe(true);
  });
  it('knows a figure that was only ever near (marked without a walk) and takes it far, then back', () => {
    const { root, casters } = figure();
    expect(setFarShadow(root, false)).toBe(0);
    expect(followFarShadow(root, true)).toBe(3);
    expect(casters.every((m) => !m.castShadow)).toBe(true);
    expect(followFarShadow(root, false)).toBe(3);
    expect(casters.every((m) => m.castShadow)).toBe(true);
  });
});
