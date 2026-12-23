/**
 * GH-3083: `footMuzzleWorld`, `footBarrelError` and `pickFootShooter` on hand-built bones.
 *
 * Every expected number is worked out here from the geometry (a bone at the origin, a barrel along +X, a target on a compass
 * point), never from the code under test. Red-first: the old pick (`pool[turn % n]`, no angle) fails the bearing tests.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  FOOT_MUZZLE_BEARING_MAX_RAD,
  FOOT_MUZZLE_MAX_FROM_CENTRE_TILES,
  footBarrelError,
  footMuzzleWorld,
  pickFootShooter,
  type FootShooterCandidate,
} from './foot-muzzle';

const DEG = Math.PI / 180;

/** A man whose rifle lies along bone +X, tip 1 tile out, bone at `(x, 1, z)` turned `yawDeg` about the up axis (so it points at world bearing yaw: 0 = +x, 90 = -z). */
function man(x: number, z: number, yawDeg: number): FootShooterCandidate {
  const bone = new THREE.Object3D();
  bone.matrixWorld.compose(new THREE.Vector3(x, 1, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawDeg * DEG), new THREE.Vector3(1, 1, 1));
  return { weapon: bone, muzzleTip: [1, 0, 0], muzzleAxis: [1, 0, 0] };
}

describe('footMuzzleWorld', () => {
  it('carries the tip through the bone matrix', () => {
    const out = new THREE.Vector3();
    const m = man(5, 7, 0);
    expect(footMuzzleWorld(m.weapon as THREE.Object3D, [1, 0, 0], 5, 7, out)).not.toBeNull();
    expect([out.x, out.y, out.z]).toEqual([6, 1, 7]);
  });
  it('refuses a tip further than the believable radius from the unit, and a non-finite one', () => {
    const out = new THREE.Vector3();
    const far = man(5 + FOOT_MUZZLE_MAX_FROM_CENTRE_TILES + 1, 7, 0).weapon as THREE.Object3D;
    expect(footMuzzleWorld(far, [0, 0, 0], 5, 7, out)).toBeNull();
    const nan = man(NaN, 7, 0).weapon as THREE.Object3D;
    expect(footMuzzleWorld(nan, [0, 0, 0], 5, 7, out)).toBeNull();
  });
});

describe('footBarrelError', () => {
  // A man at (5, 7) pointing +x (yaw 0); his tip is at (6, 7).
  it('is 0 at a target dead ahead, 90 degrees at one to the side, PI at one behind', () => {
    const m = man(5, 7, 0);
    expect(footBarrelError(m, 16, 7, 5, 7)).toBeCloseTo(0, 6);
    expect(footBarrelError(m, 6, 17, 5, 7)).toBeCloseTo(90 * DEG, 6);
    expect(footBarrelError(m, -4, 7, 5, 7)).toBeCloseTo(180 * DEG, 6);
  });
  it('reads 120 degrees for a rifle turned 120 degrees off the line to the target', () => {
    // pointing at bearing 120 degrees while the target is dead along +x from his tip
    expect(footBarrelError(man(5, 7, 120), 1e7, 7, 5, 7)).toBeCloseTo(120 * DEG, 5);
  });
  it('reads PI for a barrel pointing straight up (no bearing), and null for an unmeasured man', () => {
    const up: FootShooterCandidate = { ...man(5, 7, 0), muzzleAxis: [0, 1, 0] };
    expect(footBarrelError(up, 16, 7, 5, 7)).toBeCloseTo(Math.PI, 6);
    expect(footBarrelError({ weapon: null, muzzleTip: null, muzzleAxis: null }, 16, 7, 5, 7)).toBeNull();
  });
});

describe('pickFootShooter', () => {
  // Target far along +x from a squad at (5, 7). A and B point at it (A a little off, inside the limit); C points 120 degrees off.
  const A = man(5, 7, 10);
  const B = man(5.2, 7.1, -20);
  const C = man(5.1, 6.9, 120);
  const at = (pool: FootShooterCandidate[], turn: number) => pickFootShooter(pool, turn, 40, 7, 5, 7);

  it('the turn goes round only the men who bear, and the man 120 degrees off never shoots', () => {
    const pool = [A, C, B];
    const picks = [0, 1, 2, 3, 4, 5].map((t) => at(pool, t));
    expect(picks).toEqual([A, B, A, B, A, B]);
    expect(picks).not.toContain(C);
  });
  it('men who all bear still take turns, in order', () => {
    const D = man(5.1, 7, 0);
    const picks = [0, 1, 2, 3, 4, 5].map((t) => at([A, B, D], t));
    expect(picks).toEqual([A, B, D, A, B, D]);
  });
  it('when nobody bears, the one who comes closest takes it, on every turn', () => {
    const pool = [man(5, 7, 150), man(5.1, 7, 100), man(5.2, 7, 170)];
    for (let t = 0; t < 6; t++) expect(at(pool, t)).toBe(pool[1]);
  });
  it('the limit is the limit: a man just inside bears, a man just outside does not', () => {
    const inside = man(5, 7, FOOT_MUZZLE_BEARING_MAX_RAD / DEG - 0.5);
    const outside = man(5.1, 7, FOOT_MUZZLE_BEARING_MAX_RAD / DEG + 0.5);
    for (let t = 0; t < 4; t++) expect(at([outside, inside], t)).toBe(inside);
  });
  it('a pool with one unmeasured man, or a single man, is the old pick', () => {
    const blind: FootShooterCandidate = { weapon: null, muzzleTip: null, muzzleAxis: null };
    const pool = [A, blind, C];
    for (let t = 0; t < 6; t++) expect(at(pool, t)).toBe(pool[t % 3]);
    expect(at([C], 0)).toBe(C);
  });
});
