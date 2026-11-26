/**
 * @vitest-environment jsdom
 *
 * GH-1705 A1: nothing below alpha 1 reaches the legacy canvas, on every preset, and the AO composite consumes the FX transmittance.
 *
 * The legacy context is `alpha: true, premultipliedAlpha: true` (measured on Metal), and since A1 the FX write their transmittance
 * into the scene alpha (`fx-transmittance.ts`). `medium` and `low` run no AO pass to consume it, and three's `OutputPass`, the
 * quarter bloom and SMAA all pass alpha through, so the output pass must write alpha 1 itself, after every other write to
 * `fragColor`, with or without a grade compiled in. jsdom only because `SMAAPass` builds its lookup textures from `new Image()`.
 *
 * A unit test cannot run GLSL, so this holds the structure that makes the frame right: the LAST statement in the output pass's
 * `main()` that writes the alpha (`fragColor =`, `fragColor.a`, `.w`, `.rgba`, `.xyzw`) is `fragColor.a = 1.0`. The pixel claim is
 * the Metal readback in the PR (canvas alpha 255 on all pixels with a smoke puff in frame, all three presets).
 *
 * Falsify (run red, then put back): drop `gl_FragColor.a = 1.0;` from the vignette fold (every preset row goes red); drop the
 * composite swap from `WorldGTAOPass`'s constructor, leaving three's stock blend material (the first AO row goes red); write
 * `scene.a` out of the composite as its alpha (the second goes red).
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { AO_COMPOSITE_FRAGMENT, createAoPass, createPostChain } from './post-chain';
import { QUALITY_PRESETS } from '../quality';
import { IDENTITY_GRADE, type ResolvedGrade } from './grade-maths';

function fakeRenderer(): THREE.WebGLRenderer {
  const size = new THREE.Vector2(1440, 900);
  return {
    getSize: (v: THREE.Vector2) => v.copy(size),
    getPixelRatio: () => 1,
    setRenderTarget: () => undefined,
    getRenderTarget: () => null,
    getContext: () => ({}),
  } as unknown as THREE.WebGLRenderer;
}

const outputFragment = (chain: ReturnType<typeof createPostChain>): string =>
  (chain.composer.passes.find((p) => p.constructor.name === 'OutputPass') as unknown as { material: THREE.ShaderMaterial }).material
    .fragmentShader;

/** A grade that compiles a lookup in (an identity builds none). */
const GRADED: ResolvedGrade = { ...IDENTITY_GRADE, saturation: 0.8 };

/** The statements of `main()`, in order (comments stripped). */
function mainStatements(src: string): string[] {
  const noComments = src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .replace(/^\s*#.*$/gm, '');
  const start = noComments.indexOf('void main()');
  expect(start, 'the shader has a main()').toBeGreaterThanOrEqual(0);
  const body = noComments.slice(noComments.indexOf('{', start) + 1, noComments.lastIndexOf('}'));
  return body
    .split(/[;{}]/)
    .map((s) => s.trim().replace(/\s+/g, ' '))
    .filter((s) => s.length > 0);
}

/** The last statement in `main()` that writes `out`'s alpha. */
function lastAlphaWrite(src: string, out: string): string | undefined {
  const writes = new RegExp(`\\b${out}\\s*=[^=]|\\b${out}\\.(?:a|w|rgba|xyzw)\\s*[-+*/]?=`);
  return mainStatements(src).filter((s) => writes.test(s)).at(-1);
}

describe('GH-1705 A1: the output pass writes alpha 1 last, on every preset', () => {
  it.each(['high', 'medium', 'low'] as const)('%s, with no grade and with a grade compiled in', (preset) => {
    const chain = createPostChain(fakeRenderer(), new THREE.Scene(), new THREE.OrthographicCamera(), 800, 600, 1, QUALITY_PRESETS[preset]);
    expect(lastAlphaWrite(outputFragment(chain), 'fragColor')).toBe('fragColor.a = 1.0');
    expect(chain.grade.apply(GRADED), 'the grade compiled a lookup').toBe(true);
    expect(lastAlphaWrite(outputFragment(chain), 'fragColor')).toBe('fragColor.a = 1.0');
    chain.grade.apply(null);
    expect(lastAlphaWrite(outputFragment(chain), 'fragColor')).toBe('fragColor.a = 1.0');
    chain.dispose();
  });

  it('the rule itself: an rgb-only write after a pass-through is not an alpha write, and a later whole write is', () => {
    const passThrough = 'void main() { gl_FragColor = texture2D( tDiffuse, vUv ); gl_FragColor.rgb *= 2.0; }';
    expect(lastAlphaWrite(passThrough, 'gl_FragColor')).toBe('gl_FragColor = texture2D( tDiffuse, vUv )');
    const overwritten = 'void main() { fragColor.a = 1.0; fragColor = vec4(c, x); }';
    expect(lastAlphaWrite(overwritten, 'fragColor')).toBe('fragColor = vec4(c, x)');
  });
});

describe('GH-1705 A1: the AO composite weights by the scene alpha and writes alpha 1', () => {
  it('createAoPass composites through AO_COMPOSITE_FRAGMENT, unblended', () => {
    const pass = createAoPass(new THREE.Scene(), new THREE.OrthographicCamera(), 800, 600) as GTAOPass;
    expect(pass.output).toBe(GTAOPass.OUTPUT.Default);
    expect(pass.blendMaterial.fragmentShader).toBe(AO_COMPOSITE_FRAGMENT);
    expect(pass.blendMaterial.blending).toBe(THREE.NoBlending);
    // The base pass binds these two by name every frame; `tScene` is bound by `WorldGTAOPass.render`.
    expect(Object.keys(pass.blendMaterial.uniforms).sort()).toEqual(['intensity', 'tDiffuse', 'tScene']);
    pass.dispose();
  });

  it('its fragment mixes the AO in by intensity * scene alpha, and its last write is alpha 1', () => {
    const statements = mainStatements(AO_COMPOSITE_FRAGMENT);
    expect(statements.at(-1)).toBe('gl_FragColor = vec4(scene.rgb * mix(vec3(1.0), ao, intensity * scene.a), 1.0)');
    expect(lastAlphaWrite(AO_COMPOSITE_FRAGMENT, 'gl_FragColor')).toBe(statements.at(-1));
  });
});
