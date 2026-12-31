/**
 * GH-1402 (the K2 kit, `coastal_plain_kit`): a backdrop kit's PROPS. Beside K1's olives (`extras.rl_olives`, the one tree its
 * terraces plant), a kit may carry prop pieces (each its own mesh node, unplaced and with no LOD1 twin) and plant them from any
 * placed piece's `extras.rl_props`: a JSON object, one list of GLB-local metre positions (x, up, z) per prop. A prop is a piece
 * some `rl_props` NAMES, not a name pattern: K2's terrain pieces are `bp_*` too (`bp_field_far_c`, `bp_outer_corner`).
 *
 * The fixture is the shipped K1 GLB, parsed as the loader parses it (glTF node extras arrive as `userData`), with three
 * prop nodes and an `rl_props` string added: so K1's own pieces, olives and checks run unchanged beside the props.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { assembleKit, floorSurface, type BackdropPiece, type KitPieceSource, type KitSource } from './backdrop-kit';
import { KIT_GLB, readKitFixture, repoPath } from './backdrop-kit-fixture';
import { readBackdropKit } from './backdrop-load';

/** The real K1 GLB, parsed with a placeholder atlas (node has no image decode). */
async function k1Scene(): Promise<THREE.Group> {
  const buf = readFileSync(repoPath(KIT_GLB));
  const loader = new GLTFLoader();
  loader.register(() => ({ name: 'rl_test_atlas', loadTexture: () => Promise.resolve(new THREE.Texture()) }));
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
  return (await loader.parseAsync(ab, '')).scene;
}

/** Literal prop positions, in GLB metres: two eucalyptus, one citrus, no sabra. */
const RL_PROPS = JSON.stringify({ bp_eucalyptus: [[3, 0, 6], [9, 0.3, 12]], bp_citrus: [[-6, 0, 3]], bp_sabra: [] });
/** coastal_plain_kit.glb's bp_field_far_b, verbatim from the GLB's bytes (RL Old Mac, 2 Dec): the format the loader reads. */
const K2_FIELD_FAR_B = '{"bp_citrus": [[-15.5, 0.0, 18.0], [-15.5, 0.0, 13.5], [-15.5, 0.0, 9.0], [-15.5, 0.0, 4.5], [-15.5, 0.0, -0.0], [-15.5, 0.0, -4.5], [-15.5, 0.15, -9.0], [-15.5, 0.0, -13.5]]}';

/** K1 with three prop nodes (each a copy of the olive's mesh, on the kit's one material) and `rl_props` on bd_terrace_a. */
async function withProps(props = RL_PROPS, names = ['bp_eucalyptus', 'bp_citrus', 'bp_sabra']): Promise<THREE.Group> {
  const s = await k1Scene();
  let olive: THREE.Mesh | null = null;
  let terrace: THREE.Object3D | null = null;
  s.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && o.userData.rl_piece === 'bd_olive') olive = o as THREE.Mesh;
    if ((o as THREE.Mesh).isMesh && o.userData.rl_piece === 'bd_terrace_a' && o.userData.rl_lod === undefined) terrace = o;
  });
  const src = olive as unknown as THREE.Mesh;
  for (const name of names) {
    const m = new THREE.Mesh(src.geometry.clone(), src.material);
    m.name = name;
    m.userData = { rl_textured: true, rl_piece: name };
    s.add(m);
  }
  (terrace as unknown as THREE.Object3D).userData.rl_props = props;
  return s;
}

let withPropsSync: THREE.Group;
describe('readBackdropKit reads a kit\'s props (GH-1402)', () => {
  beforeAll(async () => {
    withPropsSync = await withProps();
  });
  it('reads each prop\'s mesh and every piece\'s rl_props, in tiles; the props ship no LOD1', async () => {
    const kit = readBackdropKit(await withProps(), 'wadi_halam_kit');
    // Falsify (props not read): the bp_* nodes throw as outside the closed list, or no props come back.
    expect([...kit.props.keys()].sort()).toEqual(['bp_citrus', 'bp_eucalyptus', 'bp_sabra']);
    for (const g of kit.props.values()) expect(g).toBeInstanceOf(THREE.BufferGeometry);
    const terrace = kit.source.pieces.get('bd_terrace_a') as KitPieceSource;
    // Metres to tiles: one tile is 3 m.
    expect(terrace.props?.get('bp_eucalyptus')).toEqual([[1, 0, 2], [3, 0.1, 4]].map((p) => p.map((v) => expect.closeTo(v, 9))));
    expect(terrace.props?.get('bp_citrus')).toEqual([[-2, 0, 1]].map((p) => p.map((v) => expect.closeTo(v, 9))));
    expect(terrace.props?.get('bp_sabra')).toEqual([]);
    // The props are not pieces a map places, and carry no LOD1 twin; K1's twenty pieces and its olive are as before.
    for (const name of kit.props.keys()) expect(kit.source.pieces.has(name), name).toBe(false);
    expect(kit.source.pieces.size).toBe(20);
    expect(kit.olive).not.toBeNull();
    expect(terrace.olives.length).toBe(28);
  });

  it('a kit with no props reads exactly as before: no prop meshes, no props on any piece', async () => {
    const kit = readBackdropKit(await k1Scene(), 'wadi_halam_kit');
    expect(kit.props.size).toBe(0);
    for (const p of kit.source.pieces.values()) expect(p.props, p.name).toBeUndefined();
  });

  it('refuses rl_props that name a prop the kit does not carry, or that is not a list of points', async () => {
    // Falsify (an unknown prop dropped silently): the kit loads with no tree where the layout asked for one.
    await expect(withProps(JSON.stringify({ bp_palm: [[0, 0, 0]] }), []).then((s) => readBackdropKit(s, 'wadi_halam_kit'))).rejects.toThrow(/rl_props.*bp_palm/);
    await expect(withProps(JSON.stringify({ bp_citrus: [[0, 0]] }), []).then((s) => readBackdropKit(s, 'wadi_halam_kit'))).rejects.toThrow(/rl_props.*bp_citrus/);
    await expect(withProps(JSON.stringify([[0, 0, 0]]), []).then((s) => readBackdropKit(s, 'wadi_halam_kit'))).rejects.toThrow(/rl_props/);
  });

  it('reads coastal_plain_kit\'s own rl_props string, verbatim', async () => {
    const kit = readBackdropKit(await withProps(K2_FIELD_FAR_B, ['bp_citrus']), 'wadi_halam_kit');
    const citrus = (kit.source.pieces.get('bd_terrace_a') as KitPieceSource).props?.get('bp_citrus') ?? [];
    expect(citrus.length).toBe(8);
    expect(citrus[0]).toEqual([-15.5 / 3, 0, 18 / 3].map((v) => expect.closeTo(v, 9)));
    expect(citrus[6][1]).toBeCloseTo(0.05, 9);
    expect([...kit.props.keys()]).toEqual(['bp_citrus']);
  });

  it('refuses rl_props on an LOD1 twin: only the LOD0 node plants props (never silently ignored)', async () => {
    const s = await withProps();
    s.traverse((o) => {
      if (o.userData.rl_piece === 'bd_terrace_b' && o.userData.rl_lod === 1) o.userData.rl_props = JSON.stringify({ bp_citrus: [[0, 0, 0]] });
    });
    // Falsify (rl_props read off an LOD1 too): the twin's citrus is planted as if the LOD0 node had listed it.
    expect(() => readBackdropKit(s, 'wadi_halam_kit')).toThrow(/LOD1.*rl_props/);
  });

  it('asserts each prop\'s base is at its origin once baked: a node moved off it, or a mesh lifted off its foot, throws', async () => {
    // Instances are placed at each rl_props point, so the baked prop must stand on y = 0 with its origin under it; a node offset
    // in the GLB would bake that offset in and plant every tree beside its spot.
    const moved = await withProps();
    moved.traverse((o) => {
      if (o.userData.rl_piece === 'bp_citrus') o.position.set(6, 0, 0);
    });
    // Falsify (no assert): the citrus loads 2 tiles off every spot it is planted on.
    expect(() => readBackdropKit(moved, 'wadi_halam_kit')).toThrow(/bp_citrus.*base.*origin/);
    const lifted = await withProps();
    lifted.traverse((o) => {
      if (o.userData.rl_piece === 'bp_sabra') o.position.set(0, 1.5, 0);
    });
    expect(() => readBackdropKit(lifted, 'wadi_halam_kit')).toThrow(/bp_sabra.*base.*origin/);
    // The fixture's own props (the olive's mesh, base at its origin) pass.
    expect(() => readBackdropKit(withPropsSync, 'wadi_halam_kit')).not.toThrow();
  });

  it('a piece NO rl_props names is not a prop, whatever its name: K2\'s terrain pieces are bp_* too', async () => {
    // Falsify (props by name pattern, as first built): bp_field_far_c is taken for a prop and the kit loads with a tree that
    // is really a field. Here it is a piece, and K1's closed list refuses it.
    await expect(withProps(JSON.stringify({ bp_citrus: [[0, 0, 0]] }), ['bp_citrus', 'bp_field_far_c']).then((s) => readBackdropKit(s, 'wadi_halam_kit'))).rejects.toThrow(/bp_field_far_c.*closed list/);
    // A prop node with no rl_props anywhere is a piece too.
    await expect(withProps(JSON.stringify({}), ['bp_house']).then((s) => readBackdropKit(s, 'wadi_halam_kit'))).rejects.toThrow(/bp_house.*closed list/);
  });

  it('refuses a prop that ships an LOD1 twin, and a node outside the closed list that no rl_props names', async () => {
    const lod = await withProps();
    lod.traverse((o) => {
      if (o.userData.rl_piece === 'bp_citrus') o.userData.rl_lod = 1;
    });
    expect(() => readBackdropKit(lod, 'wadi_halam_kit')).toThrow(/bp_citrus.*LOD1/);
    await expect(withProps(JSON.stringify({}), ['bx_palm']).then((s) => readBackdropKit(s, 'wadi_halam_kit'))).rejects.toThrow(/closed list/);
  });
});

describe('assembleKit plants the props like the olives, on their own hash stream (GH-1402)', () => {
  const k1 = readKitFixture();
  const flat = (): ReturnType<typeof floorSurface> => floorSurface(new Float32Array(121 * 121).fill(0), -60, -60, 121, 121);
  /** K1 with bd_terrace_a carrying props at the first olive's own point, and one more. */
  function propped(): KitSource {
    const t = k1.pieces.get('bd_terrace_a') as KitPieceSource;
    const at = t.olives[0];
    const props = new Map<string, readonly (readonly [number, number, number])[]>([
      ['bp_eucalyptus', [at, [at[0] + 1, at[1], at[2] + 1]]],
      ['bp_citrus', [at]],
    ]);
    return { pieces: new Map([...k1.pieces].map(([k, v]) => [k, k === 'bd_terrace_a' ? { ...v, props } : v])) };
  }
  const spec = { pieces: [{ id: 'bd_terrace_a', at: [0, 20], rot: 0 }, { id: 'bd_terrace_b', at: [0, 28], rot: 0 }] as BackdropPiece[] };

  it('plants every listed prop where the olive at the same point stands, and the olives do not move', () => {
    const plain = assembleKit(spec, k1, flat());
    const p = assembleKit(spec, propped(), flat());
    // Falsify (props not planted): the map is empty.
    expect(p.props.get('bp_eucalyptus')?.length).toBe(2);
    expect(p.props.get('bp_citrus')?.length).toBe(1);
    expect(plain.props.size).toBe(0);
    // Placed by the same rule as an olive: the citrus at the first olive's point stands on the first olive's spot.
    const olivePlaced = assembleKit({ pieces: [spec.pieces[0]] }, k1, flat()).olives;
    const citrus = (p.props.get('bp_citrus') ?? [])[0];
    expect(olivePlaced.some((o) => Math.abs(o.x - citrus.x) < 1e-9 && Math.abs(o.y - citrus.y) < 1e-9 && Math.abs(o.z - citrus.z) < 1e-9)).toBe(true);
    // The olives are byte-identical with the props there.
    expect(p.olives).toEqual(plain.olives);
    expect(p.houses).toEqual(plain.houses);
  });

  it('each prop has its own yaw and scale stream: two props at one point differ, and the same layout plants the same', () => {
    const a = assembleKit(spec, propped(), flat());
    const b = assembleKit(spec, propped(), flat());
    expect(b.props.get('bp_eucalyptus')).toEqual(a.props.get('bp_eucalyptus'));
    const c = (a.props.get('bp_citrus') ?? [])[0];
    // The list is in the fixed hash order (for thinning), so find the eucalyptus planted on the citrus's point.
    const e = (a.props.get('bp_eucalyptus') ?? []).find((t) => t.x === c.x && t.z === c.z);
    if (e === undefined) throw new Error('no eucalyptus on the citrus\'s point');
    // Falsify (every prop on the olives' salts and one count): the eucalyptus and the citrus at index 0 turn alike.
    expect(e.yaw).not.toBe(c.yaw);
    for (const t of [...(a.props.get('bp_eucalyptus') ?? []), c]) {
      expect(t.scale).toBeGreaterThanOrEqual(0.85);
      expect(t.scale).toBeLessThanOrEqual(1.15);
    }
  });

  it('K1 on wadi_halam_4 places exactly what it placed before props existed (literals from the dev base, 97f74c502)', () => {
    const map = JSON.parse(readFileSync(repoPath('data/maps/wadi_halam_4.json'), 'utf8')) as { backdrop: { pieces: BackdropPiece[] } };
    const n = 241;
    // GH-3272 (31 Dec 2026) took wall b off this map's ridge; the literals are from before, so it goes back in its place here.
    const pieces = map.backdrop.pieces.map((q) => (q.id === 'bd_wall_far_a' && q.at[1] === 24 ? { id: 'bd_wall_far_b', at: q.at, rot: q.rot } : q));
    expect(pieces.filter((q) => q.id === 'bd_wall_far_b').length).toBe(1);
    const p = assembleKit({ pieces }, k1, floorSurface(new Float32Array(n * n).fill(0), -100, -100, n, n));
    const sha = (x: unknown): string => createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0, 16);
    // Falsify (the olives' salts or count shared with the props): the olive digest moves.
    expect([p.olives.length, p.houses.length, p.triangles, p.lod1.triangles]).toEqual([454, 42, 170084, 60194]);
    expect([sha(p.olives), sha(p.houses), sha(Array.from(p.positions))]).toEqual(['7eec26b2b0f02e16', '849d9f8ce233e05c', '59063cbcb0aea4d0']);
    expect(p.props.size).toBe(0);
  });
});
