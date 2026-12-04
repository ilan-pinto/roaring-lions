/**
 * THROWAWAY (GH-2051 A3 mock): the two team-mark alternatives, as replacements for the tail of the team-mask fragment block.
 * They reuse today's two boxes as placement anchors (roof `uMarkA/uMarkB`, flank band `uMarkC`), so no GLB changes.
 * The cloth panel is a SHADER approximation (stitched border, two straps, folds as shading) of the spec's draped plane; it adds no geometry.
 */
const TODAY_TAIL = /float rlTeamMask = [\s\S]*?diffuseColor\.rgb = mix\( diffuseColor\.rgb, rlPanel, rlTeamMask \);/;

export const ALT_HEAD = /* glsl */ `
float rlStH( vec3 p ) { p = fract( p * 0.3183099 + 0.1 ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
float rlStN( vec3 x ) {
  vec3 i = floor( x ); vec3 f = fract( x ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( mix( rlStH( i ), rlStH( i + vec3( 1, 0, 0 ) ), f.x ), mix( rlStH( i + vec3( 0, 1, 0 ) ), rlStH( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
              mix( mix( rlStH( i + vec3( 0, 0, 1 ) ), rlStH( i + vec3( 1, 0, 1 ) ), f.x ), mix( rlStH( i + vec3( 0, 1, 1 ) ), rlStH( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}
float rlStBox( vec2 p, vec2 lo, vec2 hi ) { vec2 a = step( lo, p ) * step( p, hi ); return a.x * a.y; }
// A seven-segment digit in the unit square: bit order a b c d e f g.
float rlStDigit( vec2 p, int bits ) {
  float m = 0.0;
  float t = 0.14;
  if ( ( bits & 1 ) != 0 ) m = max( m, rlStBox( p, vec2( 0.1, 0.86 ), vec2( 0.9, 0.86 + t ) ) );
  if ( ( bits & 2 ) != 0 ) m = max( m, rlStBox( p, vec2( 0.86 - 0.0, 0.5 ), vec2( 0.86 + t, 0.96 ) ) );
  if ( ( bits & 4 ) != 0 ) m = max( m, rlStBox( p, vec2( 0.86, 0.04 ), vec2( 0.86 + t, 0.5 ) ) );
  if ( ( bits & 8 ) != 0 ) m = max( m, rlStBox( p, vec2( 0.1, 0.0 ), vec2( 0.9, t ) ) );
  if ( ( bits & 16 ) != 0 ) m = max( m, rlStBox( p, vec2( 0.0, 0.04 ), vec2( t, 0.5 ) ) );
  if ( ( bits & 32 ) != 0 ) m = max( m, rlStBox( p, vec2( 0.0, 0.5 ), vec2( t, 0.96 ) ) );
  if ( ( bits & 64 ) != 0 ) m = max( m, rlStBox( p, vec2( 0.1, 0.43 ), vec2( 0.9, 0.43 + t ) ) );
  return m;
}`;

const STENCIL = /* glsl */ `
float rlWear = rlStN( rlP * 38.0 ) * 0.6 + rlStN( rlP * 9.0 ) * 0.4;
float rlDirt = rlStN( rlP * 14.0 + 3.0 );
// Roof: two inverted chevrons, apex toward the low-x end, over the roof box.
float rlU = ( rlP.x - uMarkA.x ) / max( uMarkA.y - uMarkA.x, 1e-4 );
float rlW = abs( rlP.z ) / max( uMarkA.z, 1e-4 );
float rlChev = 0.0;
for ( int i = 0; i < 2; i++ ) {
  float off = float( i ) * 0.34;
  float d = abs( rlW - 0.9 * ( 1.0 - ( rlU - off ) * 1.6 ) );
  rlChev = max( rlChev, step( d, 0.07 ) * step( 0.06 + off, rlU ) * step( rlU, 0.5 + off ) );
}
float rlRoofIn = rlMarkCov( rlP.x, uMarkA.x, uMarkA.y ) * rlMarkCov( abs( rlP.z ), -1.0, uMarkA.z ) * rlMarkCov( rlP.y, uMarkB.x, uMarkB.y ) * smoothstep( uMarkA.w - 0.04, uMarkA.w + 0.04, rlN.y );
// Flank: a chevron stroke on the left and a two-digit numeral block ("31") on the right.
float rlBu = ( rlP.x - uMarkC.x ) / max( uMarkC.y - uMarkC.x, 1e-4 );
float rlBv = ( rlP.y - uMarkC.z ) / max( uMarkC.w - uMarkC.z, 1e-4 );
float rlNum = rlStDigit( vec2( ( rlBu - 0.5 ) / 0.22, ( rlBv - 0.15 ) / 0.7 ), 79 ) * step( 0.5, rlBu ) * step( rlBu, 0.72 )
            + rlStDigit( vec2( ( rlBu - 0.76 ) / 0.22, ( rlBv - 0.15 ) / 0.7 ), 6 ) * step( 0.76, rlBu ) * step( rlBu, 0.98 );
float rlFlankChev = step( abs( rlBv - 0.5 - ( 0.5 - abs( rlBu - 0.25 ) * 1.7 ) * 0.9 + 0.35 ), 0.09 ) * step( 0.02, rlBu ) * step( rlBu, 0.46 );
float rlFlankIn = rlBand;
float rlShape = max( rlChev * rlRoofIn, max( rlNum, rlFlankChev ) * rlFlankIn ) * rlKit;
// Edge wear chips the paint, dirt sits in the recesses, the edge is a little transparent.
rlShape *= smoothstep( 0.28, 0.46, rlWear );
float rlTeamMask = uTeamStrength * 0.94 * rlShape;
float rlBakeY = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
vec3 rlPanel = min( uTeamColor * mix( 1.0, rlBakeY / uTeamLuma, 0.3 ), vec3( 1.0 ) ) * ( 1.0 - 0.3 * rlDirt );
diffuseColor.rgb = mix( diffuseColor.rgb, rlPanel, rlTeamMask );`;

const CLOTH = /* glsl */ `
float rlU = ( rlP.x - uMarkA.x ) / max( uMarkA.y - uMarkA.x, 1e-4 );
float rlW = abs( rlP.z ) / max( uMarkA.z, 1e-4 );
// The engine deck: the rear (high-x) 52% of the roof box, inset a little from its edges.
float rlIn = rlMarkCov( rlP.x, mix( uMarkA.x, uMarkA.y, 0.44 ), uMarkA.y ) * rlMarkCov( abs( rlP.z ), -1.0, uMarkA.z * 0.92 ) * rlMarkCov( rlP.y, uMarkB.x, uMarkB.y ) * smoothstep( uMarkA.w - 0.04, uMarkA.w + 0.04, rlN.y );
float rlLu = ( rlU - 0.44 ) / 0.56;
float rlLw = rlW / 0.92;
// Stitched border: a dashed dark line just inside the edge.
float rlEdge = min( min( rlLu, 1.0 - rlLu ), 1.0 - rlLw );
float rlStitch = step( 0.035, rlEdge ) * step( rlEdge, 0.07 ) * step( 0.5, fract( ( rlLu + rlP.z ) * 38.0 ) );
// Two straps across the panel, in webbing grey.
float rlStrap = max( step( abs( rlLu - 0.3 ), 0.045 ), step( abs( rlLu - 0.74 ), 0.045 ) );
// Folds: slow sine ridges bent by noise, shading only.
float rlFold = sin( rlLw * 17.0 + rlStN( rlP * 11.0 ) * 5.0 ) * 0.5 + 0.5;
vec3 rlCloth = uTeamColor * ( 0.78 + 0.22 * rlFold ) * 0.9;
rlCloth = mix( rlCloth, vec3( 0.07, 0.07, 0.06 ), rlStitch * 0.8 );
rlCloth = mix( rlCloth, vec3( 0.16, 0.15, 0.13 ), rlStrap );
float rlTeamMask = uTeamStrength * 1.1 * rlIn * rlKit;
diffuseColor.rgb = mix( diffuseColor.rgb, min( rlCloth, vec3( 1.0 ) ), min( rlTeamMask, 0.97 ) );`;

export function altMarkFragment(today: string, mark: 'today' | 'stencil' | 'cloth'): string {
  if (mark === 'today') return today;
  const out = today.replace(TODAY_TAIL, mark === 'stencil' ? STENCIL : CLOTH);
  if (out === today) throw new Error('team-mark-alts: the team chunk tail moved');
  return out;
}
