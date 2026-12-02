/**
 * GH-1402: the K2 kit's props DRAWN. Each prop type a backdrop plants is ONE instanced draw (`backdrop-prop-<name>`), lit and
 * faded like the olives, through the same hook, and drawn at every zoom (an 18 m eucalyptus is no three-pixel olive). The
 * kit's prop geometry is the loader's and outlives a rebuild; `disposeBackdropKit` frees it.
 *
 * A kit with no props (K1) builds exactly the children it built before: `backdrop.test.ts` pins that list.
 */
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { BACKDROP_HOOK_KEY } from '../material-names';
import { isAoOccluder } from '../post-chain';
import { BACKDROP_FADE_KEY, buildBackdrop, disposeBackdrop, disposeBackdropKit, placeKit, type BackdropSpec, type LoadedBackdropKit } from './backdrop';
import type { KitPieceSource, KitSource } from './backdrop-kit';
import { readKitFixture } from './backdrop-kit-fixture';

const W = 48;
const H = 48;
const RIM = (x: number, z: number): number => 0.03 * x + 0.03 * z + (x > 30 ? 0.4 : 0);
const SPEC: BackdropSpec = {
  valley: 'ns',
  crest: 48,
  seed: 7,
  kit: 'wadi_halam_kit',
  pieces: [
    { id: 'bd_wall_far_a', at: [0, 8], rot: 0 },
    { id: 'bd_terrace_a', at: [-0.52, 20], rot: 0 },
    { id: 'bd_slope_near_a', at: [W, 8], rot: 180 },
  ],
};

const k1 = readKitFixture();

/** A prop mesh, base at the origin: a 12-triangle box `h` tiles tall. */
function prop(h: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(0.3, h, 0.3).translate(0, h / 2, 0);
}

/** K1 with bd_terrace_a planting three eucalyptus and two citrus at its own olives' points, and a sabra the layout plants none of. */
function propped(): LoadedBackdropKit & { readonly props: ReadonlyMap<string, THREE.BufferGeometry> } {
  const t = k1.pieces.get('bd_terrace_a') as KitPieceSource;
  const props = new Map<string, readonly (readonly [number, number, number])[]>([
    ['bp_eucalyptus', t.olives.slice(0, 3)],
    ['bp_citrus', t.olives.slice(3, 5)],
  ]);
  const source: KitSource = { pieces: new Map([...k1.pieces].map(([k, v]) => [k, k === 'bd_terrace_a' ? { ...v, props } : v])) };
  const o = k1.pieces.get('bd_olive') as KitPieceSource;
  const olive = new THREE.BufferGeometry();
  olive.setAttribute('position', new THREE.BufferAttribute(o.positions, 3));
  olive.setAttribute('normal', new THREE.BufferAttribute(o.normals, 3));
  olive.setAttribute('uv', new THREE.BufferAttribute(o.uvs, 2));
  olive.setIndex(new THREE.BufferAttribute(Uint32Array.from(o.index), 1));
  return { source, map: new THREE.Texture(), olive, props: new Map([['bp_eucalyptus', prop(6)], ['bp_citrus', prop(1.2)], ['bp_sabra', prop(0.6)]]) };
}

describe('the props are drawn: one instanced draw per prop type (GH-1402)', () => {
  const kit = propped();
  const b = buildBackdrop(SPEC, kit, RIM, W, H, '#1a1a1a');
  const mesh = (name: string): THREE.InstancedMesh | undefined => b.group.children.find((c) => c.name === `backdrop-prop-${name}`) as THREE.InstancedMesh | undefined;

  it('adds one InstancedMesh per planted prop type, after the olives, and none for a prop the layout plants none of', () => {
    // Falsify (props not drawn): the group ends at the olives.
    expect(b.group.children.map((c) => c.name)).toEqual([
      'backdrop-ground', 'backdrop-ground-far', 'backdrop-kit', 'backdrop-kit-lod1', 'backdrop-olives', 'backdrop-prop-bp_eucalyptus', 'backdrop-prop-bp_citrus',
    ]);
    expect(mesh('bp_eucalyptus')?.count).toBe(3);
    expect(mesh('bp_citrus')?.count).toBe(2);
    expect(mesh('bp_sabra')).toBeUndefined();
    // Each draws the kit's own geometry for its prop, through its own material on the kit's one atlas.
    expect(mesh('bp_eucalyptus')?.geometry).toBe(kit.props.get('bp_eucalyptus'));
    expect((mesh('bp_citrus')?.material as THREE.MeshStandardMaterial).map).toBe(kit.map);
  });

  it('stands each instance where placeKit plants it (the placement the lozenge check reads)', () => {
    const { placed } = placeKit(SPEC, kit.source, RIM, W, H);
    for (const name of ['bp_eucalyptus', 'bp_citrus']) {
      const m = mesh(name) as THREE.InstancedMesh;
      const want = placed.props.get(name) ?? [];
      const at = new THREE.Matrix4();
      const p = new THREE.Vector3();
      for (let k = 0; k < want.length; k++) {
        m.getMatrixAt(k, at);
        p.setFromMatrixPosition(at);
        // The instance matrix is float32: to a few millionths of a tile.
        expect(Math.max(Math.abs(p.x - want[k].x), Math.abs(p.y - want[k].y), Math.abs(p.z - want[k].z)), `${name} ${k}`).toBeLessThan(1e-5);
      }
    }
  });

  it('is lit and faded like the olives (the one backdrop hook), out of the AO pre-pass and the shadows, never culled', () => {
    for (const name of ['bp_eucalyptus', 'bp_citrus']) {
      const m = mesh(name) as THREE.InstancedMesh;
      const mat = m.material as THREE.MeshStandardMaterial;
      expect(mat.userData[BACKDROP_FADE_KEY], name).toBeDefined();
      expect(mat.customProgramCacheKey(), name).toBe(BACKDROP_HOOK_KEY);
      expect([m.castShadow, m.receiveShadow, m.frustumCulled], name).toEqual([false, false, false]);
      expect(isAoOccluder(m), name).toBe(false);
    }
  });

  it('counts the props in the stats, full at every zoom: an 18 m tree is no three-pixel olive', () => {
    expect(b.stats.props).toBe(5);
    const plain = buildBackdrop(SPEC, { ...propped(), props: new Map(), source: k1 }, RIM, W, H, '#1a1a1a');
    // Five boxes of 12 triangles on top of the same floor, kit and olives.
    expect(b.stats.triangles - plain.stats.triangles).toBe(5 * 12);
    expect(b.stats.trianglesLod1 - plain.stats.trianglesLod1).toBe(5 * 12);
    b.setZoom(0.35);
    expect([mesh('bp_eucalyptus')?.count, mesh('bp_citrus')?.count]).toEqual([3, 2]);
    b.setZoom(1);
    disposeBackdrop(plain);
  });

  it('a layout that plants a prop the kit lacks throws BEFORE anything is built, so nothing leaks', () => {
    const lacking = { ...propped(), props: new Map([['bp_citrus', prop(1.2)]]) };
    // Every geometry made inside the call gets its attributes set: on the throw, none may exist (nobody would dispose it).
    const set = vi.spyOn(THREE.BufferGeometry.prototype, 'setAttribute');
    try {
      expect(() => buildBackdrop(SPEC, lacking, RIM, W, H, '#1a1a1a')).toThrow(/bp_eucalyptus.*does not carry/);
      // Falsify (the check left after the floor, the kit and the olives are built): their attributes were already set.
      expect(set).not.toHaveBeenCalled();
    } finally {
      set.mockRestore();
    }
  });

  it('disposeBackdrop leaves the kit\'s prop geometry; disposeBackdropKit frees it', () => {
    const own = propped();
    const built = buildBackdrop(SPEC, own, RIM, W, H, '#1a1a1a');
    const freed: string[] = [];
    for (const [name, g] of own.props) g.addEventListener('dispose', () => freed.push(name));
    disposeBackdrop(built);
    expect(freed).toEqual([]);
    // Falsify (the kit's props left behind): nothing is freed here.
    disposeBackdropKit(own);
    expect(freed.sort()).toEqual(['bp_citrus', 'bp_eucalyptus', 'bp_sabra']);
  });
});
