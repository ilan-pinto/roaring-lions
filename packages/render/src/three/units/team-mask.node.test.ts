/**
 * @vitest-environment jsdom
 *
 * GH-943 P3 (T3) gates for the team-mark term of the node unit twin (`team-mask.node.ts`), built by the backend's own factory body
 * from a REAL team variant (`VehicleTeamMaterials`) and compiled by three's `GLSLNodeBuilder`. Oracles are LITERALS. Each gate has
 * a one-line falsification, run by hand and listed in the commit message:
 *  - G1 the cloth panel's maths on numbers (`teamMarkOps` through `NUMBER_OPS`, GH-2113): drop the inset (`lo`/`hi` back to the box
 *    edges), or put the band back (`max(roof, band)`), or lose the cap (`o.min(..., CLOTH_CAP)`);
 *  - G2 each input is wired, on program text: read `positionWorld` for `positionGeometry` (`vMarkPos`); drop the kit term
 *    (`kit: []`); bind `uTeamStrength` by value (no render update);
 *  - G3 slot colours by reference: copy the colour at build (`renderUniform(() => hook.color.value.clone(), ...)`).
 */
import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { NUMBER_OPS } from '../fog-ops';
import {
  MARK_EDGE_PX,
  MARK_MIN_WIDTH,
  TEAM_MASK_FRAGMENT,
  TEAM_MASK_FRAGMENT_HEAD,
  TEAM_MASK_STRENGTH,
  TEAM_NORMAL_SOFT,
  TeamMaskSlots,
  VehicleTeamMaterials,
  clothNoiseOps,
  setTeamMaskPass,
  teamMarkOps,
  type TeamMarkInput,
} from './team-mask';
import { compile, laviMaterial, mainOf, MARK, runUpdate, taggedGeometry, uniformOf, unitDeps, unitFactory, type UnitDeps } from './unit-twin.test-support';

afterEach(() => setTeamMaskPass(true));

const A: [number, number, number, number] = [MARK.roof.x[0], MARK.roof.x[1], MARK.roof.z_half, MARK.roof.min_ny];
const B: [number, number, number, number] = [MARK.roof.y[0], MARK.roof.y[1], MARK.band.min_nz, MARK.exclude_radius];
const KIT = MARK.exclude_uv.map((k) => [k[0], k[1]] as const);
const TEAM: [number, number, number] = [0.0284, 0.159, 0.6939];
// The Lavi's roof box is x -1.7..-0.4 (1.3 m), z_half 0.7. Option B's panel: x -1.674..-0.426 (2% of 1.3 = 0.026 off each end),
// |z| <= 0.672 (0.96 x 0.7). Its length is 1.248, so lu = (x + 1.674) / 1.248.
// The palette keys, LINEAR (#524E47 karst.4 and #6E6960 karst.3, by the sRGB transfer, 5 dp).
const STITCH: [number, number, number] = [0.08438, 0.07619, 0.06301];
const STRAP: [number, number, number] = [0.15593, 0.14126, 0.11697];

function input(over: Partial<TeamMarkInput<number>>): TeamMarkInput<number> {
  return {
    p: [-1.0, 2.4, 0.0],
    n: [0, 1, 0],
    uv: [0.5, 0.5],
    rate: [1e-6, 1e-6, 1e-6],
    a: A,
    b: B,
    kit: KIT,
    strength: TEAM_MASK_STRENGTH,
    team: TEAM,
    diffuse: [0.3, 0.2, 0.1],
    ...over,
  };
}
const maskAt = (over: Partial<TeamMarkInput<number>>): number => teamMarkOps(NUMBER_OPS, input(over)).mask;

describe('G1: the cloth panel maths on numbers (NUMBER_OPS, GH-2113 Option B)', () => {
  it('inside the panel, facing up, reads 0.85 x 1.1 = 0.935; at strength 1 it is capped at 0.97', () => {
    expect(maskAt({})).toBeCloseTo(0.935, 12);
    expect(maskAt({ strength: 1 })).toBe(0.97);
    expect(maskAt({ strength: 0 })).toBe(0);
  });

  it('is INSET from the roof box: 2% of its length off each x end, 4% across', () => {
    // inside the roof box but in the inset strip at each x end
    expect(maskAt({ p: [-1.69, 2.4, 0.0] })).toBe(0);
    expect(maskAt({ p: [-0.41, 2.4, 0.0] })).toBe(0);
    // just inside the inset ends
    expect(maskAt({ p: [-1.67, 2.4, 0.0] })).toBeCloseTo(0.935, 12);
    expect(maskAt({ p: [-0.43, 2.4, 0.0] })).toBeCloseTo(0.935, 12);
    // across: 0.672 is the edge, 0.69 is in the roof box but outside the panel, on either side
    expect(maskAt({ p: [-1.0, 2.4, 0.69] })).toBe(0);
    expect(maskAt({ p: [-1.0, 2.4, -0.69] })).toBe(0);
    expect(maskAt({ p: [-1.0, 2.4, 0.66] })).toBeCloseTo(0.935, 12);
    // off the roof's x span, and below its y span
    expect(maskAt({ p: [1.0, 2.4, 0.0] })).toBe(0);
    expect(maskAt({ p: [-1.0, 2.2, 0.0] })).toBe(0);
  });

  it('draws NO flank band: a point on the band box, facing out, reads 0; a sideways normal on the roof reads 0', () => {
    expect(maskAt({ p: [-1.0, 2.2, 0.9], n: [0, 0, -1] })).toBe(0);
    expect(maskAt({ p: [-1.0, 2.2, -0.9], n: [0, 0, 1] })).toBe(0);
    expect(maskAt({ n: [1, 0, 0] })).toBe(0);
  });

  it('a point at a kit part\'s uv centre reads 0 (the kit exclusion), inside the panel', () => {
    for (const k of KIT) expect(maskAt({ uv: [k[0], k[1]] })).toBe(0);
  });

  it('a strap is webbing grey, whatever the team colour: at lu 0.3 the panel is karst.3, mixed in at 0.97', () => {
    // lu 0.3: x = -1.674 + 0.3 x 1.248 = -1.2996; lu 0.74: x = -0.75048
    for (const x of [-1.2996, -0.75048]) {
      const r = teamMarkOps(NUMBER_OPS, input({ p: [x, 2.4, 0.0], strength: 1, diffuse: [0, 0, 0] }));
      for (let c = 0; c < 3; c++) expect(r.rgb[c]).toBeCloseTo(0.97 * STRAP[c]!, 10);
    }
  });

  it('the stitched border is a dashed dark thread 3.5-7% in from the edge (karst.4 at 0.8 over the cloth)', () => {
    // lu 0.05: x = -1.674 + 0.0624 = -1.6116; z 0: (0.05 + 0) x 38 = 1.9, fract 0.9 >= 0.5, so a stitch. Black team: only the thread.
    const on = teamMarkOps(NUMBER_OPS, input({ p: [-1.6116, 2.4, 0.0], strength: 1, team: [0, 0, 0], diffuse: [0, 0, 0] }));
    for (let c = 0; c < 3; c++) expect(on.rgb[c]).toBeCloseTo(0.97 * 0.8 * STITCH[c]!, 10);
    // z 0.0105: (0.05 + 0.0105) x 38 = 2.299, fract 0.299 < 0.5: the gap in the dash, so nothing over a black team
    const gap = teamMarkOps(NUMBER_OPS, input({ p: [-1.6116, 2.4, 0.0105], strength: 1, team: [0, 0, 0], diffuse: [0, 0, 0] }));
    expect(gap.rgb).toEqual([0, 0, 0]);
    // lu 0.1 is inside the border band's inner edge (0.07): no thread
    const inner = teamMarkOps(NUMBER_OPS, input({ p: [-1.5492, 2.4, 0.0], strength: 1, team: [0, 0, 0], diffuse: [0, 0, 0] }));
    expect(inner.rgb).toEqual([0, 0, 0]);
  });

  it('the folds shade the team colour between 0.78 x 0.9 and 0.9 of it, grey for a white team, never above 1', () => {
    let lo = Infinity;
    let hi = -Infinity;
    for (let k = 0; k < 200; k++) {
      // the panel's middle (lu 0.4-0.6, clear of the straps and the border), across its width
      const x = -1.674 + (0.4 + 0.2 * (k / 199)) * 1.248;
      const z = -0.6 + 1.2 * ((k * 37) % 200) / 199;
      const r = teamMarkOps(NUMBER_OPS, input({ p: [x, 2.4, z], strength: 1, team: [1, 1, 1], diffuse: [0, 0, 0] }));
      expect(r.rgb[0]).toBe(r.rgb[1]);
      expect(r.rgb[1]).toBe(r.rgb[2]);
      lo = Math.min(lo, r.rgb[0]);
      hi = Math.max(hi, r.rgb[0]);
    }
    expect(lo).toBeGreaterThanOrEqual(0.97 * 0.702 - 1e-12);
    expect(hi).toBeLessThanOrEqual(0.97 * 0.9 + 1e-12);
    // the folds are really there: the shade spans most of its range over the panel
    expect(hi - lo).toBeGreaterThan(0.97 * 0.198 * 0.6);
  });

  it('the fold noise is the hash at a lattice point, and stays in 0..1', () => {
    // lattice (0,0,0): fract(0 x 0.3183099 + 0.1) x 17 = 1.7 on each axis; fract(1.7^3 x 5.1) = fract(25.0563) = 0.0563
    expect(clothNoiseOps(NUMBER_OPS, 0, 0, 0)).toBeCloseTo(0.0563, 9);
    for (let k = 0; k < 500; k++) {
      const v = clothNoiseOps(NUMBER_OPS, k * 0.731, k * -0.377, k * 0.119);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('is the chunk the legacy material runs: its constants, literal by literal', () => {
    for (const lit of [
      'mix( uMarkA.x, uMarkA.y, 0.02 )',
      'mix( uMarkA.x, uMarkA.y, 0.98 )',
      'uMarkA.z * 0.96',
      `smoothstep( uMarkA.w - ${TEAM_NORMAL_SOFT}, uMarkA.w + ${TEAM_NORMAL_SOFT}, rlN.y )`,
      'step( 0.035, rlEdge ) * step( rlEdge, 0.07 ) * step( 0.5, fract( ( rlLu + rlP.z ) * 38.0 ) )',
      'max( step( abs( rlLu - 0.3 ), 0.045 ), step( abs( rlLu - 0.74 ), 0.045 ) )',
      'sin( rlLw * 17.0 + rlClothNoise( rlP * 11.0 ) * 5.0 ) * 0.5 + 0.5',
      'uTeamColor * ( 0.78 + 0.22 * rlFold ) * 0.9',
      `mix( rlCloth, vec3( ${STITCH.join(', ')} ), rlStitch * 0.8 )`,
      `mix( rlCloth, vec3( ${STRAP.join(', ')} ), rlStrap )`,
      'min( uTeamStrength * 1.1 * rlIn * rlKit, 0.97 )',
      'max( rlHi - rlLo, 0.0001 )',
    ]) {
      expect(TEAM_MASK_FRAGMENT).toContain(lit);
    }
    expect(TEAM_MASK_FRAGMENT_HEAD).toContain('p = fract( p * 0.3183099 + 0.1 );');
    expect(TEAM_MASK_FRAGMENT_HEAD).toContain('p *= 17.0;');
    expect(TEAM_MASK_FRAGMENT_HEAD).toContain('f = f * f * ( 3.0 - 2.0 * f );');
    // the old painted mark's band, grime and luma are gone from the program
    for (const gone of ['uMarkC', 'uTeamLuma', 'rlBand', 'rlBakeY']) {
      expect(TEAM_MASK_FRAGMENT).not.toContain(gone);
      expect(TEAM_MASK_FRAGMENT_HEAD).not.toContain(gone);
    }
    expect(MARK_MIN_WIDTH).toBe(1e-5);
  });
});

async function marked(d: UnitDeps): Promise<{ slots: TeamMaskSlots; variant: THREE.MeshStandardMaterial; twin: THREE.Material; mesh: THREE.Mesh }> {
  const slots = new TeamMaskSlots(['#2F6FD9', '#D93A2B', '#F2E8D5']);
  const variant = new VehicleTeamMaterials(slots).materialFor(laviMaterial(), 0) as THREE.MeshStandardMaterial;
  const twin = unitFactory(d)(variant);
  return { slots, variant, twin, mesh: new THREE.Mesh(taggedGeometry(0), twin) };
}

describe('G2: each mark input is wired, on program text', () => {
  it('the fragment reads every mark uniform, the kit taps 0..2, and the varyings of the GEOMETRY position and normal', async () => {
    const d = await unitDeps();
    const { twin, mesh } = await marked(d);
    const built = compile(d, mesh, twin);
    for (const name of ['uTeamColor', 'uTeamStrength', 'uMarkA', 'uMarkB', 'uMarkKit0', 'uMarkKit1', 'uMarkKit2', 'uMarkEdge']) {
      expect(built.usedFragment.has(uniformOf(twin, name)), `${name} is bound but the fragment never reads it`).toBe(true);
    }
    const frag = mainOf(built.fragment);
    // The three kit taps, every one, against the map uv.
    for (const i of [0, 1, 2]) expect(frag).toMatch(new RegExp(`step\\( uMarkB\\.w, length\\( vec2\\( \\( \\w+\\.x - uMarkKit${i}\\.x \\), \\( \\w+\\.y - uMarkKit${i}\\.y \\) \\) \\) \\)`));
    // The object-space varyings are the raw attributes (no matrix): the mark turns with the turret.
    const vert = mainOf(built.vertex);
    expect(vert).toMatch(/\bvMarkPos = position;/);
    expect(vert).toMatch(/\bvMarkNrm = normal;/);
    // The coverage's edge width is fwidth x uMarkEdge, per coordinate.
    expect(frag).toContain('fwidth( vMarkPos.x ) * uMarkEdge');
    expect(frag).toContain('fwidth( abs( vMarkPos.z ) ) * uMarkEdge');
    expect(frag).toContain('fwidth( vMarkPos.y ) * uMarkEdge');
  });

  it('every number uniform follows its record on a render update (the strength, the box, the edge)', async () => {
    const d = await unitDeps();
    const { variant, twin } = await marked(d);
    const rec = await import('./team-mask').then((m) => m.teamHookOf(variant));
    if (rec === undefined) throw new Error('spec: the variant has no hook');
    rec.edgePx.value = 2;
    rec.a.value.set(1, 2, 3, 4);
    setTeamMaskPass(false);
    for (const name of ['uTeamStrength', 'uMarkA', 'uMarkEdge']) runUpdate(uniformOf(twin, name));
    expect(uniformOf(twin, 'uTeamStrength').value).toBe(0);
    expect(uniformOf(twin, 'uMarkEdge').value).toBe(2);
    expect((uniformOf(twin, 'uMarkA').value as THREE.Vector4).toArray()).toEqual([1, 2, 3, 4]);
    expect(MARK_EDGE_PX).toBe(1);
  });

  it('a material with no map draws no mark (the legacy #ifdef USE_MAP), and no mark uniform', async () => {
    const d = await unitDeps();
    const slots = new TeamMaskSlots(['#2F6FD9', '#D93A2B', '#F2E8D5']);
    const variant = new VehicleTeamMaterials(slots).materialFor(laviMaterial(), 0) as THREE.MeshStandardMaterial;
    variant.map = null;
    const twin = unitFactory(d)(variant);
    const built = compile(d, new THREE.Mesh(taggedGeometry(0), twin), twin);
    expect(built.fragment).not.toContain('uTeamColor');
  });
});

describe('G3: the slot colours and the shared strength, by reference', () => {
  it('after TeamMaskSlots.set and one render update the twin reads the new colour; the team-mask layer at 0 zeroes it', async () => {
    const d = await unitDeps();
    const { slots, twin } = await marked(d);
    const color = uniformOf(twin, 'uTeamColor');
    slots.set(['#FF0000', '#D93A2B', '#F2E8D5']);
    runUpdate(color);
    // #FF0000 is linear (1, 0, 0).
    expect((color.value as THREE.Vector3).toArray()).toEqual([1, 0, 0]);
    const strength = uniformOf(twin, 'uTeamStrength');
    setTeamMaskPass(false);
    runUpdate(strength);
    expect(strength.value).toBe(0);
    setTeamMaskPass(true);
    runUpdate(strength);
    expect(strength.value).toBe(TEAM_MASK_STRENGTH);
  });
});
