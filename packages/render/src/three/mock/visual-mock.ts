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
import { liftTone } from '../world-materials';
import { PROP_MESH_ROLES, rampForPropRole } from '../terrain/prop-role';

export type MockLook = 0 | 1 | 2;
export type MockMark = 'today' | 'stencil' | 'cloth';

export interface VisualMock {
  look: MockLook;
  /** M1/M2/M3 decor level: 0 decor as today, 1 the shared detail layer (default at look>=1), 2 + edge wear, foot dirt, tint jitter, 3 + whole-role textured trees and rocks. */
  decor: 0 | 1 | 2 | 3;
  /** 'role': per-role prop stand-ins (concrete, metal, rust, rubber, cloth) instead of the one generic layer. */
  props: 'generic' | 'role';
  mark: MockMark;
  meshy: Readonly<Record<string, string>>;
}

export function parseVisualMock(search: string): VisualMock {
  const p = new URLSearchParams(search);
  const lookRaw = p.get('look');
  const look: MockLook = lookRaw === '1' ? 1 : lookRaw === '2' ? 2 : 0;
  const dRaw = p.get('decor');
  const decor: 0 | 1 | 2 | 3 = dRaw === '0' ? 0 : dRaw === '2' ? 2 : dRaw === '3' ? 3 : dRaw === '1' ? 1 : look >= 1 ? 1 : 0;
  const props: 'generic' | 'role' = p.get('props') === 'role' ? 'role' : 'generic';
  const markRaw = p.get('mark');
  const mark: MockMark = markRaw === 'stencil' || markRaw === 'cloth' ? markRaw : 'today';
  const meshy: Record<string, string> = {};
  for (const part of (p.get('meshy') ?? '').split(',')) {
    const at = part.indexOf(':');
    if (at > 0) meshy[part.slice(0, at)] = part.slice(at + 1);
  }
  return { look, decor, props, mark, meshy };
}

export const visualMock: VisualMock = parseVisualMock(typeof location === 'undefined' ? '' : location.search);

/** The generic layer (M1 as A2a shipped it): grain, speckle, cracks in object space. Stand-in for a 1024 px role texture. */
const GENERIC = /* glsl */ `
  vec3 q = vMockPos * 6.0;
  float n1 = rlMockFbm( q );
  float n2 = rlMockFbm( q * 3.7 + 11.0 );
  float grain = 0.72 + 0.56 * n1;
  float speck = smoothstep( 0.62, 0.8, n2 );
  float crack = smoothstep( 0.015, 0.0, abs( rlMockFbm( q * 1.3 ) - 0.5 ) );
  diffuseColor.rgb *= grain * ( 1.0 - 0.35 * crack ) * mix( 1.0, 1.25, speck );`;

/** Per-role prop stand-ins (M1, "one per role"). The role is read off the baked vertex colour: the five role tones are far apart. */
function propRoleChunk(): string {
  const tones = PROP_MESH_ROLES.map((r) => {
    const c = new THREE.Color(liftTone(rampForPropRole(r)));
    return `vec3( ${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)} )`;
  });
  return /* glsl */ `
  vec3 rlTones[5] = vec3[5]( ${tones.join(', ')} );
  int rlRole = 0; float rlBest = 1e9;
  for ( int i = 0; i < 5; i++ ) { vec3 d = vColor.rgb - rlTones[i]; float dd = dot( d, d ); if ( dd < rlBest ) { rlBest = dd; rlRole = i; } }
  vec3 q = vMockPos * 7.0;
  float f1 = rlMockFbm( q ); float f2 = rlMockFbm( q * 3.1 + 5.0 ); float f3 = rlMockFbm( q * 9.0 + 2.0 );
  float m = 1.0; vec3 tint = vec3( 1.0 );
  if ( rlRole == 0 ) {            // concrete: fine speckle, vertical rain stains, pores
    float speckle = rlMockHash( floor( q * 9.0 ) );
    float stain = smoothstep( 0.45, 0.75, rlMockNoise( vec3( q.x * 1.4, q.y * 0.35, q.z * 1.4 ) ) );
    float pore = smoothstep( 0.78, 0.9, f3 );
    m = ( 0.85 + 0.3 * speckle ) * ( 1.0 - 0.28 * stain ) * ( 1.0 - 0.4 * pore );
    tint = mix( vec3( 1.0 ), vec3( 0.86, 0.8, 0.7 ), stain );
  } else if ( rlRole == 1 ) {     // metal: brushed streaks, paint chips
    float streak = rlMockNoise( vec3( q.x * 0.6, q.y * 14.0, q.z * 14.0 ) );
    float chip = smoothstep( 0.72, 0.8, f2 );
    m = ( 0.82 + 0.3 * streak ) * ( 1.0 - 0.18 * f1 );
    tint = mix( vec3( 1.0 ), vec3( 1.45, 1.35, 1.2 ), chip );
  } else if ( rlRole == 2 ) {     // rust: orange and dark blotches, pitting
    float bl = smoothstep( 0.35, 0.7, f1 );
    float pit = smoothstep( 0.7, 0.85, f3 );
    m = ( 0.7 + 0.5 * f2 ) * ( 1.0 - 0.4 * pit );
    tint = mix( vec3( 0.75, 0.55, 0.45 ), vec3( 1.5, 0.95, 0.55 ), bl );
  } else if ( rlRole == 3 ) {     // rubber: fine grain, dust on the upward faces
    float dust = smoothstep( 0.3, 0.9, normalize( vMockNrm ).y ) * f2;
    m = 0.8 + 0.35 * rlMockHash( floor( q * 12.0 ) );
    tint = mix( vec3( 1.0 ), vec3( 2.4, 2.3, 2.0 ), dust * 0.55 );
  } else {                        // cloth: weave, folds, stains
    float weave = 0.88 + 0.12 * sin( q.x * 38.0 ) * sin( q.z * 38.0 ) + 0.06 * sin( q.y * 38.0 );
    float fold = 0.85 + 0.3 * rlMockNoise( q * 0.8 );
    float st = smoothstep( 0.6, 0.85, f2 );
    m = weave * fold * ( 1.0 - 0.2 * st );
    tint = mix( vec3( 1.0 ), vec3( 0.85, 0.8, 0.7 ), st );
  }
  diffuseColor.rgb = clamp( diffuseColor.rgb * m * tint, 0.0, 1.0 );`;
}

/** M3 (whole role): the tree roles (leaf, trunk) and the rock role at a 1024 px-like density: about four times the generic layer's frequency. */
const X3_TEXTURE = /* glsl */ `
  vec3 q = vMockPos * 26.0;
  float f1 = rlMockFbm( q ); float f2 = rlMockFbm( q * 2.7 + 7.0 );
  float m = 1.0; vec3 tint = vec3( 1.0 );
#if RL_MOCK_DECOR_ROLE == 1       // foliage: leaf clusters, light/dark per cluster, thin vein lines
  vec3 cell = floor( q * 1.3 );
  float cl = rlMockHash( cell );
  float vein = smoothstep( 0.06, 0.0, abs( fract( q.x * 1.3 + q.z * 0.9 + cl ) - 0.5 ) * 0.5 );
  m = ( 0.6 + 0.8 * cl ) * ( 1.0 + 0.2 * vein ) * ( 0.85 + 0.3 * f2 );
  tint = mix( vec3( 0.9, 1.0, 0.8 ), vec3( 1.2, 1.1, 0.8 ), cl );
#elif RL_MOCK_DECOR_ROLE == 2     // trunk: vertical bark ridges, dark fissures, grey lichen
  float ridge = rlMockNoise( vec3( q.x * 2.2, q.y * 0.25, q.z * 2.2 ) );
  float fiss = smoothstep( 0.1, 0.0, abs( ridge - 0.5 ) );
  float lich = smoothstep( 0.62, 0.78, f2 );
  m = ( 0.7 + 0.6 * ridge ) * ( 1.0 - 0.5 * fiss );
  tint = mix( vec3( 1.0 ), vec3( 1.35, 1.4, 1.3 ), lich * 0.6 );
#elif RL_MOCK_DECOR_ROLE == 3     // rock: strata, cracks, lichen patches, grain
  float strata = 0.82 + 0.3 * sin( q.y * 2.1 + f1 * 4.0 );
  float crack = smoothstep( 0.03, 0.0, abs( rlMockFbm( q * 0.55 ) - 0.5 ) );
  float lich = smoothstep( 0.66, 0.8, f2 );
  m = strata * ( 1.0 - 0.5 * crack ) * ( 0.88 + 0.24 * rlMockHash( floor( q * 5.0 ) ) );
  tint = mix( vec3( 1.0 ), vec3( 0.8, 0.95, 0.65 ), lich * 0.55 );
#endif
  diffuseColor.rgb = clamp( diffuseColor.rgb * m * tint, 0.0, 1.0 );`;

/** M2 extras on decor: edge wear (a curvature proxy from the normal's screen derivative), a dirt band at the foot, per-instance tint jitter. */
const X2_EXTRAS = /* glsl */ `
  float rlEdge = clamp( length( fwidth( vMockNrm ) ) * 2.2, 0.0, 1.0 );
  float rlFoot = 1.0 - smoothstep( 0.0, 0.16 * RL_MOCK_EXT, vMockPos.y );
  float rlJit = rlMockHash( vMockInst * 3.1 );
  diffuseColor.rgb = clamp( diffuseColor.rgb * ( 0.9 + 0.2 * rlJit ) * mix( vec3( 1.0 ), vec3( 0.92, 1.0, 1.06 ), rlJit - 0.5 ), 0.0, 1.0 );
  diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 1.5, 1.45, 1.3 ), 0.45 * rlEdge );
  diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.55, 0.47, 0.38 ), 0.65 * rlFoot );`;

/** The whole detail block, spliced after color_fragment. The branch is by define: props take the generic or per-role layer, decor the generic one, M2 extras and M3 texture. */
function propDetail(): string {
  return /* glsl */ `
#ifdef RL_MOCK_PROP
{
#if defined( RL_MOCK_PROPROLE ) && defined( USE_COLOR )
  {${propRoleChunk()}
  }
#elif defined( RL_MOCK_X3 ) && RL_MOCK_DECOR_ROLE >= 1 && RL_MOCK_DECOR_ROLE <= 3
  {${X3_TEXTURE}
  }
#elif defined( RL_MOCK_GENERIC )
  {${GENERIC}
  }
#endif
#ifdef RL_MOCK_X2
  {${X2_EXTRAS}
  }
#endif
}
#endif`;
}

const COMMON_HEAD = /* glsl */ `
#ifdef RL_MOCK_PROP
varying vec3 vMockPos;
varying vec3 vMockNrm;
varying vec3 vMockInst;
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
  c.begin_vertex += '\n#ifdef RL_MOCK_PROP\nvMockPos = position;\nvMockNrm = normal;\n#ifdef USE_BATCHING\nvMockInst = batchingMatrix[3].xyz;\n#else\nvMockInst = vec3( 0.0 );\n#endif\n#endif';
  c.color_fragment += propDetail();
  if (cfg.look === 2) {
    c.map_fragment += DELIGHT;
    c.roughnessmap_fragment += PBR_ROUGH;
    c.metalnessmap_fragment += PBR_METAL;
  }
}

/** Props: the batch takes the generic layer, or the per-role one with `&props=role`. A no-op at look 0. */
export function mockPropMaterial<T extends THREE.Material>(m: T): T {
  if (visualMock.look >= 1) {
    m.defines = { ...(m.defines ?? {}), RL_MOCK_PROP: '', RL_MOCK_DECOR_ROLE: '0', ...(visualMock.props === 'role' ? { RL_MOCK_PROPROLE: '' } : { RL_MOCK_GENERIC: '' }) };
    m.needsUpdate = true;
  }
  return m;
}

const DECOR_ROLE_ID: Readonly<Record<string, number>> = { foliage: 1, trunk: 2, rock: 3, sand: 4 };

/** Decor (trees, rocks, scrub, sand): `&decor=0` none, 1 the generic layer, 2 plus M2 extras, 3 plus the whole-role textured trees and rocks. `extent` is the role's tallest local y (the foot band is a fraction of it). */
export function mockDecorMaterial<T extends THREE.Material>(m: T, role: string, extent: number): T {
  if (visualMock.look >= 1 && visualMock.decor >= 1) {
    const d: Record<string, string> = { RL_MOCK_PROP: '', RL_MOCK_DECOR_ROLE: String(DECOR_ROLE_ID[role] ?? 4), RL_MOCK_EXT: Math.max(extent, 0.01).toFixed(4) };
    if (visualMock.decor >= 3 && (DECOR_ROLE_ID[role] ?? 4) <= 3) d.RL_MOCK_X3 = '';
    else d.RL_MOCK_GENERIC = '';
    if (visualMock.decor >= 2) d.RL_MOCK_X2 = '';
    m.defines = { ...(m.defines ?? {}), ...d };
    m.needsUpdate = true;
  }
  return m;
}

installVisualMock();
