/**
 * @vitest-environment jsdom
 *
 * GH-3055 (look 3): the ground material with and without the hill read, on both backends (`mesh.ts` `setHillField`, `mesh.node.ts`). The
 * pins that a plain ground is TODAY'S program are `mesh.anti-tile.test.ts` (legacy digests, frozen before the hill existed, still green) and
 * `mesh.node.anti-tile.test.ts` (the node graph's); this file is the other half: what changes once a field is handed over, and that
 * nothing changes before. Each case names its one-line falsification (run by hand, listed in the commit message).
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GroundMaterial } from './mesh';
import { HILL_ALBEDO_GLSL, HILL_FRAGMENT_GLSL, HILL_KEY_SUFFIX } from './hill-read';
import { MATERIAL_MATHS } from '../material-maths';
import { buildNodeGround, type NodeGround } from './mesh.node';
import { legacyTwinSlot } from '../node-material-adoption';

(globalThis as { ImageBitmap?: unknown }).ImageBitmap ??= class ImageBitmapStub {};

function compiled(m: THREE.Material): { uniforms: Record<string, THREE.IUniform>; fragmentShader: string } {
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: THREE.ShaderChunk.meshphysical_vert,
    fragmentShader: THREE.ShaderChunk.meshphysical_frag,
  };
  m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  return shader;
}

const field = (): THREE.DataTexture => new THREE.DataTexture(new Uint8Array([128, 128]), 1, 1, THREE.RGFormat, THREE.UnsignedByteType);
const TONE = new THREE.Color(0.9, 0.8, 0.6);

describe('the legacy material', () => {
  it('has no hill terms, no hill uniforms and the plain key until a field is handed over', () => {
    // Falsify: interpolate HILL_FRAGMENT_GLSL unconditionally in `onBeforeCompile`.
    const m = new GroundMaterial();
    const s = compiled(m);
    expect(m.hill).toBe(false);
    expect(s.fragmentShader).not.toContain('uHillField');
    expect(s.fragmentShader).not.toContain('hlProm');
    expect(Object.keys(m.uniforms).filter((k) => k.startsWith('uHill'))).toEqual([]);
    expect(m.customProgramCacheKey()).toBe('rl-ground');
    // A null field on a plain ground is a no-op.
    m.setHillField(null);
    expect(m.hill).toBe(false);
    expect(m.setHillVisible(false)).toBe(0);
    expect(compiled(m).fragmentShader).toBe(s.fragmentShader);
  });

  it('a field adds the uniforms, the GLSL after the relief read, the key suffix and a recompile', () => {
    // Falsify: drop `this.needsUpdate = true`, or the suffix from `customProgramCacheKey` (a cached program without the terms would be reused).
    const m = new GroundMaterial();
    const v = m.version;
    const tex = field();
    m.setHillField(tex, TONE, [0.7, -0.7]);
    expect(m.hill).toBe(true);
    expect(m.version).toBeGreaterThan(v);
    expect(m.customProgramCacheKey()).toBe(`rl-ground${HILL_KEY_SUFFIX}`);
    const s = compiled(m);
    expect(s.fragmentShader).toContain(HILL_FRAGMENT_GLSL.trim());
    expect(s.fragmentShader).toContain(HILL_ALBEDO_GLSL.trim());
    // The hill terms come AFTER the relief tint (they multiply what it left) and are one block.
    const relief = s.fragmentShader.indexOf('rlTint');
    const hill = s.fragmentShader.indexOf('hlProm');
    expect(relief).toBeGreaterThan(0);
    expect(hill).toBeGreaterThan(relief);
    // The shader gets the live uniform objects (a texture swap reaches it without a recompile).
    expect(s.uniforms.uHillField).toBe(m.uniforms.uHillField);
    expect(m.uniforms.uHillField.value).toBe(tex);
    expect((m.uniforms.uHillSunXZ.value as THREE.Vector2).toArray()).toEqual([0.7, -0.7]);
    expect(m.uniforms.uHillAmp.value).toBe(1);
  });

  it('a second field swaps the texture and does not recompile; the wet key keeps its prefix', () => {
    const m = new GroundMaterial();
    m.setHillField(field(), TONE, [1, 0]);
    const v = m.version;
    const next = field();
    m.setHillField(next, TONE, [1, 0]);
    expect(m.uniforms.uHillField.value).toBe(next);
    expect(m.version).toBe(v);
    const wet = new GroundMaterial({ wet: true });
    wet.setHillField(field(), TONE, [1, 0]);
    expect(wet.customProgramCacheKey()).toBe(`rl-ground-wet${HILL_KEY_SUFFIX}`);
  });

  it('the hill-read debug layer zeroes the amplitude and a later field does not bring it back', () => {
    // Falsify: write `this.uniforms.uHillAmp.value = 1` in the swap path.
    const m = new GroundMaterial();
    m.setHillField(field(), TONE, [1, 0]);
    expect(m.setHillVisible(false)).toBe(1);
    expect(m.uniforms.uHillAmp.value).toBe(0);
    expect(m.setHillVisible(false)).toBe(0);
    m.setHillField(field(), TONE, [1, 0]);
    expect(m.uniforms.uHillAmp.value).toBe(0);
    expect(m.setHillVisible(true)).toBe(1);
    expect(m.uniforms.uHillAmp.value).toBe(1);
  });

  it('a map that lost its relief (null after a field) goes quiet but keeps its program', () => {
    const m = new GroundMaterial();
    m.setHillField(field(), TONE, [1, 0]);
    m.setHillField(null);
    expect(m.uniforms.uHillAmp.value).toBe(0);
    expect(m.hill).toBe(true);
  });
});

describe('adoption: the node backend knows the hill program as the ground', () => {
  it('classifies the hill keys as the ground slot (and a plain key still)', () => {
    // Falsify: drop the suffix strip in `legacyTwinSlot` and the census names the hill ground as an un-adopted material.
    const plain = new GroundMaterial();
    const hill = new GroundMaterial();
    hill.setHillField(field(), TONE, [1, 0]);
    expect(legacyTwinSlot(plain)).toBe('ground');
    expect(legacyTwinSlot(hill)).toBe('ground');
    const wet = new GroundMaterial({ wet: true });
    wet.setHillField(field(), TONE, [1, 0]);
    expect(legacyTwinSlot(wet)).toBe('ground');
  });
});

async function node(owner: GroundMaterial): Promise<{ frag: string; ground: NodeGround; renderUpdate: () => void }> {
  const W = await import('three/webgpu');
  const TSL = await import('three/tsl');
  const ground = buildNodeGround({ W, TSL, maths: MATERIAL_MATHS.ground }, owner);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 3));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(9).fill(0.5), 3));
  g.setAttribute('wallAlbedo', new THREE.BufferAttribute(new Float32Array([-1, -1, -1]), 1));
  g.setAttribute('groundUv', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1]), 2));
  const mesh = new THREE.Mesh(g, ground.material);
  const r = new W.WebGPURenderer({ forceWebGL: true });
  const builder = new W.GLSLNodeBuilder(mesh, r) as unknown as {
    scene: THREE.Scene;
    camera: THREE.Camera;
    material: unknown;
    build(): void;
    updateNodes: Array<{ update(frame: unknown): void }>;
    fragmentShader: string;
  };
  builder.scene = new THREE.Scene();
  builder.camera = new THREE.OrthographicCamera();
  builder.material = ground.material;
  builder.build();
  const frame = { camera: builder.camera, scene: builder.scene, renderer: r, object: mesh, material: ground.material };
  return { frag: builder.fragmentShader, ground, renderUpdate: () => builder.updateNodes.forEach((n) => n.update(frame)) };
}

describe('the node twin', () => {
  it('draws no hill terms for a plain owner: no tap of the field, no hill uniform', async () => {
    // Falsify: drop `if (!owner.hill) return` in `mesh.node.ts`.
    const plain = await node(new GroundMaterial());
    expect(Object.keys(plain.ground.numbers).filter((k) => k.startsWith('uHill'))).toEqual([]);
    expect(plain.ground.textures.uHillField).toBeUndefined();
  });

  it('draws them for an owner with a field: one more tap, the three uniforms, and the field follows a swap', async () => {
    const plain = await node(new GroundMaterial());
    const owner = new GroundMaterial();
    const first = field();
    owner.setHillField(first, TONE, [0.6, 0.8]);
    const hill = await node(owner);
    expect(hill.ground.textures.uHillField?.length).toBe(1);
    for (const k of ['uHillTone', 'uHillSunXZ', 'uHillAmp']) expect(hill.ground.numbers[k], k).toBeDefined();
    expect(hill.frag).not.toBe(plain.frag);
    // The shared composition is the legacy one: the same constant (HILL_TOP_MIX, 0.35) reaches the node graph's text, and only there.
    const count = (src: string): number => src.match(/\b0\.35\b/g)?.length ?? 0;
    expect(count(hill.frag)).toBeGreaterThan(count(plain.frag));
    // A swap (a rebuild's new field) reaches the tap on the next render update, and the amplitude follows the debug layer.
    // Falsify: drop the `carried` sync for `uHillField` (read it by value at build) and the tap keeps the first texture.
    const second = field();
    owner.setHillField(second, TONE, [0.6, 0.8]);
    hill.renderUpdate();
    expect((hill.ground.textures.uHillField?.[0] as unknown as { value: unknown }).value).toBe(second);
    owner.setHillVisible(false);
    hill.renderUpdate();
    expect(hill.ground.numbers.uHillAmp?.value).toBe(0);
  });
});
