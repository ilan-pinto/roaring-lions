import { describe, it, expect } from 'vitest';
import type { Command } from '@lions/sim';
import { validateCommand, applyFrame, type SeatWorld } from './ownership';

const world: SeatWorld = {
  sideOfSeat: (seat) => seat,                          // seat 0 → side 0, seat 1 → side 1
  sideOfEntity: (id) => (id < 10 ? 0 : id < 20 ? 1 : undefined),
  width: 48,
  height: 48,
  structureExists: (id) => id === 3,
  tunnelExists: (id) => id === 0 || id === 1,
  deviceExists: (id) => id === 0 || id === 2,
  // Seat 1 plays Sarim; route 0 is side 1's, route 1 has no owner (a map-file route).
  factionOfSeat: (seat) => (seat === 1 ? 'sarim' : 'kdf'),
  tunnelOwner: (id) => (id === 0 ? 1 : -1),
  versus: false,
  economy: false,
  setupRoom: false,
  // Formations by literal: `column` for both seats, `sarim_only` for seat 1 alone.
  formationAllowed: (seat, id) => id === 'column' || (id === 'sarim_only' && seat === 1),
};
const F = 65536;

describe('validateCommand: the formation field (GH-859 P1a)', () => {
  const move = (formation?: string): Command => ({ kind: 'move', ids: [1, 2], x: 10 * F, y: 10 * F, ...(formation === undefined ? {} : { formation }) });
  it('a formation the seat may order passes, for move and attackMove', () => {
    expect(validateCommand(move('column'), 0, world)).toBe(true);
    expect(validateCommand({ kind: 'attackMove', ids: [1], x: F, y: F, formation: 'column' }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'move', ids: [11], x: F, y: F, formation: 'sarim_only' }, 1, world)).toBe(true);
  });
  it('an id nobody ships, or one the seat\'s faction does not field, drops the order', () => {
    expect(validateCommand(move('nosuch'), 0, world)).toBe(false);
    expect(validateCommand({ kind: 'attackMove', ids: [1], x: F, y: F, formation: 'nosuch' }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'move', ids: [1], x: F, y: F, formation: 'sarim_only' }, 0, world)).toBe(false);
  });
  it('without the field nothing is asked of the formation table', () => {
    expect(validateCommand(move(), 0, { ...world, formationAllowed: () => false })).toBe(true);
  });
  it('smoke is untouched: it has no such field and the table is never asked', () => {
    const asked: string[] = [];
    const spy = { ...world, formationAllowed: (_s: number, id: string) => (asked.push(id), false) };
    expect(validateCommand({ kind: 'smoke', ids: [1], x: F, y: F }, 0, spy)).toBe(true);
    expect(asked).toEqual([]);
  });
});

describe('validateCommand', () => {
  it('accepts an order naming only the seat\'s own units', () => {
    expect(validateCommand({ kind: 'halt', ids: [1, 2] }, 0, world)).toBe(true);
  });
  it('drops an order naming a foreign unit, or one that does not exist', () => {
    expect(validateCommand({ kind: 'halt', ids: [1, 12] }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'halt', ids: [999999] }, 0, world)).toBe(false);
  });
  it('GH-698: an unload-at-point is the seat\'s own carriers and a point on the map', () => {
    expect(validateCommand({ kind: 'unload', ids: [1], x: 5 * F, y: 5 * F }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'unload', ids: [12], x: 5 * F, y: 5 * F }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'unload', ids: [1], x: -1, y: 5 * F }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'unload', ids: [1], x: 5 * F, y: 100000 * F }, 0, world)).toBe(false);
  });
  it('checks the carrier, the caller and the reveal side too', () => {
    expect(validateCommand({ kind: 'load', ids: [1], carrier: 12 }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'callStrike', caller: 12, x: 0, y: 0 }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'reveal', side: 1, x: 0, y: 0 }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'reveal', side: 0, x: 0, y: 0 }, 0, world)).toBe(true);
  });
  it('GH-972: a group load names only the seat\'s own carriers, and a group garrison passes as a garrison', () => {
    expect(validateCommand({ kind: 'load', ids: [1], carrier: 2, carriers: [2, 3] }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'load', ids: [1], carrier: 2, carriers: [2, 12] }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'load', ids: [1], carrier: 2, carriers: [2, 999999] }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'garrison', ids: [1, 2], structure: 3, spread: true }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'garrison', ids: [1, 12], structure: 3, spread: true }, 0, world)).toBe(false);
  });
  it('GH-298 S5: a versus room drops every officer order; outside one, the officer and every squad are the seat\'s own', () => {
    const versus = { ...world, versus: true };
    const economy = { ...world, versus: true, economy: true };
    const orders: Command[] = [{ kind: 'rally', officer: 1 }, { kind: 'digIn', officer: 1 }, { kind: 'assaultOrder', officer: 1, squads: [2, 3] }];
    for (const o of orders) {
      expect(validateCommand(o, 0, world), o.kind).toBe(true);
      expect(validateCommand(o, 0, versus), o.kind).toBe(false);
      expect(validateCommand(o, 0, economy), o.kind).toBe(false);
    }
    expect(validateCommand({ kind: 'rally', officer: 12 }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'digIn', officer: 999999 }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'assaultOrder', officer: 12, squads: [2] }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'assaultOrder', officer: 1, squads: [2, 12] }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'assaultOrder', officer: 1, squads: [] }, 0, world)).toBe(false);
  });
  it('GH-298 S6: a priority call is the seat\'s own side, on the map, and in no versus room', () => {
    const versus = { ...world, versus: true };
    const economy = { ...world, versus: true, economy: true };
    expect(validateCommand({ kind: 'priorityCall', side: 0, x: 2 * F, y: 3 * F }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'priorityCall', side: 1, x: 2 * F, y: 3 * F }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'priorityCall', side: 0, x: 48 * F, y: 3 * F }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'priorityCall', side: 0, x: 2 * F, y: -1 }, 0, world)).toBe(false);
    for (const seat of [0, 1] as const) {
      expect(validateCommand({ kind: 'priorityCall', side: seat, x: 2 * F, y: 3 * F }, seat, versus)).toBe(false);
      expect(validateCommand({ kind: 'priorityCall', side: seat, x: 2 * F, y: 3 * F }, seat, economy)).toBe(false);
    }
  });
  it('#559 F1: drops every callStrike and reveal in versus, and only those kinds', () => {
    const versus = { ...world, versus: true };
    expect(validateCommand({ kind: 'callStrike', caller: 1, x: 0, y: 0 }, 0, versus)).toBe(false);
    expect(validateCommand({ kind: 'reveal', side: 0, x: 0, y: 0 }, 0, versus)).toBe(false);
    expect(validateCommand({ kind: 'callStrike', caller: 1, x: 0, y: 0 }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'halt', ids: [1] }, 0, versus)).toBe(true);
    expect(validateCommand({ kind: 'smoke', ids: [1], x: 0, y: 0 }, 0, versus)).toBe(true);
  });
});

describe('validateCommand: setStance', () => {
  it('passes for own units in single-player and versus; a foreign id or an empty ids drops it', () => {
    const versus = { ...world, versus: true };
    const own: Command = { kind: 'setStance', ids: [1, 2], stance: 'ambush' };
    expect(validateCommand(own, 0, world)).toBe(true);
    expect(validateCommand(own, 0, versus)).toBe(true);
    expect(validateCommand({ kind: 'setStance', ids: [1, 12], stance: 'hold' }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'setStance', ids: [1, 12], stance: 'hold' }, 0, versus)).toBe(false);
    expect(validateCommand({ kind: 'setStance', ids: [], stance: 'hold' }, 0, world)).toBe(false);
  });
  it('N3 Task 9: a patrol passes for own units with every waypoint on the map; one point off it, or a foreign id, drops it', () => {
    const versus = { ...world, versus: true };
    const patrol = (ids: number[], waypoints: [number, number][]): Command => ({ kind: 'setStance', ids, stance: 'patrol', waypoints });
    const on: [number, number][] = [[F, F], [47 * F, 47 * F + F - 1]];
    expect(validateCommand(patrol([1, 2], on), 0, world)).toBe(true);
    expect(validateCommand(patrol([1, 2], on), 0, versus)).toBe(true);
    expect(validateCommand(patrol([11], on), 1, versus)).toBe(true);
    expect(validateCommand(patrol([1, 12], on), 0, versus)).toBe(false);
    expect(validateCommand(patrol([11], on), 0, versus)).toBe(false);
    expect(validateCommand(patrol([], on), 0, world)).toBe(false);
    for (const off of [[-1, F], [F, -1], [48 * F, F], [F, 48 * F], [Number.NaN, F]] as [number, number][]) {
      expect(validateCommand(patrol([1], [on[0], off]), 0, world), JSON.stringify(off)).toBe(false);
      expect(validateCommand(patrol([1], [off, on[1]]), 0, versus), JSON.stringify(off)).toBe(false);
    }
  });
});

describe('validateCommand: the map and the target', () => {
  it('drops a point off the map', () => {
    expect(validateCommand({ kind: 'move', ids: [1], x: 10 * F, y: 10 * F }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'move', ids: [1], x: -1, y: 10 * F }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'move', ids: [1], x: 48 * F, y: 10 * F }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'smoke', ids: [1], x: 10 * F, y: 99 * F }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'callStrike', caller: 1, x: 10 * F, y: -F }, 0, world)).toBe(false);
  });
  it('accepts the map corners and refuses one fixed-point step past the far edge', () => {
    expect(validateCommand({ kind: 'attackMove', ids: [1], x: 0, y: 0 }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'attackMove', ids: [1], x: 48 * F - 1, y: 48 * F - 1 }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'attackMove', ids: [1], x: 10 * F, y: 48 * F }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'reveal', side: 0, x: 10 * F, y: -1 }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'reveal', side: 0, x: 48 * F, y: 0 }, 0, world)).toBe(false);
  });
  it('treats NaN and infinities as off the map', () => {
    expect(validateCommand({ kind: 'move', ids: [1], x: NaN, y: F }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'move', ids: [1], x: F, y: Infinity }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'smoke', ids: [1], x: -Infinity, y: F }, 0, world)).toBe(false);
  });
  it('drops a structure or tunnel id that does not exist', () => {
    expect(validateCommand({ kind: 'garrison', ids: [1], structure: 3 }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'garrison', ids: [1], structure: 4 }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'demolish', ids: [1], structure: 3 }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'demolish', ids: [1], structure: -1 }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'chargeTunnel', ids: [1], tunnel: 0 }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'chargeTunnel', ids: [1], tunnel: 7 }, 0, world)).toBe(false);
  });
  // GH-7 S3. Mutations: the deviceExists read dropped (device 1, never placed, passes); the versus drop dropped (it passes in a
  // room); the ownership read dropped (side 1's id passes for seat 0).
  it('GH-7 S3: a defuse names own units and a placed device, and drops in every versus room', () => {
    expect(validateCommand({ kind: 'defuse', ids: [1], device: 0 }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'defuse', ids: [1], device: 2 }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'defuse', ids: [1], device: 1 }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'defuse', ids: [1, 11], device: 0 }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'defuse', ids: [], device: 0 }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'defuse', ids: [1], device: 0 }, 0, { ...world, versus: true })).toBe(false);
    expect(validateCommand({ kind: 'defuse', ids: [1], device: 0 }, 0, { ...world, versus: true, economy: true })).toBe(false);
  });
});

describe('validateCommand: attack (GH-420)', () => {
  it('accepts own units firing on an existing enemy', () => {
    expect(validateCommand({ kind: 'attack', ids: [1, 2], target: 12 }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'attack', ids: [12], target: 1 }, 1, world)).toBe(true);
  });
  it('drops an attack naming a foreign shooter, no shooter, or a target that is not an enemy', () => {
    expect(validateCommand({ kind: 'attack', ids: [1, 12], target: 13 }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'attack', ids: [], target: 12 }, 0, world)).toBe(false);
    // The target is the seat's own side, or an id that does not exist.
    expect(validateCommand({ kind: 'attack', ids: [1], target: 2 }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'attack', ids: [1], target: 999999 }, 0, world)).toBe(false);
  });
});

describe('validateCommand: tend (GH-1946)', () => {
  it('own medics and an existing target of the SEAT\'s own side outside versus: a medic does not heal the enemy; a versus room refuses it whole (D11)', () => {
    const versus = { ...world, versus: true };
    for (const k of [[[1, 2], 3, 0], [[12], 15, 1]] as const) expect(validateCommand({ kind: 'tend', ids: [...k[0]], target: k[1] }, k[2], versus)).toBe(false);
    for (const w of [world]) {
      expect(validateCommand({ kind: 'tend', ids: [1, 2], target: 3 }, 0, w)).toBe(true);
      expect(validateCommand({ kind: 'tend', ids: [12], target: 15 }, 1, w)).toBe(true);
      expect(validateCommand({ kind: 'tend', ids: [1], target: 12 }, 0, w)).toBe(false); // an enemy's squad
      expect(validateCommand({ kind: 'tend', ids: [12], target: 1 }, 1, w)).toBe(false);
      expect(validateCommand({ kind: 'tend', ids: [1], target: 999999 }, 0, w)).toBe(false);
      expect(validateCommand({ kind: 'tend', ids: [1, 12], target: 3 }, 0, w)).toBe(false); // a foreign medic
      expect(validateCommand({ kind: 'tend', ids: [], target: 3 }, 0, w)).toBe(false);
    }
  });
});

describe('validateCommand: repair (GH-10 S3)', () => {
  it('own repairers and an existing hull of the SEAT\'s own side outside versus; a versus room refuses it whole (the repair design, D9)', () => {
    const versus = { ...world, versus: true };
    for (const k of [[[1, 2], 3, 0], [[12], 15, 1]] as const) expect(validateCommand({ kind: 'repair', ids: [...k[0]], target: k[1] }, k[2], versus)).toBe(false);
    expect(validateCommand({ kind: 'repair', ids: [1, 2], target: 3 }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'repair', ids: [12], target: 15 }, 1, world)).toBe(true);
    expect(validateCommand({ kind: 'repair', ids: [1], target: 12 }, 0, world)).toBe(false); // an enemy's hull
    expect(validateCommand({ kind: 'repair', ids: [12], target: 1 }, 1, world)).toBe(false);
    expect(validateCommand({ kind: 'repair', ids: [1], target: 999999 }, 0, world)).toBe(false); // a hull that is nothing
    expect(validateCommand({ kind: 'repair', ids: [1, 12], target: 3 }, 0, world)).toBe(false); // a foreign repairer
    expect(validateCommand({ kind: 'repair', ids: [], target: 3 }, 0, world)).toBe(false);
  });
});

describe('validateCommand: rescue (GH-707)', () => {
  it('accepts own medics on an existing target of either side', () => {
    expect(validateCommand({ kind: 'rescue', ids: [1, 2], target: 3 }, 0, world)).toBe(true); // own wounded
    expect(validateCommand({ kind: 'rescue', ids: [1], target: 12 }, 0, world)).toBe(true); // an enemy's
    expect(validateCommand({ kind: 'rescue', ids: [12], target: 1 }, 1, world)).toBe(true);
  });
  it('in a versus room only your OWN side\'s wounded are a target (the lead, 30 Oct 2026); outside it the rule above stands', () => {
    const versus = { ...world, versus: true };
    expect(validateCommand({ kind: 'rescue', ids: [1], target: 3 }, 0, versus)).toBe(true); // own wounded
    expect(validateCommand({ kind: 'rescue', ids: [12], target: 15 }, 1, versus)).toBe(true); // seat 1's own
    expect(validateCommand({ kind: 'rescue', ids: [1], target: 12 }, 0, versus)).toBe(false); // an enemy's
    expect(validateCommand({ kind: 'rescue', ids: [12], target: 1 }, 1, versus)).toBe(false);
    expect(validateCommand({ kind: 'rescue', ids: [1], target: 999999 }, 0, versus)).toBe(false);
  });
  it('drops a foreign medic, no medic, or a target that does not exist', () => {
    expect(validateCommand({ kind: 'rescue', ids: [1, 12], target: 3 }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'rescue', ids: [12], target: 3 }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'rescue', ids: [], target: 3 }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'rescue', ids: [1], target: 999999 }, 0, world)).toBe(false);
  });
});

describe('applyFrame', () => {
  it('queues in canonical order and counts what it dropped', () => {
    const queued: Command[] = [];
    const r = applyFrame(
      { tick: 3, cmds: [
        { seat: 1, seq: 0, cmd: { kind: 'halt', ids: [11] } },
        { seat: 0, seq: 1, cmd: { kind: 'halt', ids: [1] } },
        { seat: 0, seq: 0, cmd: { kind: 'halt', ids: [12] } },
      ] },
      { queueCommand: (c) => queued.push(c) },
      world
    );
    expect(r).toEqual({ queued: 2, dropped: 1 });
    expect(queued).toEqual([{ kind: 'halt', ids: [1] }, { kind: 'halt', ids: [11] }]);
  });
});

// GH-3031 slice 2. Mutations: the `mode` test dropped from the `demolish` case (a breach passes everywhere); an absent
// `breachAllowed` read as open (`!== false`); the seat not handed on.
describe('validateCommand: the breach mode of demolish (GH-3031)', () => {
  const breach = (ids: number[] = [1], structure = 3): Command => ({ kind: 'demolish', ids, structure, mode: 'breach' });
  it('a world that does not answer is CLOSED: a breach drops, a plain demolition of the same building passes', () => {
    expect(world.breachAllowed).toBeUndefined();
    expect(validateCommand(breach(), 0, world)).toBe(false);
    expect(validateCommand({ kind: 'demolish', ids: [1], structure: 3 }, 0, world)).toBe(true);
  });
  it('a closed room drops it and an open one takes it; the seat asked is the one that sent it', () => {
    expect(validateCommand(breach(), 0, { ...world, breachAllowed: () => false })).toBe(false);
    expect(validateCommand(breach(), 0, { ...world, breachAllowed: () => true })).toBe(true);
    const seatOne = { ...world, breachAllowed: (seat: number) => seat === 1 };
    expect(validateCommand(breach([1]), 0, seatOne)).toBe(false);
    expect(validateCommand(breach([11]), 1, seatOne)).toBe(true);
  });
  it('an open room still holds a breach to a demolition\'s rules: own units, at least one, a building that exists', () => {
    const open = { ...world, breachAllowed: () => true };
    expect(validateCommand(breach([1, 15]), 0, open)).toBe(false);
    expect(validateCommand(breach([]), 0, open)).toBe(false);
    expect(validateCommand(breach([1], 4), 0, open)).toBe(false);
  });
  it('a plain demolition never asks the gate', () => {
    let asked = 0;
    const spy = { ...world, breachAllowed: () => (asked++, false) };
    expect(validateCommand({ kind: 'demolish', ids: [1], structure: 3 }, 0, spy)).toBe(true);
    expect(validateCommand({ kind: 'garrison', ids: [1], structure: 3 }, 0, spy)).toBe(true);
    expect(asked).toBe(0);
  });
  // The design's gate (section 5): a breach sent into a closed room is dropped WHOLE. Mutation: strip `mode` and queue the rest.
  it('applyFrame in a closed room: a forged breach is dropped whole, never queued as a plain demolition', () => {
    const queued: Command[] = [];
    const frame = { tick: 3, cmds: [
      { seat: 0 as const, seq: 0, cmd: breach([1]) },
      { seat: 1 as const, seq: 0, cmd: breach([11]) },
      { seat: 0 as const, seq: 1, cmd: { kind: 'halt', ids: [2] } as Command },
    ] };
    const r = applyFrame(frame, { queueCommand: (c) => queued.push(c) }, { ...world, versus: true, breachAllowed: () => false });
    expect(r).toEqual({ queued: 1, dropped: 2 });
    expect(queued).toEqual([{ kind: 'halt', ids: [2] }]);
    expect(queued.some((c) => c.kind === 'demolish')).toBe(false);
    // The same frame where the room takes a breach: both arrive, each WITH its mode.
    const open: Command[] = [];
    expect(applyFrame(frame, { queueCommand: (c) => open.push(c) }, { ...world, breachAllowed: () => true })).toEqual({ queued: 3, dropped: 0 });
    expect(open.filter((c) => c.kind === 'demolish')).toEqual([breach([1]), breach([11])]);
  });
});

describe('validateCommand: build and support (N2)', () => {
  it('single-player: seat 0 may buy for side 0 only, and a support off the map drops', () => {
    expect(validateCommand({ kind: 'build', side: 0, unit: 'inf_squad' }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'build', side: 1, unit: 'inf_squad' }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'support', side: 0, support: 'drone_sweep', x: 2 * F, y: 3 * F }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'support', side: 1, support: 'drone_sweep', x: 2 * F, y: 3 * F }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'support', side: 0, support: 'air_strike', x: 48 * F, y: 3 * F }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'support', side: 0, support: 'air_strike', x: 2 * F, y: -1 }, 0, world)).toBe(false);
  });
  it('a mirror versus room: both drop for every side (no runtime prices them; the #559 rule)', () => {
    const versus = { ...world, versus: true };
    for (const seat of [0, 1] as const) {
      for (const side of [0, 1]) {
        expect(validateCommand({ kind: 'build', side, unit: 'inf_squad' }, seat, versus)).toBe(false);
        expect(validateCommand({ kind: 'support', side, support: 'drone_sweep', x: 2 * F, y: 3 * F }, seat, versus)).toBe(false);
      }
    }
  });
});

describe('validateCommand: the line verbs (F4 Task 5b)', () => {
  const mk = (side: number): Command[] => [
    { kind: 'cancelBuild', side, line: 0, index: -1 },
    { kind: 'setRally', side, line: 0, x: 2 * F, y: 3 * F },
    { kind: 'clearRally', side, line: 0 },
  ];
  it('single-player: side 0 passes, side 1 drops; a rally off the map drops', () => {
    for (const c of mk(0)) expect(validateCommand(c, 0, world), c.kind).toBe(true);
    for (const c of mk(1)) expect(validateCommand(c, 0, world), c.kind).toBe(false);
    expect(validateCommand({ kind: 'setRally', side: 0, line: 0, x: 48 * F, y: 3 * F }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'setRally', side: 0, line: 0, x: 2 * F, y: -1 }, 0, world)).toBe(false);
  });
  it('a mirror versus room: all three drop for every side', () => {
    const versus = { ...world, versus: true };
    for (const seat of [0, 1] as const) {
      for (const side of [0, 1]) {
        for (const c of mk(side)) expect(validateCommand(c, seat, versus), c.kind).toBe(false);
      }
    }
  });
});

describe('validateCommand: an economy room (N3 Task 4)', () => {
  const economy: SeatWorld = { ...world, versus: true, economy: true };
  const production = (side: number): Command[] => [
    { kind: 'build', side, unit: 'sarim_rifles' },
    { kind: 'build', side, unit: 'sarim_rifles', line: 1 },
    { kind: 'cancelBuild', side, line: 0, index: -1 },
    { kind: 'setRally', side, line: 0, x: 2 * F, y: 3 * F },
    { kind: 'clearRally', side, line: 0 },
  ];
  it('each seat passes every production kind for its OWN side', () => {
    for (const seat of [0, 1] as const) {
      for (const c of production(seat)) expect(validateCommand(c, seat, economy), `${seat} ${c.kind}`).toBe(true);
    }
  });
  it('a forged side drops: seat 0 sending build{side:1} (and every other kind), and seat 1 sending side 0', () => {
    for (const c of production(1)) expect(validateCommand(c, 0, economy), c.kind).toBe(false);
    for (const c of production(0)) expect(validateCommand(c, 1, economy), c.kind).toBe(false);
  });
  it('LD1: a Sarim host is seat 0 on side 1, and builds for side 1 -- not for side 0', () => {
    const sarimHost: SeatWorld = { ...economy, sideOfSeat: (seat) => (seat === 0 ? 1 : 0) };
    for (const c of production(1)) expect(validateCommand(c, 0, sarimHost), c.kind).toBe(true);
    for (const c of production(0)) expect(validateCommand(c, 0, sarimHost), c.kind).toBe(false);
  });
  it('a rally off the map still drops', () => {
    expect(validateCommand({ kind: 'setRally', side: 1, line: 0, x: 48 * F, y: 3 * F }, 1, economy)).toBe(false);
    expect(validateCommand({ kind: 'setRally', side: 1, line: 0, x: 2 * F, y: -1 }, 1, economy)).toBe(false);
  });
  it('a mirror room still drops every production kind, from both seats, for every side', () => {
    const mirror: SeatWorld = { ...economy, economy: false };
    for (const seat of [0, 1] as const) {
      for (const side of [0, 1]) for (const c of production(side)) expect(validateCommand(c, seat, mirror), c.kind).toBe(false);
    }
  });
  it('LD5: support, callStrike and reveal drop in an economy room as in a mirror one', () => {
    for (const seat of [0, 1] as const) {
      expect(validateCommand({ kind: 'support', side: seat, support: 'drone_sweep', x: 2 * F, y: 3 * F }, seat, economy)).toBe(false);
      expect(validateCommand({ kind: 'reveal', side: seat, x: 2 * F, y: 3 * F }, seat, economy)).toBe(false);
    }
    expect(validateCommand({ kind: 'callStrike', caller: 1, x: 2 * F, y: 3 * F }, 0, economy)).toBe(false);
  });
});

describe('validateCommand: field works requests (GH-277)', () => {
  it('single-player: side 0 with its own builders (or none) passes; a foreign side or builder drops', () => {
    expect(validateCommand({ kind: 'raiseWorks', side: 0, works: 'kdf_outpost', x: 4, y: 4, ids: [1, 2] }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'raiseWorks', side: 0, works: 'kdf_outpost', x: 4, y: 4, ids: [] }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'raiseWorks', side: 0, works: 'kdf_outpost', x: 4, y: 4, ids: [1, 12] }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'raiseWorks', side: 1, works: 'kdf_outpost', x: 4, y: 4, ids: [] }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'cancelWorks', side: 0, site: 0 }, 0, world)).toBe(true);
    expect(validateCommand({ kind: 'cancelWorks', side: 1, site: 0 }, 0, world)).toBe(false);
  });
  it('versus (mirror or economy): both drop for every side (field works are not in a versus room)', () => {
    const versus = { ...world, versus: true };
    for (const seat of [0, 1] as const) {
      for (const side of [0, 1]) {
        const own = seat === 0 ? [1] : [11];
        for (const room of [versus, { ...versus, economy: true }]) {
          expect(validateCommand({ kind: 'raiseWorks', side, works: 'kdf_outpost', x: 4, y: 4, ids: own }, seat, room)).toBe(false);
          expect(validateCommand({ kind: 'cancelWorks', side, site: 0 }, seat, room)).toBe(false);
        }
      }
    }
  });
  it('a field-works room (the lead, 18 Nov 2026): each seat raises and cancels for its OWN side, never the other\'s', () => {
    const room = { ...world, versus: true, fieldWorks: true };
    for (const seat of [0, 1] as const) {
      const own = seat === 0 ? [1] : [11];
      const theirs = seat === 0 ? [11] : [1];
      expect(validateCommand({ kind: 'raiseWorks', side: seat, works: 'kdf_outpost', x: 4, y: 4, ids: own }, seat, room)).toBe(true);
      expect(validateCommand({ kind: 'raiseWorks', side: seat, works: 'kdf_outpost', x: 4, y: 4, ids: [] }, seat, room)).toBe(true);
      expect(validateCommand({ kind: 'raiseWorks', side: seat, works: 'kdf_outpost', x: 4, y: 4, ids: theirs }, seat, room)).toBe(false);
      expect(validateCommand({ kind: 'raiseWorks', side: 1 - seat, works: 'kdf_outpost', x: 4, y: 4, ids: [] }, seat, room)).toBe(false);
      expect(validateCommand({ kind: 'cancelWorks', side: seat, site: 0 }, seat, room)).toBe(true);
      expect(validateCommand({ kind: 'cancelWorks', side: 1 - seat, site: 0 }, seat, room)).toBe(false);
    }
  });
  it('the sim-level construct and cancelConstruct never validate, from any seat', () => {
    expect(validateCommand({ kind: 'construct', ids: [1], structType: 0, x: 4, y: 4 }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'cancelConstruct', site: 0 }, 0, world)).toBe(false);
  });
});

describe('versus tunnels (GH-681)', () => {
  it('enterTunnel: the Sarim seat, its own units, a route its side owns -- and nothing else', () => {
    expect(validateCommand({ kind: 'enterTunnel', ids: [11], tunnel: 0 }, 1, world)).toBe(true);
    // The KDF seat may not (T-R4), even naming a route it would own.
    expect(validateCommand({ kind: 'enterTunnel', ids: [1], tunnel: 0 }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'enterTunnel', ids: [1], tunnel: 0 }, 0, { ...world, tunnelOwner: () => 0 })).toBe(false);
    // Another side's unit, a route nobody owns, a route that does not exist, no units.
    expect(validateCommand({ kind: 'enterTunnel', ids: [11, 1], tunnel: 0 }, 1, world)).toBe(false);
    expect(validateCommand({ kind: 'enterTunnel', ids: [11], tunnel: 1 }, 1, world)).toBe(false);
    expect(validateCommand({ kind: 'enterTunnel', ids: [11], tunnel: 2 }, 1, { ...world, tunnelOwner: () => 1 })).toBe(false);
    expect(validateCommand({ kind: 'enterTunnel', ids: [], tunnel: 0 }, 1, world)).toBe(false);
  });
  it('enterTunnel is a route its OWN side owns: a Sarim seat on side 0 cannot take side 1\'s', () => {
    const sarimOnZero: SeatWorld = { ...world, factionOfSeat: () => 'sarim' };
    expect(validateCommand({ kind: 'enterTunnel', ids: [1], tunnel: 0 }, 0, sarimOnZero)).toBe(false);
    expect(validateCommand({ kind: 'enterTunnel', ids: [1], tunnel: 0 }, 0, { ...sarimOnZero, tunnelOwner: () => 0 })).toBe(true);
  });
  it('vent: the Sarim seat and its own units only', () => {
    expect(validateCommand({ kind: 'vent', ids: [11], mode: 'raid' }, 1, world)).toBe(true);
    expect(validateCommand({ kind: 'vent', ids: [11], mode: 'exit' }, 1, world)).toBe(true);
    expect(validateCommand({ kind: 'vent', ids: [1], mode: 'raid' }, 0, world)).toBe(false);
    expect(validateCommand({ kind: 'vent', ids: [1], mode: 'raid' }, 1, world)).toBe(false);
    expect(validateCommand({ kind: 'vent', ids: [], mode: 'raid' }, 1, world)).toBe(false);
  });
  it('neither is a runtime-priced kind: both pass in versus as out of it', () => {
    const vs: SeatWorld = { ...world, versus: true };
    expect(validateCommand({ kind: 'enterTunnel', ids: [11], tunnel: 0 }, 1, vs)).toBe(true);
    expect(validateCommand({ kind: 'vent', ids: [11], mode: 'exit' }, 1, vs)).toBe(true);
  });
});

describe('validateCommand: the set-up commands (GH-976 v2, R0.9)', () => {
  const setup: SeatWorld = { ...world, versus: true, setupRoom: true };
  const ready0: Command = { kind: 'setupReady', side: 0 };
  const fort = (side: number, kit = 0, x = 5, y = 6): Command => ({ kind: 'fortify', side, kit, x, y });
  const unfort = (side: number, x = 5, y = 6): Command => ({ kind: 'unfortify', side, x, y });
  it('pass in a set-up room for the seat\'s own side', () => {
    expect(validateCommand(ready0, 0, setup)).toBe(true);
    expect(validateCommand({ kind: 'setupReady', side: 1 }, 1, setup)).toBe(true);
    expect(validateCommand(fort(0), 0, setup)).toBe(true);
    expect(validateCommand(fort(1, 2, 47, 47), 1, setup)).toBe(true);
    expect(validateCommand(unfort(0), 0, setup)).toBe(true);
    expect(validateCommand(unfort(1, 0, 0), 1, setup)).toBe(true);
  });
  it('drop with the other side\'s name on them', () => {
    expect(validateCommand({ kind: 'setupReady', side: 1 }, 0, setup)).toBe(false);
    expect(validateCommand(fort(1), 0, setup)).toBe(false);
    expect(validateCommand(unfort(0), 1, setup)).toBe(false);
  });
  it('drop in a non-set-up flag room, in an economy room and in single-player', () => {
    const plainFlag: SeatWorld = { ...world, versus: true, setupRoom: false };
    const economy: SeatWorld = { ...world, versus: true, economy: true, setupRoom: false };
    for (const w of [plainFlag, economy, world]) {
      for (const c of [ready0, fort(0), unfort(0)]) expect(validateCommand(c, 0, w), `${c.kind}`).toBe(false);
    }
  });
  it('fortify: the kit slot is 0..2 and the tile is an integer on the map', () => {
    for (const kit of [-1, 3, 1.5, NaN]) expect(validateCommand(fort(0, kit), 0, setup), `kit ${kit}`).toBe(false);
    for (const [x, y] of [[-1, 0], [0, -1], [48, 0], [0, 48], [1.5, 2], [2, 1.5], [NaN, 0]]) {
      expect(validateCommand(fort(0, 0, x, y), 0, setup), `${x},${y}`).toBe(false);
      expect(validateCommand(unfort(0, x, y), 0, setup), `unfortify ${x},${y}`).toBe(false);
    }
  });
});

// GH-1385. The audit's ownership mutation: `cmd.ids.every(own)` turned into `.some(own)` (or the `ids.length > 0` guard
// dropped) on a move, a smoke, an unload, a tunnel order, a load or a vent left every test in this package green, because
// the mixed-ownership order was only ever tried on `halt`, `setStance` and `garrison`. Only `tools/src/net` caught it.
// This table gives EVERY command kind that names a group of units the same four inputs, as literals: the seat's own ids
// (passes), one foreign id last, one foreign id first, and an empty group (each dropped). Ids 0..9 are side 0, 10..19 side 1.
describe('validateCommand: every group order names only the seat\'s own units, and at least one (GH-1385)', () => {
  type Case = readonly [kind: string, build: (ids: number[]) => Command, seat: 0 | 1];
  const CASES: readonly Case[] = [
    ['move', (ids) => ({ kind: 'move', ids, x: 5 * F, y: 5 * F }), 0],
    ['attackMove', (ids) => ({ kind: 'attackMove', ids, x: 5 * F, y: 5 * F }), 0],
    ['smoke', (ids) => ({ kind: 'smoke', ids, x: 5 * F, y: 5 * F }), 0],
    ['halt', (ids) => ({ kind: 'halt', ids }), 0],
    ['unload', (ids) => ({ kind: 'unload', ids }), 0],
    ['setStance', (ids) => ({ kind: 'setStance', ids, stance: 'hold' }), 0],
    ['garrison', (ids) => ({ kind: 'garrison', ids, structure: 3 }), 0],
    ['demolish', (ids) => ({ kind: 'demolish', ids, structure: 3 }), 0],
    ['chargeTunnel', (ids) => ({ kind: 'chargeTunnel', ids, tunnel: 0 }), 0],
    ['load', (ids) => ({ kind: 'load', ids, carrier: 2 }), 0],
    ['attack', (ids) => ({ kind: 'attack', ids, target: 15 }), 0],
    ['rescue', (ids) => ({ kind: 'rescue', ids, target: 3 }), 0],
    ['tend', (ids) => ({ kind: 'tend', ids, target: 3 }), 0],
    ['repair', (ids) => ({ kind: 'repair', ids, target: 3 }), 0],
    ['enterTunnel', (ids) => ({ kind: 'enterTunnel', ids, tunnel: 0 }), 1],
    ['vent', (ids) => ({ kind: 'vent', ids, mode: 'exit' }), 1],
  ];
  it('the table is not empty and names each kind once', () => {
    expect(CASES.length).toBe(16);
    expect(new Set(CASES.map((c) => c[0])).size).toBe(16);
  });
  for (const [kind, build, seat] of CASES) {
    const mine = seat === 0 ? [1, 2] : [11, 12];
    const foreign = seat === 0 ? 15 : 5;
    it(`${kind}: own ids pass; a foreign id in either place, or no ids at all, drops it`, () => {
      expect(validateCommand(build(mine), seat, world)).toBe(true);
      expect(validateCommand(build([mine[0], foreign]), seat, world)).toBe(false);
      expect(validateCommand(build([foreign, mine[0]]), seat, world)).toBe(false);
      expect(validateCommand(build([]), seat, world)).toBe(false);
    });
  }
  it('a group load\'s carriers are held to the same rule (one foreign carrier in either place drops it)', () => {
    const load = (carriers: number[]): Command => ({ kind: 'load', ids: [1], carrier: 2, carriers });
    expect(validateCommand(load([2, 3]), 0, world)).toBe(true);
    expect(validateCommand(load([2, 15]), 0, world)).toBe(false);
    expect(validateCommand(load([15, 2]), 0, world)).toBe(false);
  });
});
