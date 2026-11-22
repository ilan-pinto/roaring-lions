/**
 * SPIKE (`&terrain2`): the legacy terrain2 ground program (`mesh.ts`, `TERRAIN2_HEADER_GLSL`, `terrain2BlendGlsl`), read through the
 * same `onBeforeCompile` seam as `mesh.anti-tile.test.ts` (whose frozen flag-off digests also cover this change: a plain
 * `GroundMaterial` must still compile the pre-spike program). Each spec names its one-line falsification.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GroundMaterial, TERRAIN2_HEADER_GLSL, terrain2BlendGlsl } from './mesh';
import { T2_DEPTH, T2_HEIGHT_AMP, T2_HEIGHT_FLOOR, T2_SOIL_HI, T2_SOIL_LO, T2_SOIL_TONE } from './terrain2';

function frag(m: THREE.Material): { src: string; uniforms: Record<string, THREE.IUniform> } {
  const shader = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: THREE.ShaderChunk.meshphysical_vert, fragmentShader: THREE.ShaderChunk.meshphysical_frag };
  m.onBeforeCompile(shader as unknown as THREE.WebGLProgramParametersWithUniforms, {} as THREE.WebGLRenderer);
  return { src: shader.fragmentShader, uniforms: shader.uniforms };
}

describe('the terrain2 ground program', () => {
  const t2 = new GroundMaterial({ terrain2: true });
  const { src, uniforms } = frag(t2);

  it('has its own key, dry and wet, and only it carries the soil uniforms', () => {
    // Falsify: leave `T2_KEY_SUFFIX` out of `customProgramCacheKey`: the key reads rl-ground.
    expect(t2.customProgramCacheKey()).toBe('rl-ground-t2');
    expect(new GroundMaterial({ wet: true, terrain2: true }).customProgramCacheKey()).toBe('rl-ground-wet-t2');
    for (const u of ['uSoil', 'uSoilStrength', 'uSoilMean', 'uSoilTiles', 'uSoilTone', 'uSoilBias', 'uMottle', 'uMottleStrength', 'uMottleMean', 'uMottleTiles']) {
      expect(uniforms[u], u).toBeDefined();
      expect(new GroundMaterial().uniforms[u], `plain ground has ${u}`).toBeUndefined();
    }
    expect(src).toContain(TERRAIN2_HEADER_GLSL);
  });

  it('hex-tiles five slots; the OPEN slot keeps its image whole (the ripples) with the aerial mottle and its height under it', () => {
    // Falsify: send slot 0 through the anti-tile tap again (drop the `slot === 0` arm): the rlAntiTile4 count reads 6.
    expect(src.match(/= rlAntiTile4\(u\w+, /g)).toHaveLength(5);
    for (const [i, local] of [[1, 'rlRock'], [2, 'rlScrub'], [3, 'rlGrove'], [4, 'rlKnoll'], [5, 'rlSoil']] as const) {
      expect(src).toContain(`if (rlAtW[${i}] > 0.0) ${local}H = rlAntiTile4(`);
    }
    expect(src).toContain('vec4 rlSandH = vec4(textureGrad(uSand, vGroundUv / uSandTiles, rlGuvDx / uSandTiles, rlGuvDy / uSandTiles).rgb / uSandMean, 0.0);');
    expect(src).toContain('vec4 rlMot = textureGrad(uMottle, vGroundUv / uMottleTiles, rlGuvDx / uMottleTiles, rlGuvDy / uMottleTiles);');
    expect(src).toContain('rlSandH.rgb *= mix(vec3(1.0), rlMot.rgb / uMottleMean, uMottleStrength);');
    expect(src).toContain(`rlSandH.a = (rlMot.a * 255.0 - ${T2_HEIGHT_FLOOR.toFixed(1)})`);
    expect(src).not.toMatch(/texture2D\(u(Sand|Rock|Scrub|Grove|Knoll), vGroundUv/);
  });

  it('the prelude splits soil from open by the same rule the blend uses (so the soil skip is exact)', () => {
    // Falsify: change the blend's soil smoothstep edges but not the prelude's (or the reverse): the two expressions differ.
    const edge = `smoothstep(${T2_SOIL_LO.toFixed(3)}, ${T2_SOIL_HI.toFixed(3)}, (texture2D(uMacro, `;
    expect(src.split(edge).length - 1).toBe(2);
    // Both read the map's soil bias (round 3).
    expect(src.split('/ 127.0 + uSoilBias)').length - 1).toBe(2);
    expect(src).toContain('rlAtTop * rlAtA.r * (1.0 - rlAtSoil)');
    expect(src).toContain('rlAtTop * rlAtA.r * rlAtSoil);');
    expect(src).toContain('float rlW5 = rlW0 * rlSoilM;\nrlW0 = rlW0 * (1.0 - rlSoilM);');
  });

  it('replaces the luminance bias with the height-aware blend, from the tested constants', () => {
    // Falsify: retype `T2_HEIGHT_AMP` as a literal in the GLSL: its interpolated form goes missing.
    expect(src).not.toContain('rlHeightBiased(rlW0');
    expect(src).toContain(`rlT2W[i] + ${T2_HEIGHT_AMP.toFixed(3)} * rlT2H[i]`);
    expect(src).toContain(`(rlT2Top - ${T2_DEPTH.toFixed(3)})`);
    expect(src).toContain(`* 255.0 - ${T2_HEIGHT_FLOOR.toFixed(1)}) / ${(255 - T2_HEIGHT_FLOOR).toFixed(1)}`);
    for (let i = 0; i < 6; i++) expect(src).toContain(`rlW${i} = rlT2B[${i}] * rlT2K;`);
  });

  it('the road takes the soil down, the soil tone is mixed before the road tone, and the soil joins the albedo sum', () => {
    // Falsify: drop the `rlW5 *= (1.0 - rlRoadSurf);` splice: soil would draw through the road.
    expect(src).toContain('rlW5 *= (1.0 - rlRoadSurf);');
    const tone = src.indexOf(`mix(diffuseColor.rgb, uSoilTone, ${T2_SOIL_TONE.toFixed(3)} * rlW5)`);
    expect(tone).toBeGreaterThan(0);
    expect(tone).toBeLessThan(src.indexOf('mix(diffuseColor.rgb, uRoadTone, rlRoadSurf)'));
    expect(src).toContain('  + rlW5 * (rlF5 - 1.0)\n');
  });

  it('a slot whose image has no height channel reads the neutral height, per slot, from uT2HasHeight (all 0 until a CC0 image lands)', () => {
    // Falsify: read `rlSandH.a` straight into rlT2H (the JPG alpha 1): the mix goes missing.
    for (const [i, local] of ['rlSand', 'rlRock', 'rlScrub', 'rlGrove', 'rlKnoll', 'rlSoil'].entries()) {
      expect(src).toContain(`mix(0.500, ${local}H.a, uT2HasHeight[${i}])`);
    }
    expect(uniforms.uT2HasHeight?.value).toEqual([0, 0, 0, 0, 0, 0]);
  });

  it('refuses a blend whose anchors drifted', () => {
    // Falsify: make `spliceOnce` skip its count check.
    expect(() => terrain2BlendGlsl('nothing here')).toThrow(/anchor/);
  });

  it('the ground-albedo debug layer zeroes and restores the soil strength too', () => {
    const m = new GroundMaterial({ terrain2: true });
    m.uniforms.uSoilStrength.value = 1.4;
    m.setAlbedoVisible(false);
    expect(m.uniforms.uSoilStrength.value).toBe(0);
    m.setAlbedoVisible(true);
    expect(m.uniforms.uSoilStrength.value).toBe(1.4);
  });
});
