/**
 * SPIKE (`&antitile`): the legacy ground program with and without the hex-tiled slot taps (`mesh.ts`, `ANTI_TILE_HEADER_GLSL`,
 * `antiTileBlendGlsl`). Under `environment: 'node'`, through the same `onBeforeCompile` seam as `mesh.test.ts`.
 *
 * THE FLAG-OFF PIN: the digests below were computed on untouched origin/dev (92efd7e3e, 22 Nov 2026) BEFORE any anti-tile code
 * existed, by this file's `digest` over three's own `meshphysical` sources: the vertex and fragment text, the cache key, the
 * defines, and the material's and the program's sorted uniform names. They are literals on purpose: an oracle recomputed from the
 * edited code cannot go red. `tools/src/theme-identity.test.ts` (the shipped themes' program and scene digests, unregenerated) is
 * the second witness.
 *
 * RE-FREEZE only for a DELIBERATE change to the dry or wet ground program (any edit to `GroundMaterial`'s injection, a
 * constant it interpolates, or a three upgrade that changes `meshphysical`): recompute `digest` on the commit BEFORE your change
 * with the anti-tile code unused, paste the new literals, and say why in the commit. Never recompute them from the edited tree.
 *
 * Each spec names its one-line falsification, run by hand and listed in the commit message.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ANTI_TILE_HEADER_GLSL, ANTI_TILE_KEY_SUFFIX, GroundMaterial, antiTileBlendGlsl } from './mesh';
import {
  ANTI_TILE_INDEX_BIAS,
  ANTI_TILE_LATTICE_SCALE,
  ANTI_TILE_LUMA_BIAS,
  ANTI_TILE_SALT_U,
  ANTI_TILE_SALT_V,
  ANTI_TILE_SLOT_SALT,
} from './anti-tile';

function compiled(m: THREE.Material): { uniforms: Record<string, THREE.IUniform>; vertexShader: string; fragmentShader: string } {
  const shader = {
    uniforms: {} as Record<string, THREE.IUniform>,
    vertexShader: THREE.ShaderChunk.meshphysical_vert,
    fragmentShader: THREE.ShaderChunk.meshphysical_frag,
  };
  m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  return shader;
}

function digest(m: GroundMaterial): string {
  const s = compiled(m);
  const parts = [
    s.vertexShader,
    s.fragmentShader,
    m.customProgramCacheKey(),
    JSON.stringify(m.defines ?? {}),
    Object.keys(m.uniforms).sort().join(','),
    Object.keys(s.uniforms).sort().join(','),
  ];
  return createHash('sha256').update(parts.join('\0')).digest('hex');
}

/** Frozen on origin/dev 92efd7e3e before the spike (see the header). */
const DRY_BEFORE = 'eab97548e6a12a2a226fd241a74e750d5778d161ddff9f4d97e11436e97b7f01';
// GH-2251 re-froze the wet digest (a deliberate change to the wet program: the water glitter's block and uniforms), captured with
// the anti-tile code unused; it was 0b95851516615ce3e2a78cb7e09222d0401680bbdca4ad4b55cccba0634709d2. The dry digest is unmoved.
const WET_BEFORE = '7f787beaf20f161b334b06da43350c2a4fa28d9acf39c174e5556119016c2307';

describe('flag off: the ground program is the pre-spike program, byte for byte', () => {
  it('new GroundMaterial() and { antiTile: false } both match the frozen dry digest', () => {
    // Falsify: make `antiTileOn` default to true, or interpolate `ANTI_TILE_HEADER_GLSL` unconditionally: both go red.
    expect(digest(new GroundMaterial())).toBe(DRY_BEFORE);
    expect(digest(new GroundMaterial({ antiTile: false }))).toBe(DRY_BEFORE);
  });
  it('the wet program matches its frozen digest too', () => {
    expect(digest(new GroundMaterial({ wet: true }))).toBe(WET_BEFORE);
  });
  it('switching the door on and back off returns to the frozen program', () => {
    // Falsify: drop `this.antiTileOn = on` from `setAntiTile`'s off path (early return on any call).
    const m = new GroundMaterial();
    m.setAntiTile(true);
    expect(digest(m)).not.toBe(DRY_BEFORE);
    m.setAntiTile(false);
    expect(digest(m)).toBe(DRY_BEFORE);
  });
});

describe('flag on: the hex-tiled program', () => {
  const plain = compiled(new GroundMaterial()).fragmentShader;
  const anti = new GroundMaterial({ antiTile: true });
  const src = compiled(anti).fragmentShader;

  it('has its own cache key, dry and wet, so it never shares a program with today\'s ground', () => {
    // Falsify: return `rl-ground` for a dry anti-tiled ground.
    expect(anti.customProgramCacheKey()).toBe('rl-ground-antitile');
    expect(new GroundMaterial({ wet: true, antiTile: true }).customProgramCacheKey()).toBe('rl-ground-wet-antitile');
    expect(ANTI_TILE_KEY_SUFFIX).toBe('-antitile');
  });

  it('replaces all five plain slot taps, and only them: stripping the anti-tile text gives back today\'s source', () => {
    // Falsify: edit any other line in `antiTileBlendGlsl`'s output (e.g. append a statement after the knoll tap).
    for (const stem of ['Sand', 'Rock', 'Scrub', 'Grove', 'Knoll']) {
      expect(src).not.toContain(`texture2D(u${stem}, vGroundUv`);
      expect(src).toContain(`rlAntiTile(u${stem}, vGroundUv / u${stem}Tiles, rlGuvDx / u${stem}Tiles, rlGuvDy / u${stem}Tiles, u${stem}Mean,`);
    }
    const prelude = src.slice(src.indexOf('vec2 rlGuvDx = dFdx(vGroundUv);'), src.indexOf('vec3 rlSand = vec3(1.0);'));
    expect(prelude.length).toBeGreaterThan(0);
    let back = src.replace(ANTI_TILE_HEADER_GLSL, '').replace(prelude, '');
    back = back.replace(
      /vec3 (rl\w+) = vec3\(1\.0\);\nif \(rlAtW\[\d\] > 0\.0\) rl\w+ = rlAntiTile\(u(\w+), vGroundUv \/ u\w+Tiles, rlGuvDx \/ u\w+Tiles, rlGuvDy \/ u\w+Tiles, u\w+Mean, \d\);/g,
      (_m, local: string, stem: string) => `vec3 ${local} = texture2D(u${stem}, vGroundUv / u${stem}Tiles).rgb / u${stem}Mean;`
    );
    expect(back).toBe(plain);
  });

  it('skips a slot only on its OWN raw weight: the prelude weights are the blend\'s rlW0..rlW4, in order, and slot i reads rlAtW[i]', () => {
    // Falsify: swap `rlAtA.b` and `rlAtA.a` in the prelude's weight array: scrub would skip on the grove's weight.
    const arr = /float rlAtW\[5\] = float\[5\]\((.*)\);/.exec(src)?.[1] ?? '';
    const prelude = arr.split(/, (?![^(]*\))/).map((e) => e.replace(/rlAtTop/g, 'rlTop').replace(/rlAtA/g, 'rlA').replace(/rlAtB/g, 'rlB'));
    const blend = [0, 1, 2, 3, 4].map((i) => new RegExp(`float rlW${i} = (.*);`).exec(src)?.[1]);
    expect(blend.every((e) => e !== undefined)).toBe(true);
    expect(prelude).toEqual(blend);
    for (const [i, local] of ['rlSand', 'rlRock', 'rlScrub', 'rlGrove', 'rlKnoll'].entries()) {
      expect(src).toContain(`if (rlAtW[${i}] > 0.0) ${local} = rlAntiTile(`);
    }
    expect(src.indexOf('vec4 rlAtA = texture2D(uControlA, vRlWorldXZ / uMapSize);')).toBeGreaterThan(0);
  });

  it('the all-taps arm (skip false) has its own key and no skip', () => {
    const full = new GroundMaterial({ antiTile: true });
    full.setAntiTile(true, false);
    expect(full.customProgramCacheKey()).toBe('rl-ground-antitile-full');
    const f = compiled(full).fragmentShader;
    expect(f).not.toContain('rlAtW');
    expect(f.match(/= rlAntiTile\(/g)).toHaveLength(5);
  });

  it('salts each slot with its GROUND_SLOTS index (0..4)', () => {
    const salts = [...src.matchAll(/rlAntiTile\(u(\w+), .*?, (\d)\);/g)].map((m) => `${m[1]}:${m[2]}`);
    expect(salts).toEqual(['Sand:0', 'Rock:1', 'Scrub:2', 'Grove:3', 'Knoll:4']);
  });

  it('every patch tap is an explicit-gradient tap, and the gradients are taken BEFORE any branch', () => {
    // Falsify: write the header's first tap as `texture(tex, ...)` (implicit gradient): the count of textureGrad in it drops to 2.
    const header = src.slice(src.indexOf('vec3 rlAntiTile('), src.indexOf('vec3 rlAntiTile(') + 3000);
    expect(header.split('textureGrad(tex,').length - 1).toBe(3);
    expect(header).not.toMatch(/\btexture2D\(|\btexture\(/);
    const main = src.slice(src.indexOf('void main()'));
    const firstIf = main.search(/\bif \(/);
    expect(main.indexOf('vec2 rlGuvDx = dFdx(vGroundUv);')).toBeGreaterThan(0);
    expect(main.indexOf('vec2 rlGuvDx = dFdx(vGroundUv);')).toBeLessThan(firstIf);
    expect(main.indexOf('vec2 rlGuvDx')).toBeLessThan(main.indexOf('rlAntiTile(uSand'));
  });

  it('carries the tested constants, interpolated once each, not retyped', () => {
    // Falsify: retype `${f6(ANTI_TILE_LATTICE_SCALE)}` in the header as a literal 3.464: the six-digit form goes missing.
    for (const c of [
      ANTI_TILE_LATTICE_SCALE.toFixed(6),
      `+ ${ANTI_TILE_INDEX_BIAS};`,
      `${ANTI_TILE_SALT_U} + salt * ${ANTI_TILE_SLOT_SALT}`,
      `${ANTI_TILE_SALT_V} + salt * ${ANTI_TILE_SLOT_SALT}`,
      ANTI_TILE_LUMA_BIAS.toFixed(3) + ');',
    ]) {
      expect(src, c).toContain(c);
    }
    expect(src.split(ANTI_TILE_LATTICE_SCALE.toFixed(6)).length - 1).toBe(1);
    expect(src).toContain('vec3(7.0)');
  });

  it('refuses a blend whose plain taps were reworded (it would compile the plain taps under the anti-tile key)', () => {
    // Falsify: drop the `n !== 1` throw.
    expect(() => antiTileBlendGlsl('vec3 rlSand = texture2D(uSand, vGroundUv).rgb;')).toThrow(/plain Sand tap/);
  });

  it('the door marks the material for recompilation and is idempotent', () => {
    const m = new GroundMaterial();
    const v0 = m.version;
    m.setAntiTile(true);
    expect(m.antiTile).toBe(true);
    expect(m.version).toBe(v0 + 1);
    m.setAntiTile(true);
    expect(m.version).toBe(v0 + 1);
  });
});
