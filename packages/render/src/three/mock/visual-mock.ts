/**
 * THROWAWAY visual mock (GH-2049 A2a, GH-2051 A3). Branch `mock/gh2049-2051`, never merged.
 *
 * Read from the page URL when this module loads (before any program compiles), so nothing in `app` needs plumbing:
 *   `&look=0|1|2`        0 today, 1 Meshy-fresh (detail on props, trees, rocks), 2 Meshy + Blender-finished (1, plus textured heroes de-lit and re-PBR'd)
 *   `&mark=today|stencil|cloth`   A3 team-mark alternatives (stencil: chevron + numeral block; cloth: strapped recognition panel)
 *   `&meshy=<id>:<url>,<id>:<url>`  local Meshy pilot models, e.g. `mbt_lavi:/@fs/abs/path/lavi.glb,jersey_barrier:/@fs/abs/path/prop.glb`
 * Everything here is a shader patch on three's own chunks: no GLB, no sim, no committed Meshy output.
 */
import * as THREE from 'three';

export type MockLook = 0 | 1 | 2;
export type MockMark = 'today' | 'stencil' | 'cloth';

export interface VisualMock {
  look: MockLook;
  mark: MockMark;
  meshy: Readonly<Record<string, string>>;
}

export function parseVisualMock(search: string): VisualMock {
  const p = new URLSearchParams(search);
  const lookRaw = p.get('look');
  const look: MockLook = lookRaw === '1' ? 1 : lookRaw === '2' ? 2 : 0;
  const markRaw = p.get('mark');
  const mark: MockMark = markRaw === 'stencil' || markRaw === 'cloth' ? markRaw : 'today';
  const meshy: Record<string, string> = {};
  for (const part of (p.get('meshy') ?? '').split(',')) {
    const at = part.indexOf(':');
    if (at > 0) meshy[part.slice(0, at)] = part.slice(at + 1);
  }
  return { look, mark, meshy };
}

export const visualMock: VisualMock = parseVisualMock(typeof location === 'undefined' ? '' : location.search);

/** Props, trees, rocks: a procedural detail layer in the mesh's own object space (triplanar, so it needs no UVs). Stand-in for a 1024 px role texture. */
const PROP_DETAIL = /* glsl */ `
#ifdef RL_MOCK_PROP
{
  vec3 q = vMockPos * 6.0;
  float n1 = rlMockFbm( q );
  float n2 = rlMockFbm( q * 3.7 + 11.0 );
  float grain = 0.72 + 0.56 * n1;
  float speck = smoothstep( 0.62, 0.8, n2 );
  float crack = smoothstep( 0.015, 0.0, abs( rlMockFbm( q * 1.3 ) - 0.5 ) );
  diffuseColor.rgb *= grain * ( 1.0 - 0.35 * crack ) * mix( 1.0, 1.25, speck );
}
#endif`;

const COMMON_HEAD = /* glsl */ `
#ifdef RL_MOCK_PROP
varying vec3 vMockPos;
float rlMockHash( vec3 p ) { p = fract( p * 0.3183099 + 0.1 ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
float rlMockNoise( vec3 x ) {
  vec3 i = floor( x ); vec3 f = fract( x ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( mix( rlMockHash( i ), rlMockHash( i + vec3( 1, 0, 0 ) ), f.x ), mix( rlMockHash( i + vec3( 0, 1, 0 ) ), rlMockHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
              mix( mix( rlMockHash( i + vec3( 0, 0, 1 ) ), rlMockHash( i + vec3( 1, 0, 1 ) ), f.x ), mix( rlMockHash( i + vec3( 0, 1, 1 ) ), rlMockHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}
float rlMockFbm( vec3 p ) { return 0.5 * rlMockNoise( p ) + 0.3 * rlMockNoise( p * 2.1 ) + 0.2 * rlMockNoise( p * 4.3 ); }
#endif`;

/** The textured hero classes are exactly the standard materials with a map AND an environment (`environment-classes.ts`: ground, decals, FX, backdrop get none). */
const HERO = '#if defined( STANDARD ) && defined( USE_MAP ) && defined( USE_ENVMAP )';

/** De-light: pull the bake's luminance toward a flat anchor (the gradient-map step, approximated), keeping hue. 0.7 is the spec's mix. */
const DELIGHT = /* glsl */ `
${HERO}
{
  float rlY = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
  float rlAnchor = 0.3;
  float rlFlat = mix( rlY, rlAnchor, 0.7 * smoothstep( 0.03, 0.1, rlY ) );
  diffuseColor.rgb = clamp( diffuseColor.rgb * ( rlFlat / max( rlY, 0.004 ) ), 0.0, 1.0 );
}
#endif`;

/** Sourced PBR (rts-art-direction, materials-and-lighting section 3): matte paint 0.78, rubber/tracks 0.92 (the dark bake), dielectric. */
const PBR_ROUGH = /* glsl */ `
${HERO}
{
  float rlY2 = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
  roughnessFactor = mix( 0.92, 0.78, smoothstep( 0.03, 0.12, rlY2 ) );
}
#endif`;
const PBR_METAL = /* glsl */ `
${HERO}
metalnessFactor = 0.0;
#endif`;

/** Call once, before any program compiles. Idempotent. */
export function installVisualMock(cfg: VisualMock = visualMock): void {
  if (cfg.look === 0) return;
  const c = THREE.ShaderChunk as unknown as Record<string, string>;
  if (c.rl_mock_installed !== undefined) return;
  c.rl_mock_installed = '1';
  c.common += COMMON_HEAD;
  c.begin_vertex += '\n#ifdef RL_MOCK_PROP\nvMockPos = position;\n#endif';
  c.color_fragment += PROP_DETAIL;
  if (cfg.look === 2) {
    c.map_fragment += DELIGHT;
    c.roughnessmap_fragment += PBR_ROUGH;
    c.metalnessmap_fragment += PBR_METAL;
  }
}

/** Mark a prop or decor material as taking the stand-in detail. A no-op at look 0. */
export function mockPropMaterial<T extends THREE.Material>(m: T): T {
  if (visualMock.look >= 1) {
    m.defines = { ...(m.defines ?? {}), RL_MOCK_PROP: '' };
    m.needsUpdate = true;
  }
  return m;
}

installVisualMock();
