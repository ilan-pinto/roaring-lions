/**
 * GH-2647: the non-rock decor programs are byte-identical to dev (20e8e3df1).
 *
 * Every decor batch's material is run through its own `onBeforeCompile` on three's stock `standard` shader text, and the program it
 * would compile (the cache key, the defines, the vertex and fragment text) is hashed. The hashes below are LITERALS read off the
 * untouched dev tree before the rock detail layer existed, not recomputed here: an oracle the code under test computes cannot fail.
 */
import { createHash } from 'node:crypto';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildDecorMesh, type DecorGeometrySet, type SwayUniforms } from './decor-mesh';
import type { DecorPlacement } from './decor-place';
import { makeWindUniforms } from './wind-uniforms';

function geo(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
  g.setIndex([0, 1, 2]);
  return g;
}

/** One key per role: a bush (foliage + trunk), a rock and a sand litter. */
function set(): DecorGeometrySet {
  return {
    parts: new Map([
      ['bush_0', [{ role: 'foliage' as const, geometry: geo() }, { role: 'trunk' as const, geometry: geo() }]],
      ['rock_0', [{ role: 'rock' as const, geometry: geo() }]],
      ['sand_0', [{ role: 'sand' as const, geometry: geo() }]],
    ]),
  };
}
const PLACED: DecorPlacement[] = (['bush', 'rock', 'sand'] as const).map((family, i) => ({ family, variant: 0, x: i, z: i, y: 0, yawTurns: 0, scale: 1 }));

function sway(): SwayUniforms {
  return { time: { value: 0 }, amp: { value: 1 }, wind: makeWindUniforms() };
}

/** The program a material would compile: key, defines, and its hooked shader text, hashed. */
export function programHash(m: THREE.Material): string {
  const std = THREE.ShaderLib.standard;
  const shader = {
    vertexShader: std.vertexShader,
    fragmentShader: std.fragmentShader,
    uniforms: THREE.UniformsUtils.clone(std.uniforms),
    defines: { ...(m.defines ?? {}) },
  };
  m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  const text = [m.customProgramCacheKey(), JSON.stringify(shader.defines), shader.vertexShader, shader.fragmentShader].join('\n---\n');
  return createHash('sha256').update(text).digest('hex').slice(0, 16);
}

function programsOf(g: THREE.Group): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of g.children) out[c.name] = programHash((c as THREE.Mesh).material as THREE.Material);
  return out;
}

const PRINT = process.env.RL_PRINT_PROGRAMS === '1';

/** Read off dev 20e8e3df1 (`RL_PRINT_PROGRAMS=1`), before `rock-detail.ts` existed. Literals. */
const STOCK = 'c2fc0054665cfe29';
const DEV: Record<string, Record<string, string>> = {
  'no sway': { 'decor-foliage': STOCK, 'decor-trunk': STOCK, 'decor-rock': STOCK, 'decor-sand': STOCK },
  'sway, dry': { 'decor-foliage': '7025248f8a36b8ba', 'decor-trunk': 'd3fb137afa1028fe', 'decor-rock': STOCK, 'decor-sand': STOCK },
  'sway, wet': { 'decor-foliage': '6fd18e2414ea4268', 'decor-trunk': 'ddb0ac71a5d259b8', 'decor-rock': STOCK, 'decor-sand': STOCK },
  'tinted, dry': { 'decor-foliage': '7025248f8a36b8ba', 'decor-trunk': 'd3fb137afa1028fe', 'decor-rock': STOCK, 'decor-sand': STOCK },
};

describe('GH-2647: the non-rock decor programs are dev`s, byte for byte', () => {
  const arms: Record<string, () => THREE.Group> = {
    'no sway': () => buildDecorMesh(PLACED, set()),
    'sway, dry': () => buildDecorMesh(PLACED, set(), sway()),
    'sway, wet': () => buildDecorMesh(PLACED, set(), sway(), undefined, true),
    'tinted, dry': () => buildDecorMesh(PLACED, set(), sway(), { 'bush:foliage': '#808080', 'rock:rock': '#808080', 'sand:sand': '#808080' }),
  };
  if (PRINT) {
    it('prints', () => {
      for (const [arm, build] of Object.entries(arms)) console.log(arm, JSON.stringify(programsOf(build())));
    });
  }
  for (const [arm, build] of Object.entries(arms)) {
    it(`${arm}: foliage, trunk and sand compile dev's program; the rock does not`, () => {
      const got = programsOf(build());
      expect(Object.keys(got).sort()).toEqual(['decor-foliage', 'decor-rock', 'decor-sand', 'decor-trunk']);
      for (const role of ['decor-foliage', 'decor-trunk', 'decor-sand']) expect(got[role], `${arm} ${role}`).toBe(DEV[arm][role]);
      expect(got['decor-rock']).not.toBe(DEV[arm]['decor-rock']);
    });
  }
  it('the rock attribute rides the rock batch only: foliage, trunk and sand keep dev`s attribute sets', () => {
    const g = buildDecorMesh(PLACED, set(), sway());
    const attrs = (name: string): string[] => Object.keys((g.getObjectByName(name) as THREE.BatchedMesh).geometry.attributes).sort();
    expect(attrs('decor-foliage')).toEqual(['normal', 'position', 'rlNature']);
    expect(attrs('decor-trunk')).toEqual(['normal', 'position', 'rlNature']);
    expect(attrs('decor-sand')).toEqual(['normal', 'position']);
    expect(attrs('decor-rock')).toEqual(['normal', 'position', 'rlRockH']);
  });
});
