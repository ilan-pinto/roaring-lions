/**
 * GH-1705 A1: every FX material writes its transmittance into the scene alpha, and keeps today's colour exactly.
 *
 * The oracle is a CPU model of the GL blend stage written from LITERALS: three r186's non-premultiplied `NormalBlending` is
 * `(SRC_ALPHA, ONE_MINUS_SRC_ALPHA, ONE, ONE_MINUS_SRC_ALPHA)` and `AdditiveBlending` is `(SRC_ALPHA, ONE, ONE, ONE)`
 * (`WebGLState.setBlending`). `CustomBlending` is read off the material's own fields, which is what the GPU does. Each material is
 * drawn over an opaque surface (alpha 1) at several source alphas:
 *  - its COLOUR must equal what today's blend made of it (`NormalBlending`, or `AdditiveBlending` for the two additive ones);
 *  - its ALPHA must be `1 - srcA` (translucent) or `1` (additive); two translucent layers stack to `(1 - a1)(1 - a2)`.
 *
 * Falsify (run red, then put back): drop `writeTransmittance` from any one factory (that row goes red on alpha); set
 * `blendDst` to `OneFactor` for `translucent` in `writeTransmittance` (every translucent row goes red on colour); set
 * `blendDstAlpha` to `OneMinusSrcAlphaFactor` for `additive` (the two additive rows go red on alpha); drop `'blendDstAlpha'`
 * from `RENDER_STATE_KEYS` (every node-twin row goes red).
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { opaqueAlpha, transmittanceKindOf, writeTransmittance, type FxAlphaKind } from './fx-transmittance';
import { createParticleMaterial, createTracerMaterial } from './units/fx';
import { createVfxMeshMaterial } from './units/vfx-mesh-material';
import { createSmokePlumeMaterial } from './units/smoke-plume';
import { createCollapseShroudMaterial } from './units/collapse-shroud';
import { SmokeMesh } from './smoke-mesh';
import { FlipbookFx } from './units/flipbook-fx';
import { RainBatch } from './units/rain-batch';
import { BeamBatch } from './units/beam-batch';
import { BlastRingPool } from './units/blast-ring';
import { SupportAircraftManager } from './units/support-aircraft';
import { adoptFx, maths, webgpuModules } from './units/fx-twin-test-kit';
import { fxTwinFactories } from './units/fx-twins.node';

type Rgba = readonly [number, number, number, number];

/** One blend factor, from its three constant, for a (src, dst) pair. Only the factors these materials can use. */
function factor(f: number, src: Rgba, dst: Rgba): number {
  switch (f) {
    case THREE.ZeroFactor:
      return 0;
    case THREE.OneFactor:
      return 1;
    case THREE.SrcAlphaFactor:
      return src[3];
    case THREE.OneMinusSrcAlphaFactor:
      return 1 - src[3];
    case THREE.DstAlphaFactor:
      return dst[3];
    default:
      throw new Error(`blend factor ${f} is not modelled`);
  }
}

/** The (colour src, colour dst, alpha src, alpha dst) factors the GPU uses for `m`. Literals for the built-in modes. */
function factorsOf(m: THREE.Material): [number, number, number, number] {
  expect(m.premultipliedAlpha, `${m.name}: the literal table is the non-premultiplied one`).toBe(false);
  if (m.blending === THREE.NormalBlending) return [THREE.SrcAlphaFactor, THREE.OneMinusSrcAlphaFactor, THREE.OneFactor, THREE.OneMinusSrcAlphaFactor];
  if (m.blending === THREE.AdditiveBlending) return [THREE.SrcAlphaFactor, THREE.OneFactor, THREE.OneFactor, THREE.OneFactor];
  if (m.blending === THREE.CustomBlending) {
    expect(m.blendEquation, `${m.name}: add`).toBe(THREE.AddEquation);
    expect(m.blendEquationAlpha ?? m.blendEquation, `${m.name}: add (alpha)`).toBe(THREE.AddEquation);
    return [m.blendSrc, m.blendDst, m.blendSrcAlpha ?? m.blendSrc, m.blendDstAlpha ?? m.blendDst];
  }
  throw new Error(`${m.name}: blending ${m.blending} is not modelled`);
}

function blend(m: THREE.Material, dst: Rgba, src: Rgba): Rgba {
  const [cs, cd, as, ad] = factorsOf(m);
  const c = (i: number): number => src[i] * factor(cs, src, dst) + dst[i] * factor(cd, src, dst);
  return [c(0), c(1), c(2), src[3] * factor(as, src, dst) + dst[3] * factor(ad, src, dst)];
}

/** Today's colour, from literals: normal `src*a + dst*(1-a)`, additive `dst + src*a`. */
function todaysColour(kind: FxAlphaKind, dst: Rgba, src: Rgba): [number, number, number] {
  const a = src[3];
  const c = (i: number): number => (kind === 'translucent' ? src[i] * a + dst[i] * (1 - a) : dst[i] + src[i] * a);
  return [c(0), c(1), c(2)];
}

const scene = new THREE.Scene();
const white = (): THREE.Color => new THREE.Color(1, 1, 1);
const flipbook = new FlipbookFx(4);
const rings = new BlastRingPool(white);
const glow = (new SupportAircraftManager(0xffaa33) as unknown as { glowMaterial: THREE.Material }).glowMaterial;

/** Every FX material A1 covers, built through its real factory or class. */
const FX: readonly (readonly [string, THREE.Material, FxAlphaKind])[] = [
  ['particle (depth-tested)', createParticleMaterial(true, false), 'translucent'],
  ['particle (hot core, above)', createParticleMaterial(false, true), 'translucent'],
  ['tracer', createTracerMaterial(), 'translucent'],
  ['vfx mesh', createVfxMeshMaterial(), 'translucent'],
  ['smoke plume', createSmokePlumeMaterial(), 'translucent'],
  ['collapse shroud', createCollapseShroudMaterial(), 'translucent'],
  ['smoke screen', new SmokeMesh(8, 8).mesh.material as THREE.Material, 'translucent'],
  ['flipbook smoke', flipbook.mesh.material as THREE.Material, 'translucent'],
  ['flipbook fire', flipbook.fireMesh.material as THREE.Material, 'translucent'],
  ['rain', new RainBatch(scene, { drops: 10, mapWidth: 24, mapHeight: 24 }).mesh.material as THREE.Material, 'translucent'],
  ['beam', new BeamBatch(scene).mesh.material as THREE.Material, 'translucent'],
  ['blast ring (normal)', rings.normal.mesh.material, 'translucent'],
  ['blast ring (additive)', rings.additive.mesh.material, 'additive'],
  ['support aircraft glow', glow, 'additive'],
];

const SURFACE: Rgba = [0.3, 0.4, 0.5, 1];
const ALPHAS = [0, 0.25, 0.62, 1];

describe('GH-1705 A1: the FX write transmittance and keep their colour', () => {
  it.each(FX)('%s', (_name, m, kind) => {
    expect(transmittanceKindOf(m)).toBe(kind);
    for (const a of ALPHAS) {
      const src: Rgba = [0.9, 0.6, 0.2, a];
      const out = blend(m, SURFACE, src);
      const want = todaysColour(kind, SURFACE, src);
      for (let i = 0; i < 3; i++) expect(out[i], `colour ${i} at srcA ${a}`).toBeCloseTo(want[i], 12);
      expect(out[3], `alpha at srcA ${a}`).toBeCloseTo(kind === 'translucent' ? 1 - a : 1, 12);
    }
  });

  it('two translucent layers stack their transmittance: (1 - a1)(1 - a2)', () => {
    const m = createSmokePlumeMaterial();
    const once = blend(m, SURFACE, [0.8, 0.8, 0.8, 0.4]);
    const twice = blend(m, once, [0.5, 0.5, 0.5, 0.5]);
    expect(twice[3]).toBeCloseTo(0.6 * 0.5, 12);
  });

  it('a material that does not opt in is not read as writing transmittance (its alpha stays 1 over an opaque surface)', () => {
    const plain = new THREE.MeshBasicMaterial({ transparent: true });
    expect(transmittanceKindOf(plain)).toBeNull();
    expect(blend(plain, SURFACE, [0.9, 0.6, 0.2, 0.4])[3]).toBeCloseTo(1, 12);
    expect(transmittanceKindOf(writeTransmittance(new THREE.MeshBasicMaterial(), 'additive'))).toBe('additive');
  });
});

describe('GH-1705 A1: every FX node twin factory calls the shared helper itself (no adoption to fall back on)', () => {
  // Each twin built straight from its factory (`fxTwinFactories`, the kit the node backend uses), NOT through adoption: adoption's
  // `copyRenderState` would hand the twin the legacy blend and hide a twin that forgot its own call.
  const SLOT_OF: Readonly<Record<string, keyof ReturnType<typeof fxTwinFactories>>> = {
    'particle (depth-tested)': 'particle',
    'particle (hot core, above)': 'particle',
    tracer: 'tracer',
    'vfx mesh': 'vfxMesh',
    'smoke plume': 'rimFade',
    'collapse shroud': 'rimFade',
    'smoke screen': 'smokeScreen',
    'flipbook smoke': 'flipbook',
    'flipbook fire': 'flipbook',
    beam: 'beam',
  };
  const direct = FX.filter(([name]) => name in SLOT_OF);
  it('covers every shader-built FX material that has a twin', () => {
    expect(direct.map(([n]) => n).sort()).toEqual(Object.keys(SLOT_OF).sort());
  });
  it.each(direct)('%s', async (name, m, kind) => {
    const { W, TSL } = await webgpuModules();
    const slots = fxTwinFactories({ W, TSL, maths });
    const twin = (slots[SLOT_OF[name]] as (legacy: THREE.Material) => THREE.Material)(m);
    expect(twin).not.toBe(m);
    expect(transmittanceKindOf(twin)).toBe(kind);
  });
});

describe('GH-1705 A1: the node twins blend as their legacy materials (adoption copies the alpha factors)', () => {
  // Every shader-built FX material, each on a fresh mesh, adopted through the real FX kit. The two MeshBasicMaterials (the
  // blast rings, the aircraft glow) have no twin slot: the node renderer draws them as they are, factors and all. Rain has
  // no twin either: a node boot does not port the weather yet (it draws dry, GH-943 P4).
  const shaderFx = FX.filter(([name, m]) => (m as THREE.ShaderMaterial).isShaderMaterial === true && name !== 'rain');
  it.each(shaderFx)('%s', async (_name, m, kind) => {
    const twin = await adoptFx(new THREE.Mesh(new THREE.BufferGeometry(), m));
    expect(twin).not.toBe(m);
    expect(transmittanceKindOf(twin)).toBe(kind);
  });
});

describe('opaqueAlpha', () => {
  it('sets every fourth byte to 255 and leaves the colour bytes alone', () => {
    const px = new Uint8Array([1, 2, 3, 0, 4, 5, 6, 77, 7, 8, 9, 255]);
    opaqueAlpha(px);
    expect([...px]).toEqual([1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255]);
  });
});
