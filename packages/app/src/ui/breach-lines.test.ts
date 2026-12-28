// GH-3300: the three breach lines of the lead's ruling of 23 Dec 2026. Here: the far-side line, on a REAL sim, and the
// words of the two that are built. ("breach interrupted" is not: the sim publishes nothing that says an order survived.)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { structures, units } from '@lions/data';
import { Sim, fx, type SimEvent } from '@lions/sim';
import { t } from '../i18n/t';
import { breachesSeenEmptied, type BreachSight } from './breach-lines';

const W = 32;
type StructureJson = Parameters<Sim['addStructureType']>[0];

/** A house at (10,10)-(11,11) with a Sarim squad inside and a demolition squad ordered to breach it from the south. */
function breached(seen: (x: number, y: number) => boolean, viewer = 0) {
  const sim = new Sim({ seed: 7, width: W, height: W, capacity: 32, breach: true });
  const rifles = sim.addUnitType(units.sarim_rifles);
  const team = sim.addUnitType(units.demo_squad);
  const house = sim.addStructure(sim.addStructureType(structures.house as StructureJson), [10 * W + 10, 10 * W + 11, 11 * W + 10, 11 * W + 11]);
  const man = sim.spawn(rifles, 1, fx.from(12.5), fx.from(10.5));
  sim.queueCommand({ kind: 'garrison', ids: [man], structure: house });
  for (let k = 0; k < 400 && sim.state.garrisonedIn[man] !== house; k++) sim.tick();
  expect(sim.state.garrisonedIn[man]).toBe(house);
  const squad = sim.spawn(team, 0, fx.from(10.5), fx.from(12.5));
  sim.queueCommand({ kind: 'demolish', ids: [squad], structure: house, mode: 'breach' });
  const sight: BreachSight = {
    viewer,
    side: (id) => sim.state.side[id],
    pos: (id) => ({ x: fx.toNumber(sim.state.posX[id]), y: fx.toNumber(sim.state.posY[id]) }),
    isVisible: seen,
  };
  let lines = 0;
  let out: { x: number; y: number } | null = null;
  for (let k = 0; k < 900; k++) {
    const events = sim.tick();
    if (events.some((e) => e.kind === 'structureBreached')) out = sight.pos(man);
    lines += breachesSeenEmptied(events, sight);
  }
  return { lines, out };
}

describe('breach — they’re coming out the far side', () => {
  it('is said once, at the breach that puts a man out in sight', () => {
    const r = breached(() => true);
    expect(r.out).not.toBeNull();
    expect(r.lines).toBe(1);
  });

  // The man comes out north of the house; the team stands south of it. Sight of the team's side alone says nothing.
  it('is not said when he comes out where the player cannot see him', () => {
    const r = breached((_x, y) => y > 11);
    expect(r.out!.y).toBeLessThan(10);
    expect(r.lines).toBe(0);
    expect(breached((_x, y) => y < 10).lines).toBe(1);
  });

  it('is not said to the side whose own man was thrown out', () => {
    expect(breached(() => true, 1).lines).toBe(0);
  });

  it('is not said for a breach that put nobody out, nor for a man leaving a building no charge opened', () => {
    const sight: BreachSight = { viewer: 0, side: (id) => (id === 0 ? 0 : 1), pos: () => ({ x: 1, y: 1 }), isVisible: () => true };
    const blown: SimEvent = { kind: 'structureBreached', tick: 1, structure: 4, by: 0 };
    const left = (structure: number): SimEvent => ({ kind: 'garrison', tick: 1, entity: 1, structure, entered: false });
    expect(breachesSeenEmptied([blown], sight)).toBe(0);
    expect(breachesSeenEmptied([left(4)], sight)).toBe(0);
    expect(breachesSeenEmptied([left(5), blown], sight)).toBe(0);
    expect(breachesSeenEmptied([left(4), blown], sight)).toBe(1);
  });

  it('the battlefield says it in the feed, from the tick’s events and this screen’s own fog', () => {
    const main = readFileSync(join(__dirname, '..', 'main.ts'), 'utf8');
    expect(main).toMatch(/breachesSeenEmptied\(events, breachSight\)[^\n]*hud\.note\(t\('intent\.breach\.farSide'\)/);
    expect(main).toMatch(/breachSight: BreachSight = \{[\s\S]{0,400}isVisible: \(x, y\) => renderer\.isVisible\(x, y\)/);
  });
});

describe('the ruled words', () => {
  it('are the ruling’s, word for word', () => {
    expect(t('intent.breach.farSide')).toBe("<b>breach</b> — they're coming out the far side");
    expect(t('voice.caption.breaching')).toBe('Breaching.');
  });
});
