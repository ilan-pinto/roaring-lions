/**
 * GH-1877 (the lead's ruling, 28 Nov): the kneel transition's GH-826 terms apply to modelled hands only, as the lean does.
 * A team without modelled hands takes the pre-1 Nov path, which is what each such team ships (the census on GH-1877):
 *   (a) the blade give-back, -16 deg at half aim (4 a (1 - a));
 *   (b) the aim timing: kneelIn smoothstep((u - 0.2) / 0.8) and kneelOut 1 - smoothstep(u / 0.85) for hands, and
 *       smoothstep((u - 0.3) / 0.7) and 1 - smoothstep(u / 0.5) for everyone else;
 *   (c) the weapon's turn between the ready and the aim frames: a slerp for hands (0dc1e5c0c), the bore lerped with the
 *       roll from world up otherwise.
 * The oracles are literals (smoothstep written out here), never the module's own helpers.
 *
 * The real-input witness is in the PR: dev's motion pass with these guards, run on the committed pre-motion inputs of
 * manpad_team, militia_cell, rpg_team and sarim_rifles (13f667ff), reads 0.05 deg or less against the shipped kneelIn and
 * kneelOut. Without them it reads 49-97 deg.
 */
import { describe, expect, it } from 'vitest';
import { KNEEL_TRANSITION_BLADE_DEG, transitionAim, transitionBladeDeg } from './meshes/motion/kneel';
import { weaponTurn } from './meshes/motion/hold';
import { qaxis, qrot, type Q, type V3 } from './meshes/motion/math';

const ss = (x: number): number => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
const angleDeg = (p: Q, q: Q): number =>
  (2 * Math.acos(Math.min(1, Math.abs(p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3]))) * 180) / Math.PI;

describe('GH-1877: the kneel transition terms, per team kind', () => {
  it('(a) the blade give-back: -16 deg at half aim for modelled hands, none for anyone else', () => {
    expect(KNEEL_TRANSITION_BLADE_DEG).toBe(-16);
    for (const a of [0, 0.25, 0.5, 0.75, 1]) {
      expect(transitionBladeDeg(true, a)).toBeCloseTo(-16 * 4 * a * (1 - a), 12);
      expect(transitionBladeDeg(false, a)).toBe(0);
    }
    expect(transitionBladeDeg(true, 0.5)).toBeCloseTo(-16, 12);
  });

  it('(b) the aim timing: the GH-826 curves for modelled hands, the pre-1 Nov ones for everyone else', () => {
    for (let i = 0; i <= 20; i++) {
      const u = i / 20;
      expect(transitionAim('kneelIn', true, u), `hands kneelIn ${u}`).toBeCloseTo(ss((u - 0.2) / 0.8), 12);
      expect(transitionAim('kneelOut', true, u), `hands kneelOut ${u}`).toBeCloseTo(1 - ss(u / 0.85), 12);
      expect(transitionAim('kneelIn', false, u), `no hands kneelIn ${u}`).toBeCloseTo(ss((u - 0.3) / 0.7), 12);
      expect(transitionAim('kneelOut', false, u), `no hands kneelOut ${u}`).toBeCloseTo(1 - ss(u / 0.5), 12);
    }
    // the two differ where it matters: mid-clip
    expect(Math.abs(transitionAim('kneelIn', true, 0.5) - transitionAim('kneelIn', false, 0.5))).toBeGreaterThan(0.1);
    expect(Math.abs(transitionAim('kneelOut', true, 0.4) - transitionAim('kneelOut', false, 0.4))).toBeGreaterThan(0.2);
  });

  it('(c) the weapon turn: the frames slerped for modelled hands, the bore lerped for everyone else; equal at both ends', () => {
    const axis: V3 = [1, 0, 0], up: V3 = [0, 1, 0];
    // a ready frame pitched 50 deg down and rolled 30 deg, an aim frame level: they differ in pitch AND roll
    const ra = qaxis([0, 0, 1], -(50 * Math.PI) / 180);
    const rolled: Q = (() => {
      const r = qaxis([1, 0, 0], (30 * Math.PI) / 180);
      const p = ra;
      return [
        p[3] * r[0] + p[0] * r[3] + p[1] * r[2] - p[2] * r[1],
        p[3] * r[1] - p[0] * r[2] + p[1] * r[3] + p[2] * r[0],
        p[3] * r[2] + p[0] * r[1] - p[1] * r[0] + p[2] * r[3],
        p[3] * r[3] - p[0] * r[0] - p[1] * r[1] - p[2] * r[2],
      ] as Q;
    })();
    const rb: Q = [0, 0, 0, 1];
    const da = qrot(rolled, axis), db = qrot(rb, axis);
    const handsMid = weaponTurn(true, rolled, rb, da, db, 0.5, axis, up);
    const plainMid = weaponTurn(false, rolled, rb, da, db, 0.5, axis, up);
    // hands: exactly half way along the great arc between the two frames
    expect(angleDeg(handsMid, rolled)).toBeCloseTo(angleDeg(handsMid, rb), 6);
    // no hands: the bore is the normalised lerp of the two bores and the roll comes from world up (none of the 30 deg)
    const bore = qrot(plainMid, axis);
    const lerp = [(da[0] + db[0]) / 2, (da[1] + db[1]) / 2, (da[2] + db[2]) / 2];
    const n = Math.hypot(lerp[0], lerp[1], lerp[2]);
    for (let i = 0; i < 3; i++) expect(bore[i]).toBeCloseTo(lerp[i] / n, 9);
    expect(qrot(plainMid, [0, 0, 1])[1]).toBeCloseTo(0, 9); // the side axis stays level: no inherited roll
    // ...and the two turns differ mid-way, which is what moved the shipped non-hands kneel clips
    expect(angleDeg(handsMid, plainMid)).toBeGreaterThan(5);
    // at full aim both are the aim frame
    expect(angleDeg(weaponTurn(true, rolled, rb, da, db, 1, axis, up), rb)).toBeLessThan(1e-6);
    expect(angleDeg(weaponTurn(false, rolled, rb, da, db, 1, axis, up), rb)).toBeLessThan(1e-6);
  });
});
