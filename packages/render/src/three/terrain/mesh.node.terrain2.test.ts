/**
 * @vitest-environment jsdom
 *
 * GH-3114: what the node ground does NOT draw of the terrain2 ground, as readings of its graph.
 *
 * terrain2 is the default ground on arid and green maps at `high` and `medium` (22 Nov 2026). On the legacy path its open slot is
 * the wind-ripple image tapped ONCE (the lead, round 3: keep the ripples), with the CC0 aerial image under it as a mottle, and dry
 * soil takes open ground where the macro field is high (`mesh.ts`'s `terrain2BlendGlsl`). The node twin was written when terrain2
 * was a spike: it hex-tiles all five slots, the open one included, and taps neither the mottle nor the soil
 * (`GROUND_TERRAIN2_TERM`). That is the flatter sand of GH-3114: three offset copies of the ripple image blended into one, no
 * 5-tile mottle, no soil patches.
 *
 * The first block is the LEGACY side, read from its program text, and passes. The second states the same three facts of the node
 * graph and is `it.fails`: each body is red on today's twin (run without `.fails` to see it), and goes green, which fails the
 * spec and asks for the marker to be removed, the day the twin draws that part.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GroundMaterial, terrain2BlendGlsl } from './mesh';
import { MATERIAL_MATHS } from '../material-maths';
import { buildNodeGround, GROUND_TERRAIN2_TERM, type NodeGround } from './mesh.node';

// jsdom has no ImageBitmap; three's texture-node update tests `image instanceof ImageBitmap`.
(globalThis as { ImageBitmap?: unknown }).ImageBitmap ??= class ImageBitmapStub {};

/** The attributes `toGeometry` gives a ground chunk. */
function groundGeometry(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(9).fill(0.5), 3));
  g.setAttribute('wallAlbedo', new THREE.BufferAttribute(new Float32Array([-1, -1, -1]), 1));
  g.setAttribute('groundUv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2));
  return g;
}

/**
 * The twin of `owner`, COMPILED by three's own GLSL node builder (no GPU; `mesh.node.anti-tile.test.ts`'s harness). The graph is a
 * `Fn`, so its taps exist only once a builder has run it: `textures` is empty before that, and a reading taken then is 0 for every
 * name, which is what the control spec below is for.
 */
async function twinOf(owner: GroundMaterial): Promise<NodeGround> {
  const W = await import('three/webgpu');
  const TSL = await import('three/tsl');
  const ground = buildNodeGround({ W, TSL, maths: MATERIAL_MATHS.ground }, owner);
  const mesh = new THREE.Mesh(groundGeometry(), ground.material);
  const builder = new W.GLSLNodeBuilder(mesh, new W.WebGPURenderer({ forceWebGL: true })) as unknown as {
    scene: THREE.Scene;
    camera: THREE.Camera;
    material: unknown;
    build(): void;
  };
  builder.scene = new THREE.Scene();
  builder.camera = new THREE.OrthographicCamera();
  builder.material = ground.material;
  builder.build();
  return ground;
}
/** How many times the twin taps the texture uniform `name`. */
const taps = (g: NodeGround, name: string): number => g.textures[name]?.length ?? 0;

describe('the terrain2 open ground on the LEGACY path (the reference)', () => {
  const blend = terrain2BlendGlsl();
  const count = (needle: string): number => blend.split(needle).length - 1;
  it('taps the open image once, plainly, and hex-tiles the other four', () => {
    expect(count('textureGrad(uSand,')).toBe(1);
    expect(count('rlAntiTile4(uSand,')).toBe(0);
    for (const stem of ['Rock', 'Scrub', 'Grove', 'Knoll']) expect(count(`rlAntiTile4(u${stem},`)).toBe(1);
  });
  it('lays the mottle under the open image and gives soil its own slot', () => {
    expect(count('textureGrad(uMottle,')).toBe(1);
    expect(blend).toContain('rlSandH.rgb *= mix(vec3(1.0), rlMot.rgb / uMottleMean, uMottleStrength);');
    expect(count('rlAntiTile4(uSoil,')).toBe(1);
    expect(blend).toContain('+ rlW5 * (rlF5 - 1.0)');
  });
});

describe('the terrain2 open ground on the NODE path (GH-3114: red today)', () => {
  it('a plain owner taps each slot once, and a terrain2 owner still hex-tiles the four CC0 slots (the control: these hold today)', async () => {
    const plain = await twinOf(new GroundMaterial());
    for (const name of ['uSand', 'uRock', 'uScrub', 'uGrove']) expect(taps(plain, name)).toBe(1);
    const t2 = await twinOf(new GroundMaterial({ terrain2: true }));
    for (const name of ['uRock', 'uScrub', 'uGrove']) expect(taps(t2, name)).toBe(3);
    // The knoll: three hex taps and the road's grain tap.
    expect(taps(t2, 'uKnoll')).toBe(4);
    expect(t2.material.userData.rlUnportedTerms).toEqual([GROUND_TERRAIN2_TERM]);
  });
  it.fails('taps the open image ONCE: the ripples are not blended from three offset copies', async () => {
    const t2 = await twinOf(new GroundMaterial({ terrain2: true }));
    expect(taps(t2, 'uSand')).toBe(1);
  });
  it.fails('taps the mottle that lies under the open image', async () => {
    const t2 = await twinOf(new GroundMaterial({ terrain2: true }));
    expect(taps(t2, 'uMottle')).toBe(1);
  });
  it.fails('taps the soil that takes open ground where the macro field is high', async () => {
    const t2 = await twinOf(new GroundMaterial({ terrain2: true }));
    expect(taps(t2, 'uSoil')).toBe(3);
  });
});
