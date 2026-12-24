import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { liftTone } from '../world-materials';
import { rampForPropRole } from './prop-role';
import {
  bakePropColors,
  buildPropMesh,
  configurePropSheet,
  disposePropMesh,
  preparePropGeometry,
  SHEET_WHITE_UV,
  TEXTURED_PROP_KINDS,
  type PropGeometrySet,
} from './prop-mesh';
import type { PropPlacement } from './prop-place';

const box = (): THREE.BufferGeometry => new THREE.BoxGeometry(1, 1, 1).deleteAttribute('uv');
const set: PropGeometrySet = {
  parts: new Map([
    ['tyre_pile', [{ role: 'rubber' as const, geometry: bakePropColors(box(), 'rubber') }]],
    ['wrecked_car', [
      { role: 'rust' as const, geometry: bakePropColors(box(), 'rust') },
      { role: 'metal' as const, geometry: bakePropColors(box(), 'metal') },
    ]],
  ]),
};
const at = (kind: PropPlacement['kind'], x: number): PropPlacement => ({ kind, x, z: 0, y: 0, yawTurns: 0 });

describe('bakePropColors (R-6, N-12)', () => {
  it.each(['concrete', 'metal', 'rust', 'rubber', 'cloth'] as const)('writes %s as its lit tone, linear', (role) => {
    const g = bakePropColors(box(), role);
    const c = g.getAttribute('color');
    const want = new THREE.Color(liftTone(rampForPropRole(role)));
    expect(c.itemSize).toBe(3);
    // `Math.fround`, not the raw double: the attribute is a `Float32Array`
    // (GPU vertex colours must be -- `WebGLAttributes` throws "Unsupported
    // buffer data format" on anything else, and `BatchedMesh` derives its
    // OWN combined colour buffer's type from the first geometry added, so a
    // wider array here would not stay a test-only shortcut, it would ship).
    // A double-precision `want.r/g/b` can never bit-match a value that has
    // been through that array, so the comparison is rounded to the same
    // precision the attribute actually stores.
    const wantF32 = [Math.fround(want.r), Math.fround(want.g), Math.fround(want.b)];
    for (let i = 0; i < c.count; i++) {
      expect([c.getX(i), c.getY(i), c.getZ(i)]).toEqual(wantF32);
    }
  });
});

describe('buildPropMesh', () => {
  it('draws every prop in ONE batch with ONE vertex-coloured material that casts', () => {
    const mesh = buildPropMesh([at('tyre_pile', 0), at('wrecked_car', 3), at('tyre_pile', 6)], set);
    if (!mesh) throw new Error('no mesh');
    const mat = mesh.material as THREE.MeshStandardMaterial;
    expect(mat.vertexColors).toBe(true);
    expect(mesh.castShadow).toBe(true);
    expect(mesh.receiveShadow).toBe(true);
    // `batchId` is three's own bookkeeping on some r16x builds; it is not ours.
    expect(Object.keys(mesh.geometry.attributes).filter((k) => k !== 'batchId').sort()).toEqual(['color', 'normal', 'position']);
    // 2 tyre piles x 1 part + 1 car x 2 parts. `instanceCount` is r170's getter; re-check the name.
    expect(mesh.instanceCount).toBe(4);
    disposePropMesh(mesh);
  });
  it('drops a kind whose GLB never arrived, and does not throw', () => {
    const mesh = buildPropMesh([at('water_tank', 0), at('tyre_pile', 2)], set);
    expect(mesh?.instanceCount).toBe(1);
    if (mesh) disposePropMesh(mesh);
  });
  it('is null when nothing is placed', () => {
    expect(buildPropMesh([], set)).toBeNull();
  });
});

const uvBox = (): THREE.BufferGeometry => new THREE.BoxGeometry(1, 1, 1);
const tone = (role: 'metal' | 'rubber' | 'cloth'): number[] => {
  const t = new THREE.Color(liftTone(rampForPropRole(role)));
  return [Math.fround(t.r), Math.fround(t.g), Math.fround(t.b)];
};
const first = (g: THREE.BufferGeometry, name: string): number[] => {
  const a = g.getAttribute(name);
  return Array.from({ length: a.itemSize }, (_, i) => a.getComponent(0, i));
};

describe('the prop sheet (GH-2648)', () => {
  it('names the seven placed kinds and no other', () => {
    expect([...TEXTURED_PROP_KINDS].sort()).toEqual(
      ['jersey_barrier', 'laundry_line', 'rebar', 'satellite_dish', 'tyre_pile', 'water_tank', 'wrecked_car']
    );
  });
  it('draws a sheet prop white, so only the sheet colours it, and keeps its own UVs', () => {
    const src = uvBox();
    const uvs = Array.from(src.getAttribute('uv').array);
    const g = preparePropGeometry(src, 'water_tank', 'metal', true);
    expect(first(g, 'color')).toEqual([1, 1, 1]);
    expect(Array.from(g.getAttribute('uv').array)).toEqual(uvs);
  });
  it('points a prop that is not on the sheet at the white patch, in its role colour', () => {
    const g = preparePropGeometry(uvBox(), 'round_bale', 'rubber', true);
    expect(first(g, 'color')).toEqual(tone('rubber'));
    const uv = g.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) expect([uv.getX(i), uv.getY(i)]).toEqual(SHEET_WHITE_UV.map(Math.fround));
  });
  it('gives a sheet prop its role colour when the sheet did not load', () => {
    expect(first(preparePropGeometry(uvBox(), 'laundry_line', 'cloth', false), 'color')).toEqual(tone('cloth'));
  });
  it('refuses a sheet prop with no UVs, naming it', () => {
    expect(() => preparePropGeometry(uvBox().deleteAttribute('uv'), 'rebar', 'rust', true)).toThrow(/rebar/);
  });
  it('leaves every part with the same four float attributes, as one batch needs', () => {
    const parts = [
      preparePropGeometry(uvBox(), 'water_tank', 'metal', true),
      preparePropGeometry(uvBox().deleteAttribute('uv'), 'culvert_pipe', 'concrete', true),
    ];
    for (const g of parts) {
      expect(Object.keys(g.attributes).sort()).toEqual(['color', 'normal', 'position', 'uv']);
      expect(g.getAttribute('uv').array).toBeInstanceOf(Float32Array);
    }
  });
  it('the white patch is inside a spare cell (column 2, row 2 of 3 x 3 cells of 341 px)', () => {
    for (const c of SHEET_WHITE_UV) {
      expect(c * 1024).toBeGreaterThan(682 + 8);
      expect(c * 1024).toBeLessThan(1023 - 8);
    }
  });
  it('reads the sheet as a glTF colour texture: top-left origin, sRGB', () => {
    const t = configurePropSheet(new THREE.Texture());
    expect(t.flipY).toBe(false);
    expect(t.colorSpace).toBe(THREE.SRGBColorSpace);
  });
  it('draws the whole set in one batch with the one sheet', () => {
    const sheet = configurePropSheet(new THREE.Texture());
    const parts = new Map([
      ['water_tank' as const, [{ role: 'metal' as const, geometry: preparePropGeometry(uvBox(), 'water_tank', 'metal', true) }]],
      ['round_bale' as const, [{ role: 'rubber' as const, geometry: preparePropGeometry(uvBox(), 'round_bale', 'rubber', true) }]],
    ]);
    const mesh = buildPropMesh([at('water_tank', 0), at('round_bale', 3)], { parts, sheet });
    if (!mesh) throw new Error('no mesh');
    const mat = mesh.material as THREE.MeshStandardMaterial;
    expect(mat.map).toBe(sheet);
    expect(mat.vertexColors).toBe(true);
    expect(mesh.instanceCount).toBe(2);
    disposePropMesh(mesh);
    const bare = buildPropMesh([at('tyre_pile', 0)], set);
    expect((bare?.material as THREE.MeshStandardMaterial).map).toBeNull();
    if (bare) disposePropMesh(bare);
  });
});
