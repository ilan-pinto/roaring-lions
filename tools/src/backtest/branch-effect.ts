// GH-1384 slice 1: does an upgrade CHOICE change anything a player can meet?
//
// The branch rules (`tools/validate_branches.mjs`) compare the two patches as numbers, and the balance gates check
// that a branch breaks no target. Neither can see a branch that does nothing at all: the sim reads armour and
// penetration only for a HARD target (`SOFT_ARMOR_LIMIT`), and no enemy is one. So this asks the sim. The unit with
// the branch and the unit holding only the tier below run the same fights side by side, and the first tick on which
// anything differs answers yes.
//
// What is compared is what happens (alive, hp, position, suppression, and what side 0 has spotted), never
// `sim.hash()`: the hash records each shot's penetration, so it differs for a number nothing ever reads.
import { Sim, fx, type UnitTypeJson } from '@lions/sim';

const SEEDS = [91_000_000, 91_000_001];
const TICKS = 1200;

/** `far` is for sight and optics: the enemy walks in from beyond every sight radius. */
export const SCENARIOS = ['close', 'long', 'advance', 'far'] as const;
type Scenario = (typeof SCENARIOS)[number];

function setUp(mine: UnitTypeJson, foe: UnitTypeJson, scen: Scenario, seed: number) {
  const sim = new Sim({ seed, width: 48, height: 24, capacity: 16 });
  const a = sim.addUnitType(mine);
  const b = sim.addUnitType(foe);
  const range = Math.max(0, ...(mine.weapons ?? []).map((w) => w.range_tiles));
  const d = { close: 5, long: Math.min(Math.max(range, 8) - 0.5, 20), advance: 20, far: 30 }[scen];
  const x0 = 8.5;
  const x1 = x0 + d;
  const ours = [sim.spawn(a, 0, fx.from(x0), fx.from(10.5)), sim.spawn(a, 0, fx.from(x0), fx.from(13.5))];
  const theirs = [0, 1, 2].map((i) => sim.spawn(b, 1, fx.from(x1), fx.from(9.5 + i * 2), 32768));
  if (scen === 'advance') sim.queueCommand({ kind: 'attackMove', ids: ours, x: fx.from(x1), y: fx.from(11.5) });
  if (scen === 'far') sim.queueCommand({ kind: 'attackMove', ids: theirs, x: fx.from(x0), y: fx.from(11.5) });
  return { sim, theirs };
}

function seen(s: ReturnType<typeof setUp>): number[] {
  const st = s.sim.state;
  const out: number[] = [];
  for (let i = 0; i < s.sim.entityCount; i++) out.push(st.alive[i], st.hp[i], st.posX[i], st.posY[i], st.suppression[i]);
  for (const t of s.theirs) out.push(s.sim.contactLevel(0, t));
  return out;
}

/**
 * The first fight in which `upgraded` and `below` part ways, as `<scenario>:<enemy id>`, or null when no fight against
 * any of `foes` differs anywhere: the choice does nothing.
 */
export function firstDifference(below: UnitTypeJson, upgraded: UnitTypeJson, foes: readonly UnitTypeJson[]): string | null {
  for (const foe of foes) {
    for (const scen of SCENARIOS) {
      for (const seed of SEEDS) {
        const p = setUp(below, foe, scen, seed);
        const q = setUp(upgraded, foe, scen, seed);
        for (let t = 0; t < TICKS; t++) {
          p.sim.tick();
          q.sim.tick();
          const a = seen(p);
          const b = seen(q);
          if (a.length !== b.length || a.some((v, i) => v !== b[i])) return `${scen}:${foe.id}`;
        }
      }
    }
  }
  return null;
}
