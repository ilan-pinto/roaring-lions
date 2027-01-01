/**
 * SPIKE (`&terrain2`): the legacy terrain2 ground program (`mesh.ts`, `TERRAIN2_HEADER_GLSL`, `terrain2BlendGlsl`), read through the
 * same `onBeforeCompile` seam as `mesh.anti-tile.test.ts` (whose frozen flag-off digests also cover this change: a plain
 * `GroundMaterial` must still compile the pre-spike program). Each spec names its one-line falsification.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GroundMaterial, LAND_GRAIN_SLOTS, LAND_HEADER_GLSL, TERRAIN2_HEADER_GLSL, setLandTones, terrain2BlendGlsl } from './mesh';
import { legacyTwinSlot } from '../node-material-adoption';
import { landMoves } from './land-field';
import { buildMacroField } from './control-map';
import { T2_DEPTH, T2_HEIGHT_AMP, T2_HEIGHT_FLOOR, T2_NO_HEIGHT, T2_SOIL_HI, T2_SOIL_LO, T2_SOIL_TONE } from './terrain2';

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

describe('GH-3187 land.ground: the soft soil tone is its own program, and absent it the terrain2 program is untouched', () => {
  const plain = frag(new GroundMaterial({ terrain2: true })).src;
  const softMat = new GroundMaterial({ terrain2: true, soilSoft: true });
  const soft = frag(softMat).src;

  it('has its own key, only on a terrain2 ground', () => {
    // Falsify: drop `T2_SOIL_SOFT_KEY` from `customProgramCacheKey`: the soft ground shares rl-ground-t2 and one of the two is drawn for both.
    expect(softMat.customProgramCacheKey()).toBe('rl-ground-t2-soft');
    expect(new GroundMaterial({ terrain2: true, soilSoft: false }).customProgramCacheKey()).toBe('rl-ground-t2');
    expect(new GroundMaterial({ soilSoft: true }).customProgramCacheKey()).toBe('rl-ground');
    expect(new GroundMaterial({ soilSoft: true }).soilSoft).toBe(false);
  });

  it('differs from the terrain2 program by two lines: the smooth mask, taken before the split, and the tone weight', () => {
    // Falsify: splice the smooth mask AFTER `rlW0 = rlW0 * (1.0 - rlSoilM)`: it reads the open weight the soil already left.
    const a = plain.split('\n');
    const b = soft.split('\n');
    expect(b.length).toBe(a.length + 1);
    const added = b.filter((line) => !a.includes(line));
    expect(added).toEqual([
      'float rlSoilWide = rlW0 * smoothstep(0.220, 0.380, (texture2D(uMacro, rlCtlUv).r * 255.0 - 128.0) / 127.0 + uSoilBias) * rlTop;',
      'diffuseColor.rgb = mix(diffuseColor.rgb, uSoilTone, 0.550 * mix(rlW5, rlSoilWide * (1.0 - rlRoadSurf), 0.750));',
    ]);
    expect(a.filter((line) => !b.includes(line))).toEqual(['diffuseColor.rgb = mix(diffuseColor.rgb, uSoilTone, 0.550 * rlW5);']);
    expect(b.indexOf(added[0] as string)).toBe(b.indexOf('float rlW5 = rlW0 * rlSoilM;') - 1);
    expect(terrain2BlendGlsl()).toBe(terrain2BlendGlsl(undefined, false));
  });

  it('the smooth mask sits inside the cut one and fades over about two tiles on a 48-tile map', () => {
    // The two masks as plain arithmetic, literals from the lines above: 0.15..0.45 cut, 0.22..0.38 smooth.
    // Falsify: T2_SOIL_SOFT_LO = -0.05 and T2_SOIL_SOFT_HI = 0.6 (the first cut of this mock): the line above goes red, and
    // with these literals moved to match, the median below reads 7.3 tiles, a wash over half the map and no patch.
    const ss = (lo: number, hi: number, x: number): number => {
      const t = Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
      return t * t * (3 - 2 * t);
    };
    const LO = 0.22;
    const HI = 0.38;
    for (let m = -1; m <= 1; m += 0.01) {
      // The tone never shows where the soil image cannot: no tint leads the patch out over the gravel.
      if (ss(0.15, 0.45, m) === 0) expect(ss(LO, HI, m)).toBe(0);
      if (ss(0.15, 0.45, m) === 1) expect(ss(LO, HI, m)).toBe(1);
    }
    // The ramp's width where it lies on the map: its span over the macro field's own slope, in tiles.
    const field = buildMacroField(48, 48);
    const n = Math.round(Math.sqrt(field.data.length));
    expect(n * n).toBe(field.data.length);
    const at = (i: number, j: number): number => ((field.data[j * n + i] as number) - 128) / 127;
    const widths: number[] = [];
    for (let j = 1; j < n - 1; j++) {
      for (let i = 1; i < n - 1; i++) {
        const v = at(i, j);
        if (v <= LO || v >= HI) continue;
        const slope = Math.hypot(at(i + 1, j) - at(i - 1, j), at(i, j + 1) - at(i, j - 1)) * (n / 48 / 2);
        if (slope > 1e-6) widths.push((HI - LO) / slope);
      }
    }
    widths.sort((a, b) => a - b);
    expect(widths.length).toBeGreaterThan(2000);
    const median = widths[widths.length >> 1] as number;
    expect(median).toBeGreaterThan(1);
    expect(median).toBeLessThan(2.5);
    expect(widths[widths.length >> 2] as number).toBeGreaterThan(0.8);
  });
});

describe('GH-3187 land.ground: the land field is its own program on top of the soft one', () => {
  const softMat = new GroundMaterial({ terrain2: true, soilSoft: true });
  const landMat = new GroundMaterial({ terrain2: true, soilSoft: true, land: true });
  const soft = frag(softMat);
  const land = frag(landMat);

  it('has its own key and one uniform of its own, and only on a soft terrain2 ground', () => {
    // Falsify: drop `LAND_KEY` from `customProgramCacheKey`: the land ground shares rl-ground-t2-soft and one program is drawn for both.
    expect(landMat.customProgramCacheKey()).toBe('rl-ground-t2-soft-land');
    expect(softMat.customProgramCacheKey()).toBe('rl-ground-t2-soft');
    expect(new GroundMaterial({ terrain2: true, land: true }).land).toBe(false);
    expect(new GroundMaterial({ terrain2: true, land: true }).customProgramCacheKey()).toBe('rl-ground-t2');
    expect(new GroundMaterial({ land: true }).customProgramCacheKey()).toBe('rl-ground');
    expect(land.uniforms.uLand).toBeDefined();
    expect(soft.uniforms.uLand).toBeUndefined();
    // Round 2's two tones are gone with its grey stone and its pale ground: the field carries no tone of its own.
    for (const u of ['uStoneTone', 'uPaleTone']) {
      expect(land.uniforms[u], u).toBeUndefined();
      expect(land.src).not.toContain(u);
    }
    // GH-3325: three more uniforms, the earth's strength and the dust's tone and share; their defaults draw the highland as before.
    expect(LAND_HEADER_GLSL).toBe('uniform sampler2D uLand;\nuniform float uLandEarthTone; uniform vec3 uLandDustTone; uniform float uLandDust;\n');
    expect(landMat.uniforms.uLandEarthTone.value).toBe(0.55);
    expect(landMat.uniforms.uLandDust.value).toBe(0);
    // The coastal plain's tones reach the program through one function, which the renderer calls on a land ground only.
    // Falsify, one line each in `setLandTones`: write `LAND_EARTH_TONE` whatever was asked (0.3 reads 0.55); skip the dust's
    // tone (the vector stays white); write the share whether or not a tone came (the last line reads 0.4).
    const coast = new GroundMaterial({ terrain2: true, soilSoft: true, land: true });
    setLandTones(coast.uniforms, { earthStrength: 0.3, landDust: '#808080', landDustStrength: 0.85 });
    expect(coast.uniforms.uLandEarthTone.value).toBe(0.3);
    expect(coast.uniforms.uLandDust.value).toBe(0.85);
    // #808080 is 128/255 in sRGB, 0.2158 in linear light.
    for (const c of (coast.uniforms.uLandDustTone.value as THREE.Vector3).toArray()) expect(c).toBeCloseTo(0.2158, 3);
    // Asked for nothing (the highland): the defaults again, and no dust even if a share came without a tone.
    setLandTones(coast.uniforms, { landDustStrength: 0.4 });
    expect(coast.uniforms.uLandEarthTone.value).toBe(0.55);
    expect(coast.uniforms.uLandDust.value).toBe(0);
    const renderer = readFileSync(new URL('../ThreeRenderer.ts', import.meta.url), 'utf8');
    expect(renderer.split('if (this.groundMat.land) setLandTones(this.groundMat.uniforms, opts.terrainTones);')).toHaveLength(2);
    expect(land.src).toContain(LAND_HEADER_GLSL);
    expect(soft.src).not.toContain('uLand');
    // Until the renderer binds a map's field, the one bound asks for nothing: no earth and no pocket.
    // Falsify: make `neutralLand` 128 in its first byte (round 2's neutral soil value): half earth over the whole map.
    expect(Array.from((landMat.uniforms.uLand.value as THREE.DataTexture).image.data as Uint8Array)).toEqual([0, 0, 0, 0]);
    expect(() => terrain2BlendGlsl(undefined, false, true)).toThrow(/soft soil/);
  });

  it('differs from the soft program by these lines and no other', () => {
    // Falsify: any edit to the land splices in `terrain2BlendGlsl` (drop `rlW5 += rlPocket`, or cut the earth at 0.150).
    const a = soft.src.split('\n');
    const b = land.src.split('\n');
    expect(b.filter((line) => !a.includes(line))).toEqual([
      'uniform sampler2D uLand;',
      'uniform float uLandEarthTone; uniform vec3 uLandDustTone; uniform float uLandDust;',
      'vec4 rlAtLand = texture2D(uLand, vRlWorldXZ / uMapSize);',
      'float rlAtSoil = step(0.450, rlAtLand.r) * rlAtTop;',
      'rlAtW[5] += rlAtTop * rlAtA.g * rlAtLand.b;',
      'vec4 rlSandH = vec4(1.0, 1.0, 1.0, 0.0);',
      'if (rlAtTop * (rlAtA.r + rlAtA.b + rlAtA.a + rlAtB.r) > 0.0) {',
      'rlSandH = vec4(textureGrad(uSand, vGroundUv / uSandTiles, rlGuvDx / uSandTiles, rlGuvDy / uSandTiles).rgb / uSandMean * mix(vec3(1.0), rlMot.rgb / uMottleMean, uMottleStrength), (rlMot.a * 255.0 - 64.0) / 191.0);',
      'vec4 rlScrubH = vec4(1.0, 1.0, 1.0, 0.500);',
      'vec4 rlGroveH = vec4(1.0, 1.0, 1.0, 0.500);',
      'vec4 rlKnollH = vec4(1.0, 1.0, 1.0, 0.500);',
      'vec4 rlSoilH = vec4(1.0, 1.0, 1.0, 0.500);',
      'vec3 rlF2 = rlF0;',
      'vec3 rlF3 = rlF0;',
      'vec3 rlF4 = rlF0;',
      'float rlSoilM = smoothstep(0.450, 0.900, rlAtLand.r) * rlTop;',
      'float rlSoilWide = rlW0 * rlAtLand.r * rlTop;',
      'float rlPocket = rlW1 * rlAtLand.b * rlTop;',
      'rlW1 -= rlPocket;',
      'rlW5 += rlPocket;',
      'vec3 rlF5 = mix(rlF0, rlF1, rlTop * rlA.g);',
      'diffuseColor.rgb = mix(diffuseColor.rgb, uSoilTone, mix(uLandEarthTone * mix(rlW5, rlSoilWide * (1.0 - rlRoadSurf), 0.750), 0.500 * rlW5, rlTop * rlA.g));',
      'diffuseColor.rgb = mix(diffuseColor.rgb, uLandDustTone, uLandDust * rlAtLand.g * rlTop * (1.0 - rlRoadSurf));',
    ]);
    expect(a.filter((line) => !b.includes(line))).toEqual([
      'float rlAtSoil = smoothstep(0.150, 0.450, (texture2D(uMacro, vRlWorldXZ / uMapSize).r * 255.0 - 128.0) / 127.0 + uSoilBias) * rlAtTop;',
      'vec4 rlSandH = vec4(textureGrad(uSand, vGroundUv / uSandTiles, rlGuvDx / uSandTiles, rlGuvDy / uSandTiles).rgb / uSandMean, 0.0);',
      'rlSandH.rgb *= mix(vec3(1.0), rlMot.rgb / uMottleMean, uMottleStrength);',
      'rlSandH.a = (rlMot.a * 255.0 - 64.0) / 191.0;',
      'vec4 rlScrubH = vec4(1.0, 1.0, 1.0, 0.0);',
      'if (rlAtW[2] > 0.0) rlScrubH = rlAntiTile4(uScrub, vGroundUv / uScrubTiles, rlGuvDx / uScrubTiles, rlGuvDy / uScrubTiles, uScrubMean, 2);',
      'vec4 rlGroveH = vec4(1.0, 1.0, 1.0, 0.0);',
      'if (rlAtW[3] > 0.0) rlGroveH = rlAntiTile4(uGrove, vGroundUv / uGroveTiles, rlGuvDx / uGroveTiles, rlGuvDy / uGroveTiles, uGroveMean, 3);',
      'vec4 rlKnollH = vec4(1.0, 1.0, 1.0, 0.0);',
      'if (rlAtW[4] > 0.0) rlKnollH = rlAntiTile4(uKnoll, vGroundUv / uKnollTiles, rlGuvDx / uKnollTiles, rlGuvDy / uKnollTiles, uKnollMean, 4);',
      'vec4 rlSoilH = vec4(1.0, 1.0, 1.0, 0.0);',
      'if (rlAtW[5] > 0.0) rlSoilH = rlAntiTile4(uSoil, vGroundUv / uSoilTiles, rlGuvDx / uSoilTiles, rlGuvDy / uSoilTiles, uSoilMean, 5);',
      'vec3 rlF2 = mix(vec3(1.0), rlScrub, uScrubStrength);',
      'vec3 rlF3 = mix(vec3(1.0), rlGrove, uGroveStrength);',
      'vec3 rlF4 = mix(vec3(1.0), rlKnoll, uKnollStrength);',
      'float rlSoilM = smoothstep(0.150, 0.450, (texture2D(uMacro, rlCtlUv).r * 255.0 - 128.0) / 127.0 + uSoilBias) * rlTop;',
      'float rlSoilWide = rlW0 * smoothstep(0.220, 0.380, (texture2D(uMacro, rlCtlUv).r * 255.0 - 128.0) / 127.0 + uSoilBias) * rlTop;',
      'vec3 rlF5 = mix(vec3(1.0), rlSoil, uSoilStrength);',
      'diffuseColor.rgb = mix(diffuseColor.rgb, uSoilTone, 0.550 * mix(rlW5, rlSoilWide * (1.0 - rlRoadSurf), 0.750));',
    ]);
    expect(terrain2BlendGlsl(undefined, true)).toBe(terrain2BlendGlsl(undefined, true, false));
  });

  it('reads the land field once a pixel and the macro field once, and makes its move between the soil split and the height blend', () => {
    // Falsify: read the field again for the cut mask (`texture2D(uLand, rlCtlUv).r` in the `cut mask` splice): two reads.
    expect(land.src.match(/texture2D\(uLand, /g)).toHaveLength(1);
    // Falsify: leave one soil mask on the macro field (make `SOIL_READ_CUT` match nothing): the build throws on its splice.
    expect(land.src.match(/texture2D\(uMacro, /g)).toHaveLength(1);
    expect(soft.src.match(/texture2D\(uMacro, /g)).toHaveLength(4);
    expect(land.src).toContain('float rlM = (texture2D(uMacro, rlCtlUv).r * 255.0 - 128.0) / 127.0 * uMacroAmp;');
    const at = (line: string): number => {
      const k = land.src.indexOf(line);
      expect(k, line).toBeGreaterThan(-1);
      return k;
    };
    // The one read comes before every use of it.
    for (const use of ['float rlAtSoil = step(0.450, rlAtLand.r) * rlAtTop;', 'rlAtW[5] += rlAtTop * rlAtA.g * rlAtLand.b;', 'float rlSoilM = smoothstep(0.450, 0.900, rlAtLand.r) * rlTop;', 'float rlPocket = rlW1 * rlAtLand.b * rlTop;']) {
      expect(at('vec4 rlAtLand = texture2D(uLand, vRlWorldXZ / uMapSize);')).toBeLessThan(at(use));
    }
    // The move comes after the soil split and before the height blend.
    expect(at('rlW0 = rlW0 * (1.0 - rlSoilM);')).toBeLessThan(at('float rlPocket = rlW1 * rlAtLand.b * rlTop;'));
    expect(at('rlW5 += rlPocket;')).toBeLessThan(at('float rlT2W[6] = float[6](rlW0, rlW1, rlW2, rlW3, rlW4, rlW5);'));
    // The skip weights learn of the pocket BEFORE the first tap that reads them.
    expect(at('rlAtW[5] += rlAtTop * rlAtA.g * rlAtLand.b;')).toBeLessThan(at('if (rlAtW[1] > 0.0) rlRockH = rlAntiTile4('));
  });

  it('reads no earth image: the earth is drawn with the grain of the ground it lies on, at the neutral height', () => {
    // Falsify: drop the `earth tap` splice in `terrain2BlendGlsl`: the earth image is hex-tiled again, three reads a pixel.
    expect(land.src).not.toContain('rlAntiTile4(uSoil');
    expect(land.src).not.toMatch(/texture(2D|Grad)\(uSoil,/);
    expect(soft.src).toContain('if (rlAtW[5] > 0.0) rlSoilH = rlAntiTile4(uSoil, ');
    // One slot is hex-tiled on a land ground: the rock (the grain route took scrub, grove and knoll). The open slot keeps
    // its image whole.
    expect(land.src.match(/ = rlAntiTile4\(/g)).toHaveLength(1);
    expect(land.src).toContain('if (rlAtW[1] > 0.0) rlRockH = rlAntiTile4(uRock, ');
    expect(soft.src.match(/ = rlAntiTile4\(/g)).toHaveLength(5);
    // Its grain is the open ground's on the plain and the rock's on a rock top (control A's G is 1 there), both already read
    // for their own slots; the factor is made after theirs and before the height blend reads it.
    // Falsify: make the earth's factor `rlF0` alone: a rock top's joints carry the sand's grain, which is 1 there (its taps
    // are skipped under rock), so the joints go flat.
    const at = (line: string): number => {
      const k = land.src.indexOf(line);
      expect(k, line).toBeGreaterThan(-1);
      return k;
    };
    expect(at('vec3 rlF1 = mix(vec3(1.0), rlRock, uRockStrength);')).toBeLessThan(at('vec3 rlF5 = mix(rlF0, rlF1, rlTop * rlA.g);'));
    expect(at('vec3 rlF0 = mix(vec3(1.0), rlSand, uSandStrength);')).toBeLessThan(at('vec3 rlF5 = mix(rlF0, rlF1, rlTop * rlA.g);'));
    expect(at('vec3 rlF5 = mix(rlF0, rlF1, rlTop * rlA.g);')).toBeLessThan(at('float rlT2W[6] = float[6](rlW0, rlW1, rlW2, rlW3, rlW4, rlW5);'));
    // The neutral height, whatever the slot's height flag says: the edge is cut on the other ground's relief alone.
    expect(land.src).toContain('vec4 rlSoilH = vec4(1.0, 1.0, 1.0, 0.500);');
    expect(T2_NO_HEIGHT).toBe(0.5);
  });

  it('reads no cover image: scrub, a grove\'s floor and a knoll take the open ground\'s grain, at the neutral height', () => {
    // Falsify: drop one stem from `LAND_GRAIN_SLOTS` (the knoll's, say): its image is hex-tiled again and its factor is its own.
    expect(LAND_GRAIN_SLOTS).toEqual([['Scrub', 2], ['Grove', 3], ['Knoll', 4]]);
    for (const [stem, slot] of LAND_GRAIN_SLOTS) {
      expect(land.src, stem).not.toContain(`rlAntiTile4(u${stem}`);
      expect(land.src, stem).not.toMatch(new RegExp(`texture2D\\(u${stem},`));
      expect(soft.src, stem).toContain(`if (rlAtW[${slot}] > 0.0) rl${stem}H = rlAntiTile4(u${stem}, `);
      // The grain is the open ground's, strength and all, so the cover's own strength uniform is read nowhere.
      expect(land.src, stem).toContain(`vec3 rlF${slot} = rlF0;`);
      expect(land.src, stem).not.toContain(`u${stem}Strength)`);
      // The neutral height, whatever the slot's height flag says.
      expect(land.src, stem).toContain(`vec4 rl${stem}H = vec4(1.0, 1.0, 1.0, 0.500);`);
    }
    // The knoll's image is read in one place still: the road's grain, inside the road block.
    expect(land.src.match(/textureGrad\(uKnoll, /g)).toHaveLength(1);
    expect(land.src).toContain('textureGrad(uKnoll, rlGrainUv, rlGrainDx, rlGrainDy)');
    expect(land.src).not.toMatch(/textureGrad\(u(Scrub|Grove), /);
    // Each factor is made after the open ground's and before the height blend and the albedo sum read it.
    const at = (line: string): number => {
      const k = land.src.indexOf(line);
      expect(k, line).toBeGreaterThan(-1);
      return k;
    };
    for (const [, slot] of LAND_GRAIN_SLOTS) {
      expect(at('vec3 rlF0 = mix(vec3(1.0), rlSand, uSandStrength);')).toBeLessThan(at(`vec3 rlF${slot} = rlF0;`));
      expect(at(`vec3 rlF${slot} = rlF0;`)).toBeLessThan(at(`  + rlW${slot} * (rlF${slot} - 1.0)`));
    }
    // And the open ground's grain is READ where a cover is drawn, or the cover would be flat (the taps' skip gives 1).
    // Falsify: put the open taps' condition back to open ground alone (`rlAtTop * rlAtA.r`): no line below is found.
    expect(land.src).toContain('if (rlAtTop * (rlAtA.r + rlAtA.b + rlAtA.a + rlAtB.r) > 0.0) {');
    // A terrain2 map without the land block keeps its three images.
    expect(soft.src.match(/ = rlAntiTile4\(/g)).toHaveLength(5);
  });

  it('taps the open ground\'s two images only where open ground or a cover is drawn, and writes the earth\'s skip weight only where the field holds earth or a pocket', () => {
    // Falsify: drop the `open taps` splice in `terrain2BlendGlsl`: the two taps run on every pixel, a rock top's included.
    const open = land.src.indexOf('if (rlAtTop * (rlAtA.r + rlAtA.b + rlAtA.a + rlAtB.r) > 0.0) {');
    expect(open).toBeGreaterThan(-1);
    const close = land.src.indexOf('}', open);
    const body = land.src.slice(open, close);
    expect(body).toContain('textureGrad(uMottle, ');
    expect(body).toContain('textureGrad(uSand, ');
    // Both taps carry explicit gradients, so the branch is legal, and neither is read anywhere else.
    expect(land.src.match(/textureGrad\(uSand, /g)).toHaveLength(1);
    expect(land.src.match(/textureGrad\(uMottle, /g)).toHaveLength(1);
    expect(land.src).not.toMatch(/texture2D\(uSand, |texture2D\(uMottle, /);
    // The earth slot's skip weight is 1 where the field's earth value reaches the cut mask's lower edge (below it the earth
    // image has no weight: the cut mask is 0), plus a rock top's pocket. The two literals are the same number, 0.450.
    // Falsify: put the skip weight back to the value itself (`rlAtLand.r * rlAtTop`), or step it at 0.900.
    expect(land.src).toContain('rlAtTop * rlAtB.r, rlAtTop * rlAtA.r * rlAtSoil);\nrlAtW[5] += rlAtTop * rlAtA.g * rlAtLand.b;');
    expect(land.src).toContain('float rlAtSoil = step(0.450, rlAtLand.r) * rlAtTop;');
    expect(land.src).toContain('float rlSoilM = smoothstep(0.450, 0.900, rlAtLand.r) * rlTop;');
    // Nothing but the earth tap reads that weight: the open slot's own skip is the control's value.
    expect(land.src.match(/rlAtSoil/g)).toHaveLength(3);
    expect(land.src).not.toContain('rlAtW[0] >');
  });

  it('the move, as arithmetic: a rock top hands the pocket\'s share of its weight to earth, and none is made or lost', () => {
    // The program's three lines, restated: pocket = rock * b; rock -= pocket; soil += pocket.
    // Falsify: in `landMoves` return `soil` without `+ toSoil`: the sums below fall short by the pocket.
    for (const [rock, soil, pocket] of [[1, 0, 0.5], [0.5, 0.5, 0.3], [0, 1, 0.5], [1, 0, 0], [0.3, 0.2, 0.44]] as const) {
      const out = landMoves(rock, soil, pocket);
      expect(out.rock + out.soil).toBeCloseTo(rock + soil, 12);
      expect(out.rock).toBeCloseTo(rock * (1 - pocket), 12);
      expect(out.soil).toBeCloseTo(soil + rock * pocket, 12);
    }
    // A rock top in the strongest pocket, 0.5: half of the rock is earth; with no pocket nothing moves.
    expect(landMoves(1, 0, 0.5)).toEqual({ rock: 0.5, soil: 0.5 });
    expect(landMoves(1, 0, 0)).toEqual({ rock: 1, soil: 0 });
    // Open ground has no rock weight, so a pocket byte there would move nothing (and the field writes none).
    expect(landMoves(0, 0.3, 0.5)).toEqual({ rock: 0, soil: 0.3 });
  });
});

describe('GH-3392 land.ground "pasture": the limestone is its own program on top of the land one', () => {
  const landMat = new GroundMaterial({ terrain2: true, soilSoft: true, land: true });
  const limeMat = new GroundMaterial({ terrain2: true, soilSoft: true, land: true, limestone: true });
  const land = frag(landMat);
  const lime = frag(limeMat);

  it('has its own key and two uniforms, only on a land ground, and the node path knows the key', () => {
    // Falsify: drop `LAND_LIME_KEY` from `customProgramCacheKey`: both grounds would share one program.
    expect(limeMat.customProgramCacheKey()).toBe('rl-ground-t2-soft-land-lime');
    expect(new GroundMaterial({ terrain2: true, soilSoft: true, limestone: true }).customProgramCacheKey()).toBe('rl-ground-t2-soft');
    expect(landMat.uniforms.uLandRock).toBeUndefined();
    expect(land.src).not.toContain('uLandRock');
    // Falsify: drop the key from `legacyTwinSlot`: the node path hides the ground.
    expect(legacyTwinSlot(limeMat)).toBe('ground');
    expect(() => terrain2BlendGlsl(undefined, true, false, true)).toThrow(/land field/);
  });

  it('takes the four tones through setLandTones, and draws no stone until it is handed one', () => {
    // Falsify: write the joint's strength 0 whatever was asked.
    expect((limeMat.uniforms.uLandRock.value as THREE.Vector4).w).toBe(0);
    setLandTones(limeMat.uniforms, { landRock: '#808080', landRockStrength: 0.9, landJoint: '#808080', landJointStrength: 0.4 });
    for (const [name, w] of [['uLandRock', 0.9], ['uLandJoint', 0.4]] as const) {
      const v = (limeMat.uniforms[name].value as THREE.Vector4).toArray();
      expect(v[3], name).toBe(w);
      for (const c of v.slice(0, 3)) expect(c, name).toBeCloseTo(0.2158, 3);
    }
  });

  it('adds these lines to the land program and takes none away', () => {
    // Falsify: any edit to the limestone splices in `terrain2BlendGlsl`.
    const a = land.src.split('\n');
    const b = lime.src.split('\n');
    expect(a.filter((line) => !b.includes(line))).toEqual([]);
    expect(b.filter((line) => !a.includes(line))).toEqual([
      'uniform vec4 uLandRock; uniform vec4 uLandJoint;',
      'rlAtW[1] += rlAtTop * rlAtA.r * rlAtLand.a;',
      'float rlLime = rlW0 * rlAtLand.a * rlTop;',
      'rlW0 -= rlLime;',
      'rlW1 += rlLime;',
      'rlLime /= max(rlW1, 1e-4);',
      'float rlJoint = uLandJoint.a * (1.0 - smoothstep(0.350, 0.550, rlRockH.a));',
      'diffuseColor.rgb = mix(diffuseColor.rgb, mix(uLandRock.rgb, uLandJoint.rgb, rlJoint), uLandRock.a * rlLime * rlW1);',
    ]);
  });
});
