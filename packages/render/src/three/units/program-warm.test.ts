import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { programWarmOn, shadowDepthStandIn } from './program-warm';

describe('shadowDepthStandIn (GH-2217): the depth material WebGLShadowMap.getDepthMaterial would draw with', () => {
  it('flips a single side, keeps a double side, and lets shadowSide win', () => {
    expect(shadowDepthStandIn(new THREE.MeshStandardMaterial({ side: THREE.FrontSide }), false).side).toBe(THREE.BackSide);
    expect(shadowDepthStandIn(new THREE.MeshStandardMaterial({ side: THREE.BackSide }), false).side).toBe(THREE.FrontSide);
    expect(shadowDepthStandIn(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }), false).side).toBe(THREE.DoubleSide);
    const pinned = new THREE.MeshStandardMaterial({ side: THREE.FrontSide });
    pinned.shadowSide = THREE.FrontSide;
    expect(shadowDepthStandIn(pinned, false).side).toBe(THREE.FrontSide);
  });

  it('keeps the side as is under VSM', () => {
    expect(shadowDepthStandIn(new THREE.MeshStandardMaterial({ side: THREE.FrontSide }), true).side).toBe(THREE.FrontSide);
  });

  it('carries the map (a textured wreck compiles a USE_MAP depth program) and the alpha test', () => {
    const map = new THREE.Texture();
    const d = shadowDepthStandIn(new THREE.MeshStandardMaterial({ map, alphaTest: 0.3 }), false);
    expect(d.map).toBe(map);
    expect(d.alphaTest).toBe(0.3);
    const coverage = new THREE.MeshStandardMaterial();
    coverage.alphaToCoverage = true;
    expect(shadowDepthStandIn(coverage, false).alphaTest).toBe(0.5);
    expect(shadowDepthStandIn(new THREE.MeshStandardMaterial(), false).map).toBeNull();
  });
});

describe('programWarmOn (GH-2217)', () => {
  it('is on unless the page set __rlProgramWarm to false', () => {
    const g = globalThis as { __rlProgramWarm?: unknown };
    expect(programWarmOn()).toBe(true);
    g.__rlProgramWarm = false;
    try {
      expect(programWarmOn()).toBe(false);
    } finally {
      delete g.__rlProgramWarm;
    }
    expect(programWarmOn()).toBe(true);
  });
});
