/** The swinging headcloth and the ease of a limb, on cases worked by hand (GH-2961). The shipped files: `mesh_death_rest.test.ts`. */
import { describe, expect, it } from 'vitest';
import { easeIn } from './dead-limbs';
import { hang, type ClothAt, type ClothShape } from './headcloth';
import { qaxis, qmul, qrot, type Q, type V3 } from './math';

/** A strip 0.3 m long hanging straight down from the joint, the man facing +x. */
const strip: ClothShape = { weight: [0, -0.15, 0], points: [[0, 0, 0], [0, -0.1, 0], [0, -0.2, 0], [0, -0.3, 0]], ahead: [1, 0, 0] };
const upright: Q = [0, 0, 0, 1];
/** About +z: positive leans him BACK (his up goes to -x), negative bows him towards +x. */
const leant = (deg: number): Q => qaxis([0, 0, 1], (deg * Math.PI) / 180);
const times = (s: number): number[] => Array.from({ length: Math.round(s * 96) + 1 }, (_, i) => i / 96);
const run = (s: number, at: (t: number) => ClothAt): V3[] => hang(strip, times(s), times(s).map(at)).map((q) => qrot(q, [0, -1, 0]));
/** Degrees ahead of (+) or behind (-) straight down. */
const ahead = (d: V3): number => (Math.atan2(d[0], -d[1]) * 180) / Math.PI;

describe('a headcloth that hangs', () => {
  it('hangs straight down from a man who stands still, however long', () => {
    for (const d of run(2, () => ({ pivot: [0, 1.5, 0], chest: upright }))) expect(Math.abs(ahead(d))).toBeLessThan(0.01);
  });
  it('hangs straight down from a man bowed forward, off his chest', () => {
    const d = run(1, () => ({ pivot: [0, 1.5, 0], chest: leant(-30) }));
    expect(Math.abs(ahead(d[d.length - 1]))).toBeLessThan(0.5);
  });
  it('lies on the chest of a man leant back: it cannot go into him', () => {
    const d = run(1, () => ({ pivot: [0, 1.5, 0], chest: leant(50) }));
    expect(ahead(d[d.length - 1])).toBeCloseTo(50, 1);
  });
  it('lags behind a head that starts forward, never by going into his chest, and hangs again within a second of its stopping', () => {
    // He steps back at 1 m/s for 0.3 s: the cloth is left behind, ahead of him.
    const d = run(2, (t) => ({ pivot: [-Math.min(t, 0.3), 1.5, 0], chest: upright }));
    const worst = Math.max(...d.map(ahead));
    expect(worst).toBeGreaterThan(5);
    expect(worst).toBeLessThan(45);
    expect(Math.abs(ahead(d[Math.round(1.3 * 96)]))).toBeLessThan(1);
    // The other way his chest carries it along.
    for (const x of run(1, (t) => ({ pivot: [Math.min(t, 0.3), 1.5, 0], chest: upright }))) expect(ahead(x)).toBeGreaterThan(-0.01);
  });
  it('is damped: let go from the side, it comes back once and does not swing through', () => {
    const d = run(2, (t) => ({ pivot: [0, 1.5, 0], chest: t < 0.5 ? leant(50) : upright }));
    const after = d.slice(Math.ceil(0.6 * 96)).map(ahead);
    for (let i = 1; i < after.length; i++) expect(after[i]).toBeLessThan(after[i - 1] + 1e-6);
    expect(after[after.length - 1]).toBeLessThan(0.5);
  });
  it('does not ring: thrown on when his head stops, clear of a bowed chest, it comes back once and no further', () => {
    const d = run(2, (t) => ({ pivot: [-Math.min(t, 0.3), 1.5, 0], chest: leant(-40) }));
    const after = d.slice(Math.ceil(0.3 * 96)).map(ahead);
    const thrown = after.indexOf(Math.min(...after));
    expect(after[thrown]).toBeLessThan(-5);
    expect(Math.max(...after.slice(thrown))).toBeLessThan(0.5);
  });
  it('is drawn back in good time from ground that comes up fast', () => {
    // Face down and level, falling at 3 m/s: folded only when it touched, its hem would go at over 1,000 degrees a second.
    const at = (t: number): ClothAt => ({ pivot: [0, Math.max(0.12, 1.2 - 3 * Math.max(0, t - 0.5)), 0], chest: leant(-90) });
    const d = run(1.5, at);
    for (let i = 1; i < d.length; i++) {
      const c = d[i][0] * d[i - 1][0] + d[i][1] * d[i - 1][1] + d[i][2] * d[i - 1][2];
      expect.soft((Math.acos(Math.min(1, c)) * 180 * 96) / Math.PI, `at ${(i / 96).toFixed(2)} s: degrees a second`).toBeLessThan(400);
    }
  });
  it('slides off a man on his back no further to the side than the ground lets it', () => {
    // Flat on his back and rolled 60 degrees onto one side, his neck 0.03 m up: slid 35 degrees downhill it would be under the ground however far out it swung.
    const rolled = qmul(qaxis([1, 0, 0], (60 * Math.PI) / 180), leant(90));
    const d = run(2, () => ({ pivot: [0, 0.03, 0], chest: rolled }));
    const hem = 0.03 + 0.3 * d[d.length - 1][1];
    expect(hem).toBeGreaterThan(0);
    expect(hem).toBeLessThan(0.02);
  });
  it('says so when there is no way clear, instead of leaving it in the ground', () => {
    expect(() => run(0.5, () => ({ pivot: [0, -0.1, 0], chest: upright }))).toThrow(/no swing clears it/);
  });
  it('folds on the ground instead of going into it, without a jump, over a chest that comes down level', () => {
    // Face down, level, the joint sinking from 0.6 m to 0.1 m: straight down it is 0.3 m long.
    const at = (t: number): ClothAt => ({ pivot: [0, Math.max(0.1, 0.6 - 0.5 * t), 0], chest: leant(-90) });
    const qs = hang(strip, times(1.5), times(1.5).map(at));
    let was: V3 | null = null;
    qs.forEach((q, i) => {
      const low = at(times(1.5)[i]).pivot[1] + Math.min(...strip.points.map((p) => qrot(q, p)[1]));
      expect.soft(low, `at ${(i / 96).toFixed(2)} s`).toBeGreaterThan(0);
      const d = qrot(q, [0, -1, 0]);
      if (was) expect.soft((Math.acos(Math.min(1, d[0] * was[0] + d[1] * was[1] + d[2] * was[2])) * 180 * 96) / Math.PI, `at ${(i / 96).toFixed(2)} s: degrees a second`).toBeLessThan(900);
      was = d;
    });
  });
});

describe('the ease of a limb', () => {
  it('takes the whole of the time when nothing is in the way, and ends at the full turn', () => {
    const s = easeIn(new Array<number>(41).fill(1), 10)!;
    expect(s.slice(0, 11).every((x) => x === 0)).toBe(true);
    expect(s[25]).toBeCloseTo(0.5, 6);
    expect(s[40]).toBe(1);
  });
  it('waits for the ground to leave room, and gives up when it never does', () => {
    const room = Array.from({ length: 41 }, (_, i) => (i < 20 ? 0 : 1));
    const s = easeIn(room, 5)!;
    expect(s.every((x, i) => x <= room[i])).toBe(true);
    expect(s[19]).toBe(0);
    expect(s[40]).toBe(1);
    expect(easeIn(new Array<number>(41).fill(0.5), 5)).toBeNull();
  });
});
