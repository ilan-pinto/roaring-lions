import { describe, expect, it } from 'vitest';
import type { SocketLike } from '@lions/net';
import { buildMatchWorld } from '../../../packages/app/src/net/match-world';
import { assignHosts } from './soak';
import { cuttable, heavyPerCall, massWorld, policyFor } from './soak-host';
import { MASS_PER_SIDE, defaultPlan } from './soak-plan';
import { versusConfig } from './test-config';

// GH-1790: the seat host's parts that need no relay. Literals: the design's heavy pair is 120 orders a minute a
// seat; a policy call in a realtime room is every 100 ticks (5 s); a mass room has 150 living a side.

const living = (w: ReturnType<typeof buildMatchWorld>, side: 0 | 1): number => {
  let n = 0;
  for (let i = 0; i < w.sim.entityCount; i++) if (w.sim.state.alive[i] !== 0 && w.sim.state.side[i] === side) n++;
  return n;
};

describe('the heavy pair', () => {
  it('is 10 orders a call, one call every 5 s: 120 a minute a seat', () => {
    expect(heavyPerCall()).toBe(10);
    expect((heavyPerCall() * 60) / 5).toBe(120);
  });
  it('the heavy policy returns that many moves of 30 ids each', () => {
    const w = buildMatchWorld(versusConfig('milh_flats_l'));
    const own = w.bySide[0].map((id) => ({ id }));
    const cmds = policyFor('heavy')({ units: own, camp: [12, 12] } as never) as { kind: string; ids: number[] }[];
    expect(cmds).toHaveLength(10);
    expect(cmds.every((c) => c.kind === 'move')).toBe(true);
    expect(Math.max(...cmds.map((c) => c.ids.length))).toBe(Math.min(30, own.length));
  });
  it('idle orders nothing, and a mass-heavy room plays the heavy script', () => {
    expect(policyFor('idle')({ units: [], contacts: [], camp: [0, 0], enemyCamp: [0, 0] } as never)).toEqual([]);
    expect(policyFor('mass-heavy').toString()).toBe(policyFor('heavy').toString());
  });
});

describe('massWorld: 150 a side, identically in two worlds', () => {
  const a = buildMatchWorld(versusConfig('milh_flats_l'));
  const b = buildMatchWorld(versusConfig('milh_flats_l'));
  it('adds the bodies to reach 150 living a side', () => {
    expect(living(a, 0)).toBe(15);
    expect(living(a, 1)).toBe(15);
    const added = massWorld(a, MASS_PER_SIDE);
    expect(added).toBe(2 * (MASS_PER_SIDE - 15));
    expect(living(a, 0)).toBe(MASS_PER_SIDE);
    expect(living(a, 1)).toBe(MASS_PER_SIDE);
    expect(a.sim.entityCount).toBe(2 * MASS_PER_SIDE);
  });
  it('is deterministic: two worlds built from one config and filled alike hash alike, and one left alone does not', () => {
    massWorld(b, MASS_PER_SIDE);
    expect(b.sim.hash()).toBe(a.sim.hash());
    expect(buildMatchWorld(versusConfig('milh_flats_l')).sim.hash()).not.toBe(a.sim.hash());
  });
  it.each(['milh_flats_l', 'wadi_tarfan_l', 'rujm_sawda'])('puts every body on an open tile of %s', (map) => {
    const w = buildMatchWorld(versusConfig(map));
    const sim = w.sim;
    // The ground round an anchor is open on every shipped map, so wall off a checkerboard of it: a body that
    // landed on one of those tiles would be the guard failing, and only then.
    for (const side of [0, 1] as const) {
      const [ax, ay] = w.anchors[w.endOfSide[side]];
      for (let dy = -8; dy <= 8; dy++) for (let dx = -8; dx <= 8; dx++) if ((dx + dy) % 2 === 0 && (dx !== 0 || dy !== 0)) sim.blocked[(ay + dy) * sim.width + ax + dx] = 1;
    }
    const before = sim.entityCount;
    massWorld(w, MASS_PER_SIDE);
    expect(sim.entityCount).toBeGreaterThan(before);
    for (let i = before; i < sim.entityCount; i++) {
      const x = sim.state.posX[i] >> 16;
      const y = sim.state.posY[i] >> 16;
      expect(sim.blocked[y * sim.width + x]).toBe(0);
    }
  });
  it('refuses a side with no force to repeat, rather than filling it with nothing', () => {
    const c = buildMatchWorld(versusConfig('milh_flats_l'));
    expect(() => massWorld({ ...c, bySide: [[], c.bySide[1]] }, 20)).toThrow('side 0 has no default force');
  });
});

describe('cuttable: a line that can be cut for a while', () => {
  const sock = (): SocketLike & { closed: number } => {
    const s = { onopen: null, onmessage: null, onclose: null, send: () => {}, closed: 0, close: () => { s.closed++; } } as SocketLike & { closed: number };
    return s;
  };
  it('closes the live socket and refuses every open until the line is back, then opens again', async () => {
    let t = 1000;
    const made: (SocketLike & { closed: number })[] = [];
    const c = cuttable('ws://x', 'http://x', () => t, () => { const s = sock(); made.push(s); return s; });
    const first = c.open();
    expect(made).toHaveLength(1);
    c.cutFor(5000);
    expect(made[0].closed).toBe(1);
    // during the cut: no real socket is made, and the stand-in closes (code 1006) so the transport retries
    t = 3000;
    const dead = c.open();
    let code = 0;
    dead.onclose = (e) => { code = e.code ?? 0; };
    await new Promise((r) => setTimeout(r, 5));
    expect(made).toHaveLength(1);
    expect(code).toBe(1006);
    expect(c.refused()).toBe(1);
    // the line is back at exactly the end of the cut
    t = 5999;
    c.open();
    expect(made).toHaveLength(1);
    t = 6000;
    const back = c.open();
    expect(made).toHaveLength(2);
    expect(back).toBe(made[1]);
    expect(first).toBe(made[0]);
  });
});

describe('assignHosts: the heavy rooms are spread over the hosts', () => {
  it('puts no two 150-a-side rooms on one host while a host has none', () => {
    const plan = defaultPlan();
    const owner = assignHosts(plan, 3);
    const mass = plan.map((p, i) => ({ p, h: owner[i] })).filter((x) => x.p.play.startsWith('mass'));
    const perHost = [0, 1, 2].map((h) => mass.filter((m) => m.h === h).length);
    expect(Math.max(...perHost) - Math.min(...perHost)).toBeLessThanOrEqual(1);
    expect(new Set(owner).size).toBe(3);
  });
  it('one host takes everything', () => {
    expect(assignHosts(defaultPlan(), 1).every((h) => h === 0)).toBe(true);
  });
});
