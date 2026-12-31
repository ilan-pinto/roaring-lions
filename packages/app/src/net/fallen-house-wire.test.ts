// GH-3405, the room's way in: a `garrison` order that arrives after its house has fallen passes the wire's checks (the
// building's number is still a number), and the sim refuses it with a reason. It never throws.
import { describe, expect, it } from 'vitest';
import { Sim, fx, type SimEvent, type UnitTypeJson } from '@lions/sim';
import { cleanCommand, validateCommand } from '@lions/net';
import { seatWorldFor } from './frame-run';

const SQUAD: UnitTypeJson = {
  id: 'wire_squad', role: 'infantry',
  hull: { hp: 400, armor: { front: 10, side: 10, rear: 10 } },
  mobility: { speed_tiles_s: 1 }, sensors: { optics: 1, sight_tiles: 8, signature: 0.6 },
  weapons: [], abilities: ['garrison'],
};

describe('a garrison order off the wire, one tick after the fall (GH-3405)', () => {
  it('passes the room checks and is refused by the sim', () => {
    const sim = new Sim({ seed: 9, width: 40, height: 12, capacity: 8 });
    const squad = sim.addUnitType(SQUAD);
    const house = sim.addStructure(sim.addStructureType({ id: 'house', name: 'House', hp_per_tile: 300, garrison_slots: 3, rubble_cover: 2 }), [140]);
    const id = sim.spawn(squad, 0, fx.from(5.5), fx.from(8.5));
    const sent: unknown = JSON.parse(JSON.stringify({ kind: 'garrison', ids: [id], structure: house }));
    sim.debugDestroyStructure(house);
    sim.tick();
    const cmd = cleanCommand(sent);
    if (cmd === null) throw new Error('the wire dropped the order');
    expect(validateCommand(cmd, 0, seatWorldFor(null, sim))).toBe(true);
    sim.queueCommand(cmd);
    const events: SimEvent[] = sim.tick();
    expect(events.filter((e) => e.kind === 'garrisonRefused')).toEqual([
      { kind: 'garrisonRefused', tick: expect.any(Number), side: 0, structure: house, reason: 'gone' },
    ]);
  });
});
