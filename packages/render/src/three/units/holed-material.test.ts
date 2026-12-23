/**
 * GH-1197 P4: the holed clone and its hook. The GLSL itself is checked against `glslangValidator` in the PR (no GL in
 * this suite); here: what the clone is, what the hook splices, and that the shader spells the module's constants.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { HOLE_CAP, HOLE_SHAPE_ID, addHole, holeSpecOf } from './building-holes';
import { MUNITIONS } from '../munitions';
import { BuildingHoleMaterials, HOLES_PARS_GLSL, HOLES_PROGRAM_KEY, holesShaderHook } from './holed-material';

const colors = {
  lip: new THREE.Color(0.5, 0.4, 0.3),
  scar: new THREE.Color(0.8, 0.75, 0.65),
  rebar: new THREE.Color(0.6, 0.3, 0.18),
  halo: new THREE.Color(0.1, 0.1, 0.1),
  crack: new THREE.Color(0.01, 0.01, 0.01),
  interior: new THREE.Color(0.02, 0.02, 0.03),
};

describe('BuildingHoleMaterials', () => {
  it('clones each base once, double-sided, keyed rl-holes on top of the base key, and leaves the base alone', () => {
    const base = new THREE.MeshStandardMaterial({ color: 0xc8b494 });
    base.customProgramCacheKey = () => 'rl-soot';
    const mats = new BuildingHoleMaterials(colors);
    const a = mats.materialFor(base);
    expect(a).not.toBe(base);
    expect(mats.materialFor(base)).toBe(a);
    expect(mats.size).toBe(1);
    expect(a.side).toBe(THREE.DoubleSide);
    expect(base.side).toBe(THREE.FrontSide);
    expect(a.customProgramCacheKey()).toBe(`rl-soot|${HOLES_PROGRAM_KEY}`);
    expect((a as THREE.MeshStandardMaterial).color.getHex()).toBe(0xc8b494);
    expect(mats.owns(a)).toBe(true);
    expect(mats.owns(base)).toBe(false);
    mats.dispose();
  });

  it('passes a material it cannot hook through unchanged', () => {
    const basic = new THREE.MeshBasicMaterial();
    const mats = new BuildingHoleMaterials(colors);
    expect(mats.materialFor(basic)).toBe(basic);
    expect(mats.size).toBe(0);
    mats.dispose();
  });

  it('writes the holes into ONE uniform set the colour clones and the depth material share', () => {
    const mats = new BuildingHoleMaterials(colors);
    // The tank round's row (GH-1947): coursed, half-width 0.13 (C.w), half-height 0.21 (S.x), soot 0.62 (S.z), six cracks at 1.5 (K).
    const row = MUNITIONS.classes.tank_gun!.hole!;
    mats.setHoles(addHole([], { c: [1, 2, 3], axis: [0, 0, 1], seed: 9, spec: holeSpecOf(row) }));
    expect(mats.uniforms.uRlHoleN.value).toBe(1);
    expect(mats.uniforms.uRlHoleC.value[0].toArray()).toEqual([1, 2, 3, 0.13]);
    expect(mats.uniforms.uRlHoleA.value[0].toArray()).toEqual([0, 0, 1, 9]);
    expect(mats.uniforms.uRlHoleS.value[0].toArray()).toEqual([0.21, HOLE_SHAPE_ID.coursed, 0.62, 0]);
    expect(mats.uniforms.uRlHoleK.value[0].toArray()).toEqual([4, 0.8, 0, 0]);
    expect(mats.uniforms.uRlHoleC.value).toHaveLength(HOLE_CAP);
    expect(mats.uniforms.uRlHoleS.value).toHaveLength(HOLE_CAP);
    expect(mats.uniforms.uRlHoleK.value).toHaveLength(HOLE_CAP);
    // The hook hands the SAME objects to a compiled program.
    const base = new THREE.MeshStandardMaterial();
    const holed = mats.materialFor(base);
    const shader = { uniforms: {} as Record<string, unknown>, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    holed.onBeforeCompile(shader as never, {} as never);
    expect(shader.uniforms.uRlHoleC).toBe(mats.uniforms.uRlHoleC);
    expect(shader.uniforms.uRlHoleS).toBe(mats.uniforms.uRlHoleS);
    expect(shader.uniforms.uRlHoleK).toBe(mats.uniforms.uRlHoleK);
    const depth = { uniforms: {} as Record<string, unknown>, vertexShader: THREE.ShaderLib.depth.vertexShader, fragmentShader: THREE.ShaderLib.depth.fragmentShader };
    mats.depth.onBeforeCompile(depth as never, {} as never);
    expect(depth.uniforms.uRlHoleC).toBe(mats.uniforms.uRlHoleC);
    expect(depth.uniforms.uRlHoleK).toBe(mats.uniforms.uRlHoleK);
    expect(depth.fragmentShader).toContain('rlHoleApply();');
    expect(depth.fragmentShader).not.toContain('uRlInterior;\n  else');
    mats.dispose();
  });

  it("chains a base material's own hook before its own", () => {
    const base = new THREE.MeshStandardMaterial();
    const seen: string[] = [];
    base.onBeforeCompile = () => {
      seen.push('base');
    };
    const mats = new BuildingHoleMaterials(colors);
    const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    mats.materialFor(base).onBeforeCompile(shader as never, {} as never);
    expect(seen).toEqual(['base']);
    mats.dispose();
  });
});

describe('the hook', () => {
  it('cuts first in main, colours after the base colour, and carries the world position', () => {
    const out = holesShaderHook(THREE.ShaderLib.standard.vertexShader, THREE.ShaderLib.standard.fragmentShader, true);
    expect(out.vertex).toContain('vRlHoleW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    expect(out.fragment).toMatch(/void main\(\)\s*\{\n {2}rlHoleApply\(\);/);
    expect(out.fragment).toContain('#include <map_fragment>\n');
    expect(out.fragment.indexOf('if (!gl_FrontFacing) diffuseColor.rgb = uRlInterior;')).toBeGreaterThan(out.fragment.indexOf('#include <map_fragment>'));
  });
  it('throws when three no longer holds a splice point, rather than compiling a building with no holes', () => {
    expect(() => holesShaderHook('void main() {}', THREE.ShaderLib.standard.fragmentShader, true)).toThrow(/project_vertex/);
  });
  // PR 1221 review: the GLSL noise is the copy that DRAWS, so its lattice is pinned as text, line for line. The TS mirror's seam
  // test (building-holes.test.ts) cannot see a change here; this can. GH-1947: it takes a salt now (the edge, the soot streaks and the
  // spall edge are three noises).
  it('the GLSL noise is the periodic lattice the TypeScript mirror tests: pinned line for line', () => {
    const start = HOLES_PARS_GLSL.indexOf('float rlHoleNoise(float theta, int seed, int salt) {');
    const end = HOLES_PARS_GLSL.indexOf('float rlHolePolyEdge(');
    expect(start).toBeGreaterThan(0);
    const body = HOLES_PARS_GLSL.slice(start, end).trim().split('\n').map((l) => l.trim());
    expect(body).toEqual([
      'float rlHoleNoise(float theta, int seed, int salt) {',
      'float turn = fract(theta / 6.283185307179586);',
      'float sum = 0.0;',
      'float norm = 0.0;',
      'float amp = 1.0;',
      'for (int o = 0; o < 4; o++) {',
      'int cells = 4 << o;',
      'float u = turn * float(cells);',
      'int i0 = int(floor(u)) % cells;',
      'int i1 = (i0 + 1) % cells;',
      'float fr = u - floor(u);',
      'float s = fr * fr * (3.0 - 2.0 * fr);',
      'float a = rlHoleHash(i0, seed * 128 + salt + o);',
      'float b = rlHoleHash(i1, seed * 128 + salt + o);',
      'sum += amp * mix(a, b, s);',
      'norm += amp;',
      'amp *= 0.5;',
      '}',
      'return sum / norm;',
      '}',
    ]);
  });

  it('spells the module constants: the cap, the depth, the early-out, the photographs\' polygons and teeth, the lip', () => {
    expect(HOLES_PARS_GLSL).toContain(`uniform vec4 uRlHoleC[${HOLE_CAP}];`);
    expect(HOLES_PARS_GLSL).toContain(`uniform vec4 uRlHoleS[${HOLE_CAP}];`);
    expect(HOLES_PARS_GLSL).toContain(`uniform vec4 uRlHoleK[${HOLE_CAP}];`);
    expect(HOLES_PARS_GLSL).toContain('if (abs(ax) >= 0.6 && !deep) continue;');
    expect(HOLES_PARS_GLSL).toContain('bool deep = roof && ax <= -0.1 && ax > -3.0;');
    expect(HOLES_PARS_GLSL).toContain('if (rhoT >= max(max(soot * 2.75, spall), ext * (2.4 + crackReach))) continue;');
    // GH-1947, the photographs (explosion-physics 7.6.1): the shard (7 vertices, 0.55-1.65, stretched to 1.8, stepped from 0.12 t on a
    // wall and slid up to half a block a course), the bay (5, 0.65-1.5), 24 teeth of 0.3, the straight chords between vertices.
    expect(HOLES_PARS_GLSL).toContain('vec2 pa = rlHolePoly(x + slide, yq, hw, hh, mu, mv, seed, 7.0, 0.55, 1.1);');
    expect(HOLES_PARS_GLSL).toContain('float se = sqrt(1.0 + 0.8 * rlHoleHash(1, seed * 128 + 33));');
    expect(HOLES_PARS_GLSL).toContain('bool stepped = !roof && 0.12 < hh;');
    expect(HOLES_PARS_GLSL).toContain('float slide = stepped ? (rlHoleHash(jc, seed * 128 + 108) - 0.5) * 0.13 : 0.0;');
    expect(HOLES_PARS_GLSL).toContain('vec2 pb = rlHolePoly(x, y, hw, hh, 1.0, 1.0, seed, 5.0, 0.8, 1.0);');
    expect(HOLES_PARS_GLSL).toContain('return 1.0 - 0.3 * rlHoleHash(int(cell), seed * 128 + 37);');
    expect(HOLES_PARS_GLSL).toContain('float u = fract(theta / 6.283185307179586) * 24.0;');
    expect(HOLES_PARS_GLSL).toContain('${f(HOLE_SPALL_R_SPAN)}) * rlHoleTeeth(th, seed);'.replace('${f(HOLE_SPALL_R_SPAN)}', '0.7'));
    expect(HOLES_PARS_GLSL).toContain('return r0 * r1 * sin(d) / (r0 * sin(phi) + r1 * sin(d - phi));');
    expect(HOLES_PARS_GLSL).toContain('for (int o = 0; o < 4; o++)');
    expect(HOLES_PARS_GLSL).toContain('if (!gone && od < 0.03 && !wallCut) rlHoleTint = vec4(uRlLip, 1.0);');
  });

  it('the coursed edge is quantised in the GLSL: rows of 0.08 t, snapped to 0.065 t, never under one step, jittered per row', () => {
    expect(HOLES_PARS_GLSL).toContain('float j = floor(y / 0.08);');
    expect(HOLES_PARS_GLSL).toContain('float wq = max(0.065 * floor(ell / 0.065 + 0.5 + jit), 0.065);');
    expect(HOLES_PARS_GLSL).toContain('float jit = (rlHoleHash(jc, seed * 128 + 96) - 0.5) * 1.5;');
    expect(HOLES_PARS_GLSL).toContain('gone = inRange && abs(x) < wq;');
  });

  it('the cut in the GLSL: the head and sill one jitter each, each course\'s jamb chipped up to 0.04 t at its joint, square corners', () => {
    expect(HOLES_PARS_GLSL).toContain('cutChipH = rlHoleHash(jc, seed * 128 + (x < 0.0 ? 108 : 109));');
    expect(HOLES_PARS_GLSL).toContain('float hx = hw + (cutChipH - 0.5) * 0.08;');
    expect(HOLES_PARS_GLSL).toContain('float hy = hh + 0.01 * rlHoleHash(y < 0.0 ? 0 : 1, seed * 128 + 101);');
    expect(HOLES_PARS_GLSL).toContain('gone = cutDx < 0.0 && cutDy < 0.0;');
  });

  it('the bars in the GLSL (S76, GH-1971): one every 0.07 t, 45% kept, stubs broken 0.3-1.0 extents in, kinked and HANGING, 0.3 of it on the camera\'s half, rust with a dark core, shown outside only at the 0.06 t rim', () => {
    expect(HOLES_PARS_GLSL).toContain('bool bar = stub || (rebarOn && !gone && od < 0.06 && (onX || onY));');
    expect(HOLES_PARS_GLSL).toContain('float ixb = floor(x / 0.07 + 0.5);');
    expect(HOLES_PARS_GLSL).toContain('bool stub = rebarOn && gone && ((onX && inDist < lenX) || (onY && inDist < lenY));');
    expect(HOLES_PARS_GLSL).toContain('float nearF = x * 1.2247448713915892 + y * 1.2247448713915892 > 0.0 ? 0.3 : 1.0;');
    expect(HOLES_PARS_GLSL).toContain('float sag = max(inDist - 0.02, 0.0);');
    expect(HOLES_PARS_GLSL).toContain('float lenX = max(ext * (0.3 + 0.7 * rlHoleHash(icx, seed * 128 + 44)), 0.12) * nearF;');
    expect(HOLES_PARS_GLSL).toContain('float bendX = 4.0 * (rlHoleHash(icx, seed * 128 + 46) - 0.5) * sag;');
    expect(HOLES_PARS_GLSL).toContain('float hangX = 0.9797958971132714 * (0.5 + 0.5 * rlHoleHash(icx, seed * 128 + 49)) * (sag * sag / lenX);');
    expect(HOLES_PARS_GLSL).toContain('float dlX = abs(x - bendX - hangX - ixb * 0.07);');
    expect(HOLES_PARS_GLSL).toContain('bool onX = dlX < 0.012 && keptX;');
    expect(HOLES_PARS_GLSL).toContain('bool coreX = dlX < 0.006 && keptX;');
    expect(HOLES_PARS_GLSL).toContain('if (gone && !stub && !rubble && !deep && (onFace || abs(ax) < 0.1)) discard;');
    expect(HOLES_PARS_GLSL).toContain('if (bar) rlHoleTint = vec4((coreX || coreY) ? uRlCrack : uRlRebar, 1.0);');
    expect(HOLES_PARS_GLSL).toContain('uniform vec3 uRlRebar;');
  });

  it('the crack lines, the scar and the rubble in the GLSL (RL Old Mac\'s review): broken at 0.5, a light crater, the sill heap', () => {
    expect(HOLES_PARS_GLSL).toContain('bool dash = rlHoleHash(int(clamp(floor(od / 0.025), 0.0, 63.0)) + 64 * k, seed * 128 + 38) < 0.6;');
    expect(HOLES_PARS_GLSL).toContain('if (crackMark > 0.5 && rlHoleTint.a < 0.5) rlHoleTint = vec4(uRlCrack, 0.5);');
    expect(HOLES_PARS_GLSL).toContain('rlHoleTint = vec4(uRlScar, 0.85);');
    expect(HOLES_PARS_GLSL).toContain('bool rubble = shape == 2 && gone && ry < 0.06 && rlHoleHash(rcell, seed * 128 + 42) < 0.55;');
    expect(HOLES_PARS_GLSL).toContain('uniform vec3 uRlScar;');
  });

  it('the pitted shape discards nothing in the GLSL: no `gone` assignment for shape 0, and 6 + floor(5 h) pits', () => {
    expect(HOLES_PARS_GLSL).toContain('if (shape == 0) {');
    expect(HOLES_PARS_GLSL).toContain('int pitN = 6 + int(floor(rlHoleHash(0, seed * 128 + 102) * 5.0));');
    expect(HOLES_PARS_GLSL).toContain('bool gone = false;');
    // The four shapes with an opening are the only ones that set `gone`.
    const sets = HOLES_PARS_GLSL.split('\n').filter((l) => /\bgone = /.test(l) && !l.includes('bool gone'));
    expect(sets).toHaveLength(4);
  });

  it('the soot in the GLSL: a near-black SMEAR (S75) DOWN a wall within +-0.6 rad, hashed on a roof, 0.5x up and 2.5x along, a lobed sharp edge, only where no mark is; the dark floor', () => {
    expect(HOLES_PARS_GLSL).toContain('float fanAt = roof ? fanH * 6.283185307179586 : -1.5707963267948966 + (fanH - 0.5) * 1.2;');
    expect(HOLES_PARS_GLSL).toContain('float reachS = soot * ((roof ? 0.7 : 0.5) + (roof ? 0.6 : 2.0) * fc);');
    expect(HOLES_PARS_GLSL).toContain('float n1 = rlHoleNoise(th, seed, 8);');
    expect(HOLES_PARS_GLSL).toContain('float n4 = rlHoleNoise(th * 4.0, seed, 8);');
    expect(HOLES_PARS_GLSL).toContain('float edgeS = reachS * (0.45 + 0.35 * n1 + 0.2 * n4);');
    expect(HOLES_PARS_GLSL).toContain('float fall = 1.0 - min(rhoT / max(edgeS, 0.000001), 1.0);');
    expect(HOLES_PARS_GLSL).toContain('float sootA = rhoT < edgeS ? 1.0 * (0.75 + 0.25 * fall) : 0.0;');
    expect(HOLES_PARS_GLSL).toContain('float core = min(fall * 2.0, 1.0);');
    expect(HOLES_PARS_GLSL).toContain('if (rlHoleTint.a < 0.5 && sootA > 0.0) rlHoleTint = vec4(mix(uRlHalo, uRlCrack, core), sootA);');
    // GH-3031: a wall cut's marks, as literals: no lip, fresh stone where a stone broke, soft soot patches in streaks.
    expect(HOLES_PARS_GLSL).toContain('bool wallCut = shape == 3 && !roof;');
    expect(HOLES_PARS_GLSL).toContain('float headU = clamp(floor(x / 0.065), -15.0, 15.0);');
    expect(HOLES_PARS_GLSL).toContain('bool cutFresh = wallCut && od < 0.045 && ((cutDy < 0.0 && cutChipH > 0.8) || (y > 0.0 && cutDx < 0.0 && rlHoleHash(int(headU) + 16, seed * 128 + 110) < 0.2));');
    expect(HOLES_PARS_GLSL).toContain('bool inSpall = cutFresh || (spall > 0.0 && (roof ? od < roofRim : rhoT < spallEdge));');
    expect(HOLES_PARS_GLSL).toContain('float cutLow = clamp(0.5 - y / (hh * 2.0), 0.0, 1.0);');
    expect(HOLES_PARS_GLSL).toContain('float rectOut = length(vec2(max(rectX, 0.0), max(rectY, 0.0)));');
    expect(HOLES_PARS_GLSL).toContain('float cutCorner = max(1.0 - abs(rectX) / hw, 0.0) * max(1.0 - abs(rectY) / hw, 0.0);');
    expect(HOLES_PARS_GLSL).toContain('float cutW = min(clamp((n1 - 0.42) * 6.0, 0.0, 1.0) * (0.35 + 0.65 * cutLow) + 1.0 * cutCorner * n1, 1.0);');
    expect(HOLES_PARS_GLSL).toContain('float cutReach = soot * (0.4 + 0.6 * cutW) * min(0.25 + 2.2 * n4 * n4, 1.4);');
    expect(HOLES_PARS_GLSL).toContain('float cutFade = 1.0 - min(rectOut / max(cutReach, 0.000001), 1.0);');
    expect(HOLES_PARS_GLSL).toContain('sootA = 0.75 * cutW * cutFade * sqrt(cutFade);');
    expect(HOLES_PARS_GLSL).toContain('core = 0.0;');
    expect(HOLES_PARS_GLSL).toContain('rlHoleTint = vec4(light ? mix(uRlCrack, uRlInterior, 0.5) : uRlCrack, 1.0);');
  });
});
