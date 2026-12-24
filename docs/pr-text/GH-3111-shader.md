# GH-3111: the shader lines behind the approved picture (brightness 8, colour x1.6)

**Copied, not remembered.** The picture was taken with a temporary switch applied to
`packages/render/src/three/units/rain-rim.ts` as it stands at 11dc40924. The switch is a script I kept; applied again
to that file it gives exactly the block below. Picture values, written through `debugSetRainRead`:
exposure 8, contrast 1.5, rimPower 1.6 (the switch reads it as the colour strength), rimGain 0 (no edge light).
Legacy WebGL boot only; the node backend was never measured.

## The three answers

- **Which lightness:** the target is made on RELATIVE LUMINANCE Y of the albedo, `yt = clamp(y * 8, 1e-4, 1) ^ 1.5`.
  It is applied in Oklab: the same shift `cbrt(yt) - cbrt(y0)` is added to the cube-rooted l, m, s, which moves Oklab
  L by that amount and leaves a and b alone.
- **Colour gain before or after the ceiling:** BEFORE. `(k - 1) * (u - L)` is added in the same line as the shift, so
  it scales Oklab a and b by k. Then back to linear RGB, negatives clamped to 0, then the ceiling.
- **An over-bright texel:** all three channels are divided by the largest one (`rlLit /= max(max3, 1)`), so their
  ratios are kept. There is no per-channel clip and no soft shoulder.
- A texel whose target luminance is BELOW its own (the darkest) is scaled by `yt / y0`, with no colour gain.

## The lines, as measured

```ts
const LUMINANCE = [0.2126, 0.7152, 0.0722] as const;
const TO_LMS = [
  [0.4122214708, 0.5363325363, 0.0514459929],
  [0.2119034982, 0.6806995451, 0.1073969566],
  [0.0883024619, 0.2817188376, 0.6299787005],
] as const;
const FROM_LMS = [
  [4.0767416621, -3.3077115913, 0.2309699292],
  [-1.2684380046, 2.6097574011, -0.3413193965],
  [-0.0041960863, -0.7034186147, 1.707614701],
] as const;
const glslRows = (m: readonly (readonly number[])[], v: string): string =>
  `vec3( ${m.map((r) => `dot( vec3( ${r.join(', ')} ), ${v} )`).join(', ')} )`;

export const RAIN_HUE_GLSL = [
  `float rlY = dot( diffuseColor.rgb, vec3( ${LUMINANCE.join(', ')} ) );`,
  'float rlY0 = max( rlY, 0.0001 );',
  'float rlYt = pow( max( min( rlY * uRainExposure, 1.0 ), 0.0001 ), uRainContrast );',
  `vec3 rlU = pow( max( ${glslRows(TO_LMS, 'diffuseColor.rgb')}, vec3( 0.0 ) ), vec3( 1.0 / 3.0 ) );`,
  'float rlL0 = dot( vec3( 0.2104542553, 0.7936177850, -0.0040720468 ), rlU );',
  'vec3 rlV = rlU + ( uRimPower - 1.0 ) * ( rlU - rlL0 ) + ( pow( rlYt, 1.0 / 3.0 ) - pow( rlY0, 1.0 / 3.0 ) );',
  'vec3 rlD = rlV * rlV * rlV - rlU * rlU * rlU;',
  `vec3 rlLit = max( diffuseColor.rgb + ${glslRows(FROM_LMS, 'rlD')}, vec3( 0.0 ) );`,
  'rlLit /= max( max( rlLit.r, max( rlLit.g, rlLit.b ) ), 1.0 );',
  'diffuseColor.rgb = uRimPower < 0.5 ? pow( max( min( diffuseColor.rgb * uRainExposure, vec3( 1.0 ) ), vec3( 0.0001 ) ), vec3( uRainContrast ) ) : ( rlYt < rlY ? diffuseColor.rgb * ( rlYt / rlY0 ) : rlLit );',
  RAIN_RIM_GLSL.slice(RAIN_RIM_GLSL.indexOf('totalEmissiveRadiance')),
].join('\n');
```

`uRimPower < 0.5` is the other arm of the switch (the per-channel lines shipped today); a build drops it and the
`uRimPower - 1.0` becomes a colour-strength value of its own.

## What the branch holds (claude/gh3111-rain-kdf-hue, d563d760c)

Not the switch: the same maths with constants (`RAIN_KDF_EXPOSURE` 8, `RAIN_KDF_CHROMA` 1.6, contrast 1.5) and the
TypeScript twin `lightnessOps`. It is unfinished:

- 9 of 44 tests in `rain-rim.test.ts` and `rain-rim.node.test.ts` are red; `factory:verify` has not been run.
- The colour gain is a literal, so the `unit-surface` layer's off switch no longer gives the dry colour. Make it a
  uniform that goes to 1 with exposure and contrast. As a literal, a whole number would also fail to compile in GLSL.
- Still open: the wetland digest in `tools/src/theme-identity.fixture.json`, `docs/agent-notes/renderer.md`, the
  release note, and the legacy boot's picture after the change.
