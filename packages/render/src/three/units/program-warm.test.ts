import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { ProgramWarmer, programsSince, programWarmOn, shadowDepthStandIn, topProgramId } from './program-warm';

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

describe('ProgramWarmer.warm with a customDepthMaterial (GH-2217, the debris pool)', () => {
  /** A renderer whose `compile` records, per call, the camera and the side each mesh's material has at that moment. */
  function recorder() {
    const seen: { camera: string; sides: [string, THREE.Side, boolean][] }[] = [];
    let target: unknown = null;
    const r = {
      shadowMap: { type: THREE.PCFSoftShadowMap },
      info: { programs: [] as { id: number }[] },
      compile(root: THREE.Object3D, camera: THREE.Camera): void {
        const sides: [string, THREE.Side, boolean][] = [];
        root.traverse((o) => {
          const m = o as THREE.Mesh;
          if (m.isMesh) sides.push([(m.material as THREE.Material).name, (m.material as THREE.Material).side, (m.material as THREE.Material).visible]);
        });
        seen.push({ camera: camera.type, sides });
      },
      getRenderTarget: () => target,
      setRenderTarget: (t: unknown) => {
        target = t;
      },
    };
    return { r: r as unknown as THREE.WebGLRenderer, seen };
  }

  it('compiles the custom depth material with the side the shadow pass will draw it with, then puts it back', () => {
    const { r, seen } = recorder();
    const material = new THREE.MeshStandardMaterial({ name: 'colour', side: THREE.FrontSide });
    const custom = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    custom.name = 'custom-depth';
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), material);
    mesh.castShadow = true;
    mesh.customDepthMaterial = custom;
    const root = new THREE.Group();
    root.add(mesh);
    const w = new ProgramWarmer(r);
    w.warm('fx:test', root, new THREE.PerspectiveCamera(), new THREE.Scene());
    // Colour first from the view camera, then the custom depth material from the sun-like camera, flipped as getDepthMaterial does.
    expect(seen).toEqual([
      { camera: 'PerspectiveCamera', sides: [['colour', THREE.FrontSide, true]] },
      { camera: 'OrthographicCamera', sides: [['custom-depth', THREE.BackSide, true]] },
    ]);
    expect(mesh.material).toBe(material);
    expect(custom.side).toBe(THREE.FrontSide);
    expect(w.byKey.get('fx:test')).toEqual({ programs: 0, ms: expect.any(Number) });
    w.dispose();
  });
});

describe("programsSince (GH-2217): the programs one renderer compiled, whatever the page's others did", () => {
  it("counts this renderer's newer programs, not the id gap the page's other renderers left", () => {
    const programs: { id: number }[] = [];
    const r = { info: { programs } } as unknown as THREE.WebGLRenderer;
    expect(topProgramId(r)).toBe(-1);
    const top = topProgramId(r);
    // Ids 0-59 went to another renderer on the page; this one then compiles four.
    programs.push({ id: 60 }, { id: 61 }, { id: 62 }, { id: 63 });
    expect(programsSince(r, top)).toBe(4);
    const top2 = topProgramId(r);
    expect(top2).toBe(63);
    programs.push({ id: 70 });
    expect(programsSince(r, top2)).toBe(1);
  });
});
