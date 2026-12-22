// GH-2935 (part of GH-7): men a device's blast wounds survive that same blast (the lead, 22 Dec). The direct effect on the trigger can
// drop its men as wounded bodies at its feet; the splash that follows used to read the entity count after them and kill them on the
// detonation tick, so nobody was left to rescue. A later blast still hurts them. And the read that found it found a missing test: a
// device's trigger reports contact to its formation. Every world is hand-built and every expectation a literal read off a run and
// checked against the rule it pins; each names the one-line mutation that turns it red.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { fx } from './fixed';
import type { FormationJson } from './formation-template';
import { DW_DEVICE, DW_SQUAD, DW_TANK } from './device-world.test-helper';
import { Sim, type SimEvent, type UnitTypeJson } from './sim';
import { WOUND_DOWN } from './tuning';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const at = (n: number): number => fx.from(n);

/** The world's rifle squad (400 hp) with four men and a sure wound roll: every man the device drops lies down wounded. */
const WSQUAD: UnitTypeJson = {
  ...DW_SQUAD,
  id: 'dwd_squad',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 }, figures: 4, wounds: { wound_chance: 1, bleed_s: 60, type: 'dwd_wounded' } },
};
const WOUNDED: UnitTypeJson = {
  id: 'dwd_wounded',
  role: 'wounded',
  hull: { hp: 30, armor: { front: 0, side: 0, rear: 0 }, can_embark: true },
  mobility: { speed_tiles_s: 0.12 },
  sensors: { optics: 0.5, sight_tiles: 0, signature: 0.3 },
};
/** A medic with no seat: he treats a man where he lies and goes on to the next. */
const MEDIC: UnitTypeJson = {
  ...DW_SQUAD,
  id: 'dwd_medic',
  abilities: ['rescue'],
  rescue: { radius_tiles: 8, treat_s: 6, drag_speed_mult: 0.5, carry_speed_mult: 0.75 },
};

interface Run {
  readonly sim: Sim;
  readonly events: SimEvent[];
}
function step(r: Run, n: number, drive: (t: number) => void = () => {}): void {
  for (let i = 0; i < n; i++) {
    drive(r.sim.tickCount);
    for (const e of r.sim.tick()) r.events.push(e);
  }
}
const of = <K extends SimEvent['kind']>(evs: readonly SimEvent[], k: K): Extract<SimEvent, { kind: K }>[] =>
  evs.filter((e): e is Extract<SimEvent, { kind: K }> => e.kind === k);

/** A 24 x 12 open field. Side 1's device on tile (8, 3), its centre (8.5, 3.5); with `second`, another on tile (8, 4), whose
 *  splash reaches the first one's trigger point (1.25 tiles off) but whose trigger ring the squad's row never enters (1 tile off).
 *  Side 0's wounds-carrying squad walks east along row 3 from (2.5, 3.5) at tick 1 and sets the first off. */
function field(opts: { medic?: boolean; second?: boolean; bystander?: boolean } = {}): Run & { squad: number; medic: number; walker: number; bystander: number } {
  const sim = new Sim({ seed: 0x2935, width: 24, height: 12, capacity: 32 });
  const sq = sim.addUnitType(WSQUAD);
  sim.addUnitType(WOUNDED);
  const md = sim.addUnitType(MEDIC);
  const plain = sim.addUnitType(DW_SQUAD);
  sim.addDeviceType(DW_DEVICE);
  sim.addDevice('dw_charge', 8, 3, 1);
  if (opts.second) sim.addDevice('dw_charge', 8, 4, 1);
  const squad = sim.spawn(sq, 0, at(2.5), at(3.5));
  const medic = opts.medic ? sim.spawn(md, 0, at(4.5), at(8.5)) : -1;
  const walker = opts.second ? sim.spawn(plain, 0, at(8.5), at(10.5)) : -1;
  // Side 1's own squad a tile east of the device, inside its splash: the owner never sets it off, and the blast has no side filter.
  const bystander = opts.bystander ? sim.spawn(plain, 1, at(9.5), at(3.5)) : -1;
  const r: Run = { sim, events: [] };
  step(r, 1);
  sim.queueCommand({ kind: 'move', ids: [squad], x: at(14.5), y: at(3.5) });
  return { ...r, squad, medic, walker, bystander };
}

/** Steps until device `d` goes off (at most 400 ticks); its event. */
function untilDetonated(r: Run, d: number, drive?: (t: number) => void): Extract<SimEvent, { kind: 'deviceDetonated' }> {
  for (let i = 0; i < 400; i++) {
    step(r, 1, drive);
    const hit = of(r.events, 'deviceDetonated').find((e) => e.device === d);
    if (hit) return hit;
  }
  throw new Error(`device ${d} never went off`);
}

describe('men a device wounds survive that same blast (GH-2935)', () => {
  it('the trigger\'s men lie down wounded on the detonation tick and are alive after it', () => {
    const r = field();
    const det = untilDetonated(r, 0);
    // 5.25 tiles from (2.5, 3.5) to the ring's edge at 1.2 tiles/s, set off from tick 1: tick 88.
    expect([det.trigger, det.tick]).toEqual([r.squad, 88]);
    const down = of(r.events, 'woundedDown').filter((e) => e.tick === det.tick);
    // 420 at the centre against 400 hp: the squad is gone, and each of its four men rolls a sure wound. The squad is id 0, so
    // the four bodies are ids 1 to 4 (literal, not `figures`).
    expect(down.map((e) => e.entity)).toEqual([1, 2, 3, 4]);
    // Mutation: drop `before` from the splash (or read the count after the direct effect): all four are destroyed this tick.
    expect(of(r.events, 'destroyed').filter((e) => e.entity !== r.squad).map((e) => e.entity)).toEqual([]);
    const s = r.sim.state;
    expect(down.map((e) => [s.alive[e.entity], s.woundState[e.entity]])).toEqual([
      [1, WOUND_DOWN],
      [1, WOUND_DOWN],
      [1, WOUND_DOWN],
      [1, WOUND_DOWN],
    ]);
  });

  it('the bound spares only the new bodies: a man who stood in the radius before the blast is hit, whatever his id', () => {
    const r = field({ bystander: true });
    // The bystander is spawned after the trigger (id 1 above the squad's 0): a bound cut at the trigger would miss him.
    expect([r.squad, r.bystander]).toEqual([0, 1]);
    const det = untilDetonated(r, 0);
    expect(of(r.events, 'woundedDown').filter((e) => e.tick === det.tick).map((e) => e.entity)).toEqual([2, 3, 4, 5]);
    // One tile from the centre of a 1.6-tile splash: 420 x (1 - 1/1.6) = 157.5 off 400 hp, 242.5 left. In Q16.16 the falloff's
    // division and the damage product each truncate, so the run reads 15892060 raw, 420 words (0.006 hp) under 242.5's 15892480.
    // Mutation: bound the splash at `trigger + 1`: he is not hit, reads 400 (26214400), and this goes red.
    expect(r.sim.state.hp[r.bystander]).toBe(15892060);
  });

  it('a medic outside the radius walks in and tends every one of them', () => {
    const r = field({ medic: true });
    const det = untilDetonated(r, 0);
    step(r, 1200);
    const down = of(r.events, 'woundedDown').filter((e) => e.tick === det.tick).map((e) => e.entity);
    const tended = of(r.events, 'woundStabilised').filter((e) => e.medic === r.medic).map((e) => e.entity);
    // The squad is id 0 and the medic id 1: the bodies are ids 2 to 5.
    expect(down).toEqual([2, 3, 4, 5]);
    expect([...tended].sort((a, b) => a - b)).toEqual([2, 3, 4, 5]);
  });

  it('a second blast still kills them: a later device whose splash reaches where they lie', () => {
    const r = field({ second: true });
    const first = untilDetonated(r, 0);
    const down = of(r.events, 'woundedDown').filter((e) => e.tick === first.tick).map((e) => e.entity);
    // The squad is id 0 and the walker id 1: the bodies are ids 2 to 5.
    expect(down).toEqual([2, 3, 4, 5]);
    expect(down.map((e) => r.sim.state.alive[e])).toEqual([1, 1, 1, 1]);
    // A man of side 0 walks north up column 8 onto the second device. The wounded never set one off, so he is the trigger.
    const second = untilDetonated(r, 1, (t) => {
      if (t === first.tick + 1) r.sim.queueCommand({ kind: 'move', ids: [r.walker], x: at(8.5), y: at(3.5) });
    });
    expect(second.trigger).toBe(r.walker);
    // Mutation: spare a `wounded`-role body from every splash: none of these is destroyed, and this goes red.
    const killed = of(r.events, 'destroyed').filter((e) => e.tick === second.tick && down.includes(e.entity));
    expect(killed.map((e) => [e.entity, e.cause, e.by])).toEqual([
      [2, 'splash', -1],
      [3, 'splash', -1],
      [4, 'splash', -1],
      [5, 'splash', -1],
    ]);
  });
});

describe('a device\'s trigger reports contact to its formation (GH-2935, the read of PR 2832)', () => {
  it('a Column whose lead tank sets a device off gets the contact at the device, and halts', () => {
    const sim = new Sim({ seed: 0x2935, width: 24, height: 12, capacity: 16 });
    const tank = sim.addUnitType(DW_TANK);
    sim.addDeviceType(DW_DEVICE);
    sim.addDevice('dw_charge', 8, 6, 1);
    sim.addFormationType(JSON.parse(readFileSync(join(ROOT, 'data', 'formations', 'column.json'), 'utf8')) as FormationJson);
    const a = sim.spawn(tank, 0, at(3.5), at(6.5));
    const b = sim.spawn(tank, 0, at(1.5), at(6.5));
    const r: Run = { sim, events: [] };
    step(r, 1);
    sim.queueCommand({ kind: 'move', ids: [a, b], x: at(16.5), y: at(6.5), formation: 'column' });
    const det = untilDetonated(r, 0);
    // The tank is a hull: it rolls against its lowest arc and lives either way (1000 hp), so it is still in its group to report.
    expect(r.sim.state.alive[det.trigger]).toBe(1);
    const contact = of(r.events, 'formationContact');
    // Mutation: drop `fmPend(trigger, x, y)` from `detonateDevice`: no contact at all (nothing else in this world fires).
    // The lead tank (id 0, at 3.5) meets the ring's edge after 4.25 tiles at 1.5 tiles/s: tick 57. The point is the device's
    // centre, (8.5, 6.5) in raw Q16.16; drill 1 is `halt`, the Column's.
    expect(det.tick).toBe(57);
    expect(contact.map((e) => [e.tick, e.entity, e.x, e.y, e.drill])).toEqual([[57, 0, 557056, 425984, 1]]);
    step(r, 1);
    expect([r.sim.state.moving[a], r.sim.state.moving[b]]).toEqual([0, 0]);
  });

  it('a Column whose lead squad DIES on a device still gets the contact, and the squad behind it halts', () => {
    const sim = new Sim({ seed: 0x2935, width: 24, height: 12, capacity: 16 });
    const squad = sim.addUnitType(DW_SQUAD);
    sim.addDeviceType(DW_DEVICE);
    sim.addDevice('dw_charge', 8, 6, 1);
    sim.addFormationType(JSON.parse(readFileSync(join(ROOT, 'data', 'formations', 'column.json'), 'utf8')) as FormationJson);
    const lead = sim.spawn(squad, 0, at(3.5), at(6.5));
    const rear = sim.spawn(squad, 0, at(1.5), at(6.5));
    const r: Run = { sim, events: [] };
    step(r, 1);
    sim.queueCommand({ kind: 'move', ids: [lead, rear], x: at(16.5), y: at(6.5), formation: 'column' });
    const det = untilDetonated(r, 0);
    // 420 against 400 hp: the lead squad is destroyed by the blast that it set off. The usual case on a device.
    expect(det.trigger).toBe(lead);
    expect(r.sim.state.alive[lead]).toBe(0);
    // The lead (id 0, at 3.5) meets the ring's edge after 4.25 tiles at 1.2 tiles/s (70.8 ticks, as the tank's 56.7 reads 57): tick 71. The contact
    // is the device's centre (8.5, 6.5), raw Q16.16 557056 and 425984; drill 1 is the Column's `halt`.
    // Mutation: raise the contact AFTER the direct effect (where it was): the dead lead has left its group, no contact, red.
    expect(of(r.events, 'formationContact').map((e) => [e.tick, e.entity, e.x, e.y, e.drill])).toEqual([[71, 0, 557056, 425984, 1]]);
    // The drill runs the next tick: the squad behind stops instead of walking on onto the ground ahead.
    step(r, 1);
    expect([r.sim.state.alive[rear], r.sim.state.moving[rear]]).toEqual([1, 0]);
    step(r, 100);
    expect(r.sim.state.moving[rear]).toBe(0);
  });
});
