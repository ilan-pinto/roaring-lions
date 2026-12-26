/** GH-3152: how the two medics pass each other on the walk up to a man they will pull. The walk itself, in the renderer, is in
 *  `ThreeRenderer.take-hold.test.ts`. */
import { describe, expect, it } from 'vitest';
import { PASS_APART_M, passed, passOffset, planPass, tendPlace, type Pass, type TendMan } from './tend';

const MAN: TendMan = { x: 0, z: 0, yaw: 0 };
type At = { readonly x: number; readonly z: number };

/** Every pair who set out `far` metres from him, 0.76 apart, whichever way they stand to each other. */
function* pairs(): Generator<readonly [At, At]> {
  for (const far of [3, 6, 12]) {
    for (let a = 0; a < 360; a += 10) {
      for (let b = 0; b < 360; b += 10) {
        const [ra, rb] = [(a * Math.PI) / 180, (b * Math.PI) / 180];
        const [cx, cz, dx, dz] = [far * Math.cos(ra), far * Math.sin(ra), 0.38 * Math.cos(rb), 0.38 * Math.sin(rb)];
        yield [{ x: cx + dx, z: cz + dz }, { x: cx - dx, z: cz - dz }];
      }
    }
  }
}

/** Where the one who gives way is, `u` of the way along. */
function second(at: readonly [At, At], pass: Pass, u: number): At {
  const to = tendPlace(MAN, pass.first === 0 ? 1 : -1);
  const from = at[pass.first];
  const off = passOffset(MAN, pass, u);
  return { x: from.x + (to.x - from.x) * u + off.x, z: from.z + (to.z - from.z) * u + off.z };
}

describe('how two medics pass each other', () => {
  it('one goes straight, the other from where he stood to his own place, in even steps, never nearer than the rim', () => {
    let round = 0;
    for (const at of pairs()) {
      const pass = planPass(MAN, at);
      const his = tendPlace(MAN, pass.first === 0 ? -1 : 1);
      const [a, b] = [second(at, pass, 0), second(at, pass, 1)];
      expect(Math.hypot(a.x - at[1 - pass.first].x, a.z - at[1 - pass.first].z)).toBeLessThan(1e-6);
      expect(Math.hypot(b.x - his.x, b.z - his.z)).toBeLessThan(1e-6);
      const steps: number[] = [];
      let [was, len, gone]: [At | null, number, boolean] = [null, 0, false];
      for (let k = 0; k <= 40; k++) {
        const off = passOffset(MAN, pass, k / 40);
        expect(Math.hypot(off.x, off.z)).toBeGreaterThan(PASS_APART_M - 1e-6);
        if (was) steps.push(Math.hypot(off.x - was.x, off.z - was.z));
        // Let go, he only gets further away; and he is let go in the end.
        if (gone) expect(Math.hypot(off.x, off.z)).toBeGreaterThan(Math.hypot(was!.x, was!.z) - 1e-9);
        gone = off.past;
        was = off;
        len += steps.at(-1) ?? 0;
      }
      expect(gone).toBe(true);
      expect(Math.max(...steps)).toBeLessThan(1.02 * Math.min(...steps));
      const [from, to] = [passOffset(MAN, pass, 0), passOffset(MAN, pass, 1)];
      if (len > Math.hypot(to.x - from.x, to.z - from.z) + 1e-3) round++;
    }
    expect(round).toBeGreaterThan(1000);
  });

  it('two who stand at their places already have the whole way behind them, and one who is pushed back never less than none', () => {
    const there = planPass(MAN, [tendPlace(MAN, 1), tendPlace(MAN, -1)]);
    expect(there.len).toBe(0);
    expect(passed(there, 0)).toBe(1);
    expect(passed(there, 0.2)).toBe(1);
    const pass = { ...there, len: 4 };
    expect([5, 4, 3, 1, 0].map((toGo) => passed(pass, toGo))).toEqual([0, 0, 0.25, 0.75, 1]);
    // Drawn on one spot, they still have a way apart.
    const same = passOffset(MAN, { first: 0, len: 1, x: 0, z: 0 }, 0.5);
    expect(Number.isFinite(same.x + same.z)).toBe(true);
  });
});
