// GH-3300: the breach's lines from the lead's ruling of 23 Dec 2026, "coming out the far side" and "breach
// interrupted", each on a REAL sim, and their words.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { structures, units } from '@lions/data';
import { Sim, fx, type SimEvent } from '@lions/sim';
import { t } from '../i18n/t';
import { breachesSeenEmptied, createBreachWatch, type BreachSight } from './breach-lines';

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

/** The same house and squad, with the squad's charge part set, and a second house well away. `run` feeds the watch every
 *  tick, as the battlefield does; `pinned` holds the squad's suppression between the pin line and the cap. */
function charging(viewer = 0) {
  const sim = new Sim({ seed: 7, width: W, height: W, capacity: 32, breach: true });
  // Unarmed, so a pinned squad lives long enough to break.
  const rifles = sim.addUnitType({ ...units.sarim_rifles, weapons: [] });
  const team = sim.addUnitType(units.demo_squad);
  const houseType = sim.addStructureType(structures.house as StructureJson);
  const house = sim.addStructure(houseType, [10 * W + 10, 10 * W + 11, 11 * W + 10, 11 * W + 11]);
  const other = sim.addStructure(houseType, [22 * W + 22, 22 * W + 23, 23 * W + 22, 23 * W + 23]);
  const man = sim.spawn(rifles, 1, fx.from(12.5), fx.from(10.5));
  sim.queueCommand({ kind: 'garrison', ids: [man], structure: house });
  for (let k = 0; k < 400 && sim.state.garrisonedIn[man] !== house; k++) sim.tick();
  const squad = sim.spawn(team, 0, fx.from(10.5), fx.from(12.5));
  const watch = createBreachWatch(sim, viewer);
  let lines = 0;
  const events: SimEvent[] = [];
  const run = (ticks: number, pinned = false): void => {
    for (let k = 0; k < ticks; k++) {
      if (pinned) sim.state.suppression[squad] = fx.from(0.8);
      events.push(...sim.tick());
      lines += watch();
    }
  };
  const order = (structure = house): void => sim.queueCommand({ kind: 'demolish', ids: [squad], structure, mode: 'breach' });
  const toClock = (): void => {
    for (let k = 0; k < 200 && !(sim.demolitionProgress(squad) > 0.3); k++) run(1);
    expect(sim.demolitionProgress(squad)).toBeGreaterThan(0.3);
  };
  order();
  toClock();
  expect(lines).toBe(0);
  return { sim, squad, house, other, run, order, toClock, events, lines: () => lines };
}

describe('breach interrupted — the team starts again', () => {
  it('is said once when a pin stops a running clock, and not again while the pin holds', () => {
    const w = charging();
    w.run(60, true);
    expect(w.sim.demolitionProgress(w.squad)).toBe(0);
    expect(w.lines()).toBe(1);
  });

  it('is said again only after the clock has run again', () => {
    const w = charging();
    w.run(5, true);
    w.sim.state.suppression[w.squad] = fx.from(0);
    w.toClock();
    expect(w.lines()).toBe(1);
    w.run(5, true);
    expect(w.lines()).toBe(2);
  });

  it('is not said after a halt', () => {
    const w = charging();
    w.sim.queueCommand({ kind: 'halt', ids: [w.squad] });
    w.run(40);
    expect(w.lines()).toBe(0);
  });

  it('is not said after a new breach order on another building, nor after the same order again', () => {
    const moved = charging();
    moved.order(moved.other);
    moved.run(40);
    expect(moved.sim.demolitionProgress(moved.squad)).toBe(0);
    expect(moved.lines()).toBe(0);
    const again = charging();
    again.order();
    again.run(40);
    expect(again.lines()).toBe(0);
  });

  it('is not said again when the pinned team breaks', () => {
    const w = charging();
    w.run(230, true);
    expect(w.sim.state.alive[w.squad]).toBe(1);
    expect(w.sim.state.routed[w.squad]).toBe(1);
    expect(w.lines()).toBe(1);
  });

  it('is not said when the charge fires', () => {
    const w = charging();
    w.run(400);
    expect(w.events.some((e) => e.kind === 'structureBreached')).toBe(true);
    expect(w.lines()).toBe(0);
  });

  it('is not said for a team that is killed, or whose building falls as it is pinned', () => {
    const killed = charging();
    killed.sim.debugKill(killed.squad);
    killed.run(10);
    expect(killed.lines()).toBe(0);
    const fallen = charging();
    // The pin lands at the end of this tick, the clock still up; the house falls before the sim looks again.
    fallen.run(1, true);
    expect(fallen.sim.state.pinned[fallen.squad]).toBe(1);
    expect(fallen.sim.demolitionProgress(fallen.squad)).toBeGreaterThan(0);
    fallen.sim.debugDestroyStructure(fallen.house);
    fallen.run(10, true);
    expect(fallen.lines()).toBe(0);
  });

  // "The team starts again" is only true where it stands. The sim keeps the order of a team put somewhere else, and never
  // walks it back.
  it('is not said to a team put somewhere else, as a field work staked under it does', () => {
    const w = charging();
    w.sim.state.posY[w.squad] = fx.from(16);
    w.run(40);
    expect(w.sim.breachOrderOf(w.squad)).toBe(w.house);
    expect(w.sim.demolitionProgress(w.squad)).toBe(0);
    expect(w.lines()).toBe(0);
  });

  it('is not said to a team working from aboard a carrier that drives off with it', () => {
    const w = charging();
    const carrier = w.sim.spawn(w.sim.addUnitType(units.ifv_namer), 0, fx.from(10.5), fx.from(13.2));
    w.sim.queueCommand({ kind: 'load', ids: [w.squad], carrier });
    for (let k = 0; k < 200 && w.sim.state.carriedBy[w.squad] !== carrier; k++) w.run(1);
    expect(w.sim.state.carriedBy[w.squad]).toBe(carrier);
    w.order();
    w.toClock();
    w.sim.queueCommand({ kind: 'move', ids: [carrier], x: fx.from(24.5), y: fx.from(24.5) });
    w.run(100);
    expect(w.sim.state.carriedBy[w.squad]).toBe(carrier);
    expect(w.sim.breachOrderOf(w.squad)).toBe(w.house);
    expect(w.sim.demolitionProgress(w.squad)).toBe(0);
    expect(w.lines()).toBe(0);
  });

  it('is not said to the other side', () => {
    const w = charging(1);
    w.run(20, true);
    expect(w.lines()).toBe(0);
  });

  it('the battlefield asks on every tick, quiet or not, and says it in the feed', () => {
    const main = readFileSync(join(__dirname, '..', 'main.ts'), 'utf8');
    expect(main).toMatch(/breachInterrupted = createBreachWatch\(sim, me\);/);
    expect(main).toMatch(/const interrupted = breachInterrupted\(\);\s*if \(interrupted > 0 && !tickQuiet\) hud\.note\(t\('intent\.breach\.interrupted'\)/);
  });
});

describe('the ruled words', () => {
  it('are the ruling’s, word for word', () => {
    expect(t('intent.breach.farSide')).toBe("<b>breach</b> — they're coming out the far side");
    expect(t('intent.breach.interrupted')).toBe('<b>breach interrupted</b> — the team starts again');
    expect(t('voice.caption.breaching')).toBe('Breaching.');
  });
});
