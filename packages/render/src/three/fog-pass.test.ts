/**
 * Task 10, spec 5-6: the depth-reading half of fog of war. Constructing the
 * pass builds a `ShaderMaterial` and a `FullScreenQuad` -- both plain JS
 * objects until something renders them -- so the constants, the uniform
 * plumbing and the shader SOURCE are all reachable headless. What the shader
 * actually paints is the browser check in this task's own report; what this
 * file pins is that the source still does the two things the whole design
 * rests on: reconstruct world XZ from depth, and leave the clear colour
 * alone.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  FogOfWarPass,
  FOG_NEVER_SEEN,
  FOG_EXPLORED,
  FOG_OFFMAP_FADE_TILES,
  FOG_TINT_HEX,
} from './fog-pass';
import { FOG_FLOOR_OF_EXPLORED, FOG_NEVER_SEEN_FLOOR_LINEAR, FOG_NEVER_SEEN_FLOOR_SRGB } from './fog-spec';
import { hexToLinear, WORLD_PER_LEVEL } from './terrain/shared';
import { HAZE_FORWARD, HAZE_LOW, HAZE_LOW_LEVELS, HAZE_RAMP_TILES } from './haze';
import {
  SHIMMER_K1, SHIMMER_K2, SHIMMER_KX, SHIMMER_MAX_OFFSET_PX, SHIMMER_MAX_SITES, SHIMMER_NORM,
  SHIMMER_VERTICAL, SHIMMER_W1, SHIMMER_W2, shimmerSite,
} from './shimmer';

describe('FogOfWarPass', () => {
  it('carries the spec constants as uniforms and the tint as a LINEAR colour', () => {
    const pass = new FogOfWarPass(new THREE.Texture(), 48, 48);
    expect(FOG_NEVER_SEEN).toBe(0.85);
    expect(FOG_EXPLORED).toBe(0.4);
    expect(pass.uniforms.uNeverSeen.value).toBe(FOG_NEVER_SEEN);
    expect(pass.uniforms.uExplored.value).toBe(FOG_EXPLORED);
    expect(pass.uniforms.uMapSize.value.toArray()).toEqual([48, 48]);
    // C2: defaults to 0 -- every shipped frame is a no-op on the on-map
    // maths, per the shader's own `mix(v, 1.0, uRevealAll)`.
    expect(pass.uniforms.uRevealAll.value).toBe(0);
    const [r] = hexToLinear(FOG_TINT_HEX);
    expect((pass.uniforms.uTint.value as THREE.Vector3).x).toBeCloseTo(r, 6);
    expect(pass.needsSwap).toBe(true);
  });

  it('updateCamera copies the inverse projection and world matrix', () => {
    const pass = new FogOfWarPass(new THREE.Texture(), 8, 8);
    const cam = new THREE.OrthographicCamera(-2, 2, 1, -1, 1, 10);
    cam.position.set(3, 4, 5);
    cam.updateMatrixWorld(true);
    cam.updateProjectionMatrix();
    pass.updateCamera(cam);
    expect((pass.uniforms.uInvProjection.value as THREE.Matrix4).toArray()).toEqual(
      cam.projectionMatrixInverse.toArray()
    );
    expect((pass.uniforms.uCameraWorld.value as THREE.Matrix4).toArray()).toEqual(cam.matrixWorld.toArray());
  });

  it('shader reconstructs world XZ from depth and skips the clear colour', () => {
    const pass = new FogOfWarPass(new THREE.Texture(), 8, 8);
    const frag = pass.material.fragmentShader;
    expect(frag).toContain('if (depth >= 1.0)');
    expect(frag).toContain('uInvProjection * clip');
    expect(frag).toContain('uCameraWorld * view');
    expect(frag).toContain('world.x / uMapSize.x, world.z / uMapSize.y');
  });

  it('fades ground OUTSIDE the map to never-seen, over one tile', () => {
    // The shroud is ClampToEdgeWrapping, so without this a single visible
    // tile on the border floods a whole quadrant of `terrain/skirt.ts`'s
    // ground with the edge tile's value -- a searchlight wedge that
    // photographed (175, 171, 160) sRGB against the (55, 52, 45) of the
    // shrouded skirt beside it.
    const pass = new FogOfWarPass(new THREE.Texture(), 8, 8);
    const frag = pass.material.fragmentShader;
    expect(FOG_OFFMAP_FADE_TILES).toBe(1.0);
    // The distance outside is measured in TILES, not in map fractions: a
    // fraction would make the fade a map-size-dependent distance, so the
    // same overhanging roof would be dimmed differently on a 32-tile map and
    // a 64-tile one.
    expect(frag).toContain('max(vec2(0.0), max(-tex, tex - vec2(1.0)))');
    expect(frag).toContain(
      `v *= 1.0 - clamp(length(outUv * uMapSize) / ${FOG_OFFMAP_FADE_TILES.toFixed(1)}, 0.0, 1.0);`
    );
    // It MULTIPLIES the sampled value rather than replacing it, so a point
    // exactly on the border is bit-identical to what it was before this
    // existed -- the whole reason nothing inside the map moved.
    expect(frag).toContain('float v = texture2D(uShroud, tex).r;');
  });
});

describe('uRevealAll (C2: reveal every on-map tile without disabling the pass)', () => {
  it('runs BEFORE the off-map fade, so ground past the border still fades rather than snapping to seen', () => {
    // The Phase 0 key-art plate capture (retired by the scene-host plan's
    // Task 7) used to hide the fog-of-war boundary by disabling this whole
    // pass (`setDebugLayerVisible('fog', false)`), which also
    // disabled `FOG_OFFMAP_FADE_TILES` and shipped a pale, unshrouded wedge
    // beyond the map edge in the key art. The fix leaves the pass enabled
    // and forces the SAMPLED value toward 1.0 instead -- ordering matters:
    // if this line ran AFTER the off-map multiply, a revealed off-map pixel
    // would read as seen no matter how far outside the map it was.
    const pass = new FogOfWarPass(new THREE.Texture(), 8, 8);
    const frag = pass.material.fragmentShader;
    expect(frag).toContain('uniform float uRevealAll;');
    expect(frag).toContain('v = mix(v, 1.0, uRevealAll);');
    const revealIdx = frag.indexOf('v = mix(v, 1.0, uRevealAll);');
    const offMapIdx = frag.indexOf('v *= 1.0 - clamp(length(outUv * uMapSize)');
    expect(revealIdx).toBeGreaterThan(-1);
    expect(offMapIdx).toBeGreaterThan(-1);
    expect(revealIdx).toBeLessThan(offMapIdx);
  });
});

/**
 * The shader's reveal-plus-off-map maths, in JS, combining the two GLSL
 * lines pinned above so the numeric CLAIM (on-map always reads as seen; the
 * off-map fade is untouched) is checked rather than merely the source text.
 * `shroud` is the sampled shroud value before either term runs, matching
 * the shader's own `v`.
 */
function dimWithReveal(shroud: number, revealAll: number, tilesOutside: number): number {
  const revealed = shroud * (1 - revealAll) + 1.0 * revealAll; // mix(v, 1.0, uRevealAll)
  const fade = 1 - Math.min(1, Math.max(0, tilesOutside / FOG_OFFMAP_FADE_TILES));
  const v = revealed * fade;
  return v < 0.5
    ? FOG_NEVER_SEEN * (1 - v * 2) + FOG_EXPLORED * (v * 2)
    : FOG_EXPLORED * (1 - (v - 0.5) * 2);
}

describe('reveal-all combined with the off-map fade', () => {
  it('reads as fully seen (dim 0) anywhere ON the map, whatever the real shroud value', () => {
    for (const shroud of [0, 0.25, 0.5, 0.75, 1]) {
      expect(dimWithReveal(shroud, 1, 0)).toBeCloseTo(0, 6);
    }
  });

  it('leaves the off-map fade doing exactly what it does with reveal-all off', () => {
    // A tile beyond the border reads never-seen with reveal-all on OR off --
    // the fade has already driven v to 0 before dim is computed, so
    // uRevealAll's forced 1.0 never survives the multiply.
    expect(dimWithReveal(1, 1, FOG_OFFMAP_FADE_TILES)).toBeCloseTo(FOG_NEVER_SEEN, 6);
    expect(dimWithReveal(0, 0, FOG_OFFMAP_FADE_TILES)).toBeCloseTo(FOG_NEVER_SEEN, 6);
    // Halfway out, reveal-all's forced 1.0 fades linearly toward the border
    // exactly as a genuinely fully-seen shroud sample would.
    expect(dimWithReveal(1, 1, FOG_OFFMAP_FADE_TILES / 2)).toBeCloseTo(FOG_EXPLORED, 6);
  });

  it('is algebraically a no-op when uRevealAll is 0 -- the default, and every shipped frame', () => {
    for (const shroud of [0, 0.3, 0.6, 1]) {
      for (const tilesOutside of [0, 0.5, 2]) {
        const fade = 1 - Math.min(1, Math.max(0, tilesOutside / FOG_OFFMAP_FADE_TILES));
        const v = shroud * fade;
        const expected =
          v < 0.5 ? FOG_NEVER_SEEN * (1 - v * 2) + FOG_EXPLORED * (v * 2) : FOG_EXPLORED * (1 - (v - 0.5) * 2);
        expect(dimWithReveal(shroud, 0, tilesOutside)).toBeCloseTo(expected, 6);
      }
    }
  });
});

/**
 * The shader's off-map term, in JS, so the two claims about it are checked
 * rather than asserted from its source text alone. `tex` is the world
 * position in map fractions; the result is the multiplier applied to the
 * sampled shroud value.
 */
function offMapFade(tex: [number, number], mapSize: [number, number]): number {
  const outU = Math.max(0, Math.max(-tex[0], tex[0] - 1));
  const outV = Math.max(0, Math.max(-tex[1], tex[1] - 1));
  const tiles = Math.hypot(outU * mapSize[0], outV * mapSize[1]);
  return 1 - Math.min(1, Math.max(0, tiles / FOG_OFFMAP_FADE_TILES));
}

describe('the off-map fade', () => {
  it('is 1 everywhere on the map and 0 a tile beyond it', () => {
    const size: [number, number] = [48, 48];
    for (const t of [
      [0, 0],
      [0.5, 0.5],
      [1, 1],
      [0.5, 1],
    ] as [number, number][]) {
      expect(offMapFade(t, size), `on-map ${t.join(',')}`).toBe(1);
    }
    // One tile out on a 48-tile map is 1/48 of the map.
    expect(offMapFade([-1 / 48, 0.5], size)).toBeCloseTo(0, 6);
    expect(offMapFade([1 + 1 / 48, 0.5], size)).toBeCloseTo(0, 6);
    // ...and a long way out stays clamped at never-seen rather than going
    // negative and inverting the shroud.
    expect(offMapFade([-1, -1], size)).toBe(0);
  });

  it('is a distance in TILES, so map size does not change how far the fade reaches', () => {
    // A quarter tile out reads the same fraction on a 32-tile map and a
    // 64-tile one; expressing the fade in map fractions instead would make
    // it twice as wide on the smaller map.
    expect(offMapFade([-0.25 / 32, 0.5], [32, 32])).toBeCloseTo(0.75, 6);
    expect(offMapFade([-0.25 / 64, 0.5], [64, 64])).toBeCloseTo(0.75, 6);
  });
});

describe('the haze term (R-13, R-14)', () => {
  const pass = new FogOfWarPass(new THREE.DataTexture(new Uint8Array([255]), 1, 1, THREE.RedFormat), 48, 48);
  const src = pass.material.fragmentShader;
  it('carries the tested constants', () => {
    for (const k of [HAZE_RAMP_TILES, HAZE_LOW, HAZE_LOW_LEVELS]) expect(src).toContain(k.toFixed(4));
    // WORLD_PER_LEVEL is emitted as `toFixed(8)` (like HAZE_FORWARD below),
    // not `toFixed(4)`: a `toFixed(4)` prefix is not guaranteed to be a
    // substring of the 8-decimal literal, since rounding at 4 places can
    // carry differently than truncating the first 4 digits of 8.
    expect(src).toContain(WORLD_PER_LEVEL.toFixed(8));
  });
  // Delimited, so a constant cannot pass as a substring of a longer literal
  // ("2.0000" inside "12.0000"): each one is pinned in the expression it
  // belongs to, and the forward vector too.
  it('uses each constant where hazeAmount does', () => {
    expect(src).toContain(`rlAhead / ${HAZE_RAMP_TILES.toFixed(4)},`);
    // Pins the SIGN too, not just the presence of the divisor: `uHazeRef -
    // world.y / X` and `uHazeRef + world.y / X` both contain
    // `world.y / X;`, so a substring check on that fragment alone cannot
    // fail if the subtraction were flipped to addition. Include the operator
    // and the left-hand operand so the mutation is caught.
    expect(src).toContain(`uHazeRef - world.y / ${WORLD_PER_LEVEL.toFixed(8)};`);
    expect(src).toContain(`${HAZE_LOW.toFixed(4)} * clamp(`);
    expect(src).toContain(`rlBelow / ${HAZE_LOW_LEVELS.toFixed(4)},`);
    expect(src).toContain(`vec2(${HAZE_FORWARD[0].toFixed(8)}, ${HAZE_FORWARD[1].toFixed(8)})`);
  });
  it('hazes before the fog-of-war mix, and only where something was drawn', () => {
    const early = src.indexOf('if (depth >= 1.0)');
    // The haze MIX, not the first mention of `uHazeTint`: that is its
    // `uniform` declaration, which GLSL requires above `main()` and so
    // above the early-out, whatever order the maths runs in.
    const haze = src.indexOf('mix(color.rgb, uHazeTint, rlHaze)');
    const fog = src.indexOf('mix(color.rgb, shrouded, dim)');
    expect(early).toBeGreaterThanOrEqual(0);
    expect(haze).toBeGreaterThan(early);
    expect(fog).toBeGreaterThan(haze);
  });
  it('hazes nothing until configured', () => {
    expect(pass.uniforms.uHazeFar.value).toBe(0);
    expect(pass.uniforms.uHazeAmp.value).toBe(1);
    // The low-lying term's reference level defaults far below any authored
    // level (0-9) so it never contributes before `setHaze` runs -- pin the
    // actual default, not just the far/amp uniforms above.
    expect(pass.uniforms.uHazeRef.value).toBe(-1e4);
  });
  it('setHaze and setFocus write the uniforms', () => {
    pass.setHaze({ tint: [0.5, 0.4, 0.3], far: 0.12, refLevel: 2 });
    pass.setFocus(10, 20);
    expect(pass.uniforms.uHazeFar.value).toBe(0.12);
    expect(pass.uniforms.uHazeRef.value).toBe(2);
    expect(pass.uniforms.uHazeTint.value.toArray()).toEqual([0.5, 0.4, 0.3]);
    expect(pass.uniforms.uFocus.value.toArray()).toEqual([10, 20]);
  });
});

describe('the beam\'s heat shimmer (E6 chunk C)', () => {
  it('carries shimmer.ts\'s constants in the shader source, and is a no-op with no site', () => {
    const pass = new FogOfWarPass(new THREE.Texture(), 8, 8);
    const frag = pass.material.fragmentShader;
    // The skip: nothing in a frame without a beam reads the uniform array.
    expect(frag).toContain('if (uShimmerCount > 0)');
    expect(frag).toContain(`uniform vec4 uShimmer[${SHIMMER_MAX_SITES}];`);
    expect(frag).toContain(`rlD.y * ${SHIMMER_K1.toFixed(4)} + uShimmerTime * ${SHIMMER_W1.toFixed(4)}`);
    expect(frag).toContain(
      `rlD.y * ${SHIMMER_K2.toFixed(4)} - uShimmerTime * ${SHIMMER_W2.toFixed(4)} + rlD.x * ${SHIMMER_KX.toFixed(4)}`
    );
    expect(frag).toContain(`${SHIMMER_MAX_OFFSET_PX.toFixed(4)} / ${SHIMMER_NORM.toFixed(8)}`);
    expect(frag).toContain(`${SHIMMER_VERTICAL.toFixed(4)} * rlW2 * rlA`);
    // The offset is in pixels and the sample in UV: it is scaled by the pixel size, or it is a 1-UV jump.
    expect(frag).toContain('* uShimmerPx;');
    expect(pass.uniforms.uShimmerCount.value).toBe(0);
    expect(pass.uniforms.uShimmerAmp.value).toBe(1);
    expect(pass.uniforms.uShimmer.value).toHaveLength(SHIMMER_MAX_SITES);
  });

  it('samples the scene colour at the shimmered UV, BEFORE the haze and the shroud touch it', () => {
    const frag = new FogOfWarPass(new THREE.Texture(), 8, 8).material.fragmentShader;
    const sample = frag.indexOf('texture2D(tDiffuse, rlUv)');
    expect(sample).toBeGreaterThan(0);
    expect(frag).not.toContain('texture2D(tDiffuse, vUv)');
    expect(frag.indexOf('color.rgb = mix(color.rgb, uHazeTint, rlHaze)')).toBeGreaterThan(sample);
    expect(frag.indexOf('texture2D(uShroud, tex)')).toBeGreaterThan(sample);
    // The depth read stays at the pixel's own UV: only the colour is displaced.
    expect(frag).toContain('texture2D(tDepth, vUv)');
  });

  it('setShimmer writes the sites, the count, the aspect, the pixel size and the sim clock', () => {
    const pass = new FogOfWarPass(new THREE.Texture(), 8, 8);
    pass.setShimmer([shimmerSite(0.2, -0.4, 0.8, 1, 900), shimmerSite(0, 0, 0.5, 1, 900)], 1600, 900, 12.5);
    expect(pass.uniforms.uShimmerCount.value).toBe(2);
    expect(pass.uniforms.uShimmer.value[0].toArray()).toEqual([0.6, 0.3, 10 / 900, 0.8]);
    expect(pass.uniforms.uShimmerAspect.value).toBeCloseTo(1600 / 900, 12);
    expect(pass.uniforms.uShimmerPx.value.toArray()).toEqual([1 / 1600, 1 / 900]);
    expect(pass.uniforms.uShimmerTime.value).toBe(12.5);
    pass.setShimmer([], 1600, 900, 12.55);
    expect(pass.uniforms.uShimmerCount.value).toBe(0);
  });

  it('caps the sites at the array length', () => {
    const pass = new FogOfWarPass(new THREE.Texture(), 8, 8);
    const many = Array.from({ length: 12 }, (_, i) => shimmerSite(i / 12, 0, 1, 1, 900));
    pass.setShimmer(many, 1600, 900, 0);
    expect(pass.uniforms.uShimmerCount.value).toBe(SHIMMER_MAX_SITES);
  });

  it('setShimmer never writes the amplitude the beam-shimmer layer owns', () => {
    const pass = new FogOfWarPass(new THREE.Texture(), 8, 8);
    pass.uniforms.uShimmerAmp.value = 0;
    pass.setShimmer([shimmerSite(0, 0, 1, 1, 900)], 1600, 900, 1);
    expect(pass.uniforms.uShimmerAmp.value).toBe(0);
  });

  describe('the offMapEdge option (GH-3308)', () => {
    const tex = new THREE.Texture();
    const LINE = '  if (uOffMapSeen > 0.0) v = mix(rlEdgeV, uOffMapSeen, smoothstep(0.0, 8.0000, length(outUv * uMapSize)));\n';
    it('absent, the source is the shipped one, with no trace of the softer edge', () => {
      const bare = new FogOfWarPass(tex, 8, 8);
      expect(bare.offMapEdge).toBe(0);
      expect(bare.material.fragmentShader).not.toContain('rlEdgeV');
      expect(bare.material.fragmentShader).toBe(new FogOfWarPass(tex, 8, 8, { offMapEdge: 0 }).material.fragmentShader);
    });
    it('present, it adds exactly two lines, after the one-tile fade, and only acts while a backdrop is on', () => {
      const soft = new FogOfWarPass(tex, 8, 8, { offMapEdge: 8 }).material.fragmentShader;
      expect(soft).toContain(LINE);
      expect(soft.indexOf(LINE)).toBeGreaterThan(soft.indexOf('v += uOffMapSeen * clamp('));
      expect(soft.indexOf('float rlEdgeV = v;')).toBeGreaterThan(soft.indexOf('v = mix(v, 1.0, uRevealAll);'));
      expect(soft.replace(LINE, '').replace('  float rlEdgeV = v;\n', '')).toBe(new FogOfWarPass(tex, 8, 8).material.fragmentShader);
    });
  });

  describe('the hazeLow option (GH-871 P4 T2)', () => {
    const tex = new THREE.Texture();
    it('absent, the source is the shipped one: the option object changes nothing either', () => {
      const bare = new FogOfWarPass(tex, 8, 8);
      expect(bare.hazeLow).toBe(0.06);
      expect(bare.material.fragmentShader).toBe(new FogOfWarPass(tex, 8, 8, {}).material.fragmentShader);
      expect(bare.material.fragmentShader).toBe(new FogOfWarPass(tex, 8, 8, { hazeLow: 0.06 }).material.fragmentShader);
      expect(bare.material.fragmentShader).toContain('+ 0.0600 * clamp(rlBelow');
    });
    it('present, the literal is interpolated where HAZE_LOW is, and nowhere else differs', () => {
      const wet = new FogOfWarPass(tex, 8, 8, { hazeLow: 0.1 });
      const bare = new FogOfWarPass(tex, 8, 8);
      expect(wet.hazeLow).toBe(0.1);
      expect(wet.material.fragmentShader).toContain('+ 0.1000 * clamp(rlBelow');
      expect(wet.material.fragmentShader).not.toContain('0.0600');
      expect(wet.material.fragmentShader.replace('0.1000 * clamp(rlBelow', '0.0600 * clamp(rlBelow')).toBe(
        bare.material.fragmentShader
      );
    });
  });
});

describe('the never-seen floor (GH-2053)', () => {
  // `three`'s ACESFilmicToneMapping at exposure 1.0, written out as literals so this is an oracle and not the value under test: input scaled by 1/0.6, the
  // ACES input matrix, the RRT+ODT fit, the output matrix, a clamp, then the sRGB transfer function.
  const IN = [[0.59719, 0.35458, 0.04823], [0.076, 0.90834, 0.01566], [0.0284, 0.13383, 0.83777]];
  const OUT = [[1.60475, -0.53108, -0.07367], [-0.10208, 1.10813, -0.00605], [-0.00327, -0.07276, 1.07602]];
  const mv = (m: number[][], v: number[]): number[] => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
  const fit = (v: number[]): number[] => v.map((x) => (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.432951) + 0.238081));
  const displayed = (linear: readonly number[]): number[] =>
    mv(OUT, fit(mv(IN, linear.map((x) => x / 0.6)))).map((x) => {
      const c = Math.min(1, Math.max(0, x));
      return 255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);
    });

  it('is the documented 58/48/31 displayed sRGB, run backwards through ACES (forwards again it reads 58/48/31 within half a level)', () => {
    expect(FOG_NEVER_SEEN_FLOOR_SRGB).toEqual([58, 48, 31]);
    const back = displayed(FOG_NEVER_SEEN_FLOOR_LINEAR);
    for (let i = 0; i < 3; i++) expect(back[i]).toBeCloseTo(FOG_NEVER_SEEN_FLOOR_SRGB[i], 0);
    // and the oracle reads a different colour as different: a floor of half the linear value displays far from 58/48/31
    expect(Math.abs(displayed(FOG_NEVER_SEEN_FLOOR_LINEAR.map((x) => x / 2))[0] - 58)).toBeGreaterThan(10);
  });
  it('rides the uniform table: the linear colour and the explored cap', () => {
    const pass = new FogOfWarPass(new THREE.Texture(), 48, 48);
    expect(FOG_FLOOR_OF_EXPLORED).toBe(0.5);
    expect(pass.uniforms.uNeverSeenFloor.value.toArray()).toEqual([...FOG_NEVER_SEEN_FLOOR_LINEAR]);
    expect(pass.uniforms.uFloorOfExplored.value).toBe(0.5);
  });
  it('is in the shader: a max against the floor, weighted by dim over never-seen, capped by the explored tier', () => {
    const frag = new FogOfWarPass(new THREE.Texture(), 48, 48).material.fragmentShader;
    expect(frag).toContain('uniform vec3 uNeverSeenFloor;');
    expect(frag).toContain('uniform float uFloorOfExplored;');
    expect(frag).toContain('vec3 rlTarget = min(uNeverSeenFloor, uFloorOfExplored * mix(color.rgb, shrouded, uExplored));');
    expect(frag).toContain('max(mixed, rlTarget * clamp(dim / uNeverSeen, 0.0, 1.0))');
  });
});
