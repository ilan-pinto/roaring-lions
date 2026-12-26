/**
 * SPIKE (`&terrain2`): the legacy terrain2 ground program (`mesh.ts`, `TERRAIN2_HEADER_GLSL`, `terrain2BlendGlsl`), read through the
 * same `onBeforeCompile` seam as `mesh.anti-tile.test.ts` (whose frozen flag-off digests also cover this change: a plain
 * `GroundMaterial` must still compile the pre-spike program). Each spec names its one-line falsification.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GroundMaterial, LAND_HEADER_GLSL, TERRAIN2_HEADER_GLSL, terrain2BlendGlsl } from './mesh';
import { landMoves } from './land-field';
import { buildMacroField } from './control-map';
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

describe('MOCK (GH-3187, &calmground): the soft soil tone is its own program, and absent it the terrain2 program is untouched', () => {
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

describe('MOCK (GH-3187, &calmground round 2): the land field is its own program on top of the soft one', () => {
  const softMat = new GroundMaterial({ terrain2: true, soilSoft: true });
  const landMat = new GroundMaterial({ terrain2: true, soilSoft: true, land: true });
  const soft = frag(softMat);
  const land = frag(landMat);

  it('has its own key and its own three uniforms, and only on a soft terrain2 ground', () => {
    // Falsify: drop `LAND_KEY` from `customProgramCacheKey`: the land ground shares rl-ground-t2-soft and one program is drawn for both.
    expect(landMat.customProgramCacheKey()).toBe('rl-ground-t2-soft-land');
    expect(softMat.customProgramCacheKey()).toBe('rl-ground-t2-soft');
    expect(new GroundMaterial({ terrain2: true, land: true }).land).toBe(false);
    expect(new GroundMaterial({ terrain2: true, land: true }).customProgramCacheKey()).toBe('rl-ground-t2');
    expect(new GroundMaterial({ land: true }).customProgramCacheKey()).toBe('rl-ground');
    for (const u of ['uLand', 'uStoneTone', 'uPaleTone']) {
      expect(land.uniforms[u], u).toBeDefined();
      expect(soft.uniforms[u], `the soft ground has ${u}`).toBeUndefined();
    }
    expect(land.src).toContain(LAND_HEADER_GLSL);
    expect(soft.src).not.toContain('uLand');
    // Until the renderer binds a map's field, the one bound asks for nothing: a neutral soil value, no stone, pocket or pale.
    expect(Array.from((landMat.uniforms.uLand.value as THREE.DataTexture).image.data as Uint8Array)).toEqual([128, 0, 0, 0]);
    expect(() => terrain2BlendGlsl(undefined, false, true)).toThrow(/soft soil/);
  });

  it('differs from the soft program by these lines and no other', () => {
    // Falsify: any edit to the land splices in `terrain2BlendGlsl` (drop `+ rlPocket`, or read `rlLand.b` for the stone).
    const a = soft.src.split('\n');
    const b = land.src.split('\n');
    expect(b.filter((line) => !a.includes(line))).toEqual([
      'uniform sampler2D uLand; uniform vec3 uStoneTone; uniform vec3 uPaleTone;',
      'float rlAtSoil = smoothstep(0.150, 0.450, (texture2D(uLand, vRlWorldXZ / uMapSize).r * 255.0 - 128.0) / 127.0 + uSoilBias) * rlAtTop;',
      'vec4 rlAtLand = texture2D(uLand, vRlWorldXZ / uMapSize);',
      'rlAtW[1] += rlAtTop * rlAtA.r * rlAtLand.g;',
      'rlAtW[5] += rlAtTop * rlAtA.g * rlAtLand.b;',
      'float rlSoilM = smoothstep(0.150, 0.450, (texture2D(uLand, rlCtlUv).r * 255.0 - 128.0) / 127.0 + uSoilBias) * rlTop;',
      'float rlSoilWide = rlW0 * smoothstep(0.220, 0.380, (texture2D(uLand, rlCtlUv).r * 255.0 - 128.0) / 127.0 + uSoilBias) * rlTop;',
      'vec4 rlLand = texture2D(uLand, rlCtlUv);',
      'float rlStone = rlLand.g * rlTop;',
      'float rlPocket = rlW1 * rlLand.b * rlTop;',
      'rlW1 = rlW1 - rlPocket + (rlW0 + rlW5) * rlStone;',
      'rlW0 *= (1.0 - rlStone);',
      'rlW5 = rlW5 * (1.0 - rlStone) + rlPocket;',
      'diffuseColor.rgb = mix(diffuseColor.rgb, uStoneTone, 0.700 * rlW1 * rlTop * (1.0 - rlA.g));',
      'diffuseColor.rgb = mix(diffuseColor.rgb, uPaleTone, 0.500 * rlLand.a * rlW0);',
      'diffuseColor.rgb = mix(diffuseColor.rgb, uSoilTone, mix(0.350 * mix(rlW5, rlSoilWide * (1.0 - rlStone) * (1.0 - rlRoadSurf), 0.750), 0.550 * rlW5, rlTop * rlA.g));',
    ]);
    expect(a.filter((line) => !b.includes(line))).toEqual([
      'float rlAtSoil = smoothstep(0.150, 0.450, (texture2D(uMacro, vRlWorldXZ / uMapSize).r * 255.0 - 128.0) / 127.0 + uSoilBias) * rlAtTop;',
      'float rlSoilM = smoothstep(0.150, 0.450, (texture2D(uMacro, rlCtlUv).r * 255.0 - 128.0) / 127.0 + uSoilBias) * rlTop;',
      'float rlSoilWide = rlW0 * smoothstep(0.220, 0.380, (texture2D(uMacro, rlCtlUv).r * 255.0 - 128.0) / 127.0 + uSoilBias) * rlTop;',
      'diffuseColor.rgb = mix(diffuseColor.rgb, uSoilTone, 0.550 * mix(rlW5, rlSoilWide * (1.0 - rlRoadSurf), 0.750));',
    ]);
    expect(terrain2BlendGlsl(undefined, true)).toBe(terrain2BlendGlsl(undefined, true, false));
  });

  it('reads the macro field once, for the broad tone it always drove, and the land field in a fixed order', () => {
    // Falsify: leave one soil mask on the macro field (make `SOIL_MACRO_READ` match the prelude's read only): the build throws on its count of 3.
    expect(land.src.match(/texture2D\(uMacro, /g)).toHaveLength(1);
    expect(land.src).toContain('float rlM = (texture2D(uMacro, rlCtlUv).r * 255.0 - 128.0) / 127.0 * uMacroAmp;');
    // The moves come after the soil split and before the height blend; the tones after the road has taken its share.
    const at = (line: string): number => {
      const k = land.src.indexOf(line);
      expect(k, line).toBeGreaterThan(-1);
      return k;
    };
    expect(at('rlW0 = rlW0 * (1.0 - rlSoilM);')).toBeLessThan(at('vec4 rlLand = texture2D(uLand, rlCtlUv);'));
    expect(at('rlW5 = rlW5 * (1.0 - rlStone) + rlPocket;')).toBeLessThan(at('float rlT2W[6] = float[6](rlW0, rlW1, rlW2, rlW3, rlW4, rlW5);'));
    expect(at('rlW5 *= (1.0 - rlRoadSurf);')).toBeLessThan(at('diffuseColor.rgb = mix(diffuseColor.rgb, uStoneTone'));
    // The skip weights learn of both moves BEFORE the first tap that reads them.
    expect(at('rlAtW[5] += rlAtTop * rlAtA.g * rlAtLand.b;')).toBeLessThan(at('if (rlAtW[1] > 0.0) rlRockH = rlAntiTile4('));
  });

  it('the two moves, as arithmetic: weight is handed over and never made or lost', () => {
    // The program's three lines, restated: pocket = rock * b; rock = rock - pocket + (open + soil) * g; open *= 1 - g; soil = soil * (1 - g) + pocket.
    // Falsify: in `landMoves` return `soil * (1 - stone)` without `+ toSoil`: the sums below fall short by the pocket.
    for (const [open, rock, soil, stone, pocket] of [[0.7, 0, 0.3, 0.4, 0], [0, 1, 0, 0, 0.62], [0.5, 0.5, 0, 0.3, 0.5], [1, 0, 0, 0, 0], [0.2, 0.3, 0.5, 0.85, 0.62]] as const) {
      const out = landMoves(open, rock, soil, stone, pocket);
      expect(out.open + out.rock + out.soil).toBeCloseTo(open + rock + soil, 12);
      expect(out.open).toBeCloseTo(open * (1 - stone), 12);
      expect(out.soil).toBeCloseTo(soil * (1 - stone) + rock * pocket, 12);
    }
    // Open ground beside a cliff, 0.4 stone: 0.4 of the open ground and of its earth is rock now.
    expect(landMoves(0.7, 0, 0.3, 0.4, 0)).toEqual({ open: 0.7 * 0.6, rock: 0.4, soil: 0.3 * 0.6 });
    // A rock top in a pocket of 0.62: that share of the rock is earth; with no pocket nothing moves.
    expect(landMoves(0, 1, 0, 0, 0.62)).toEqual({ open: 0, rock: 1 - 0.62, soil: 0.62 });
    expect(landMoves(0, 1, 0, 0, 0)).toEqual({ open: 0, rock: 1, soil: 0 });
  });
});
