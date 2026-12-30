// GH-3031 slice 4: what a building is to the armed Breach button, read off a REAL sim (`breachTargetOf`).
//
// The adapter words the click; the sim decides the breach. The last describe holds the two together: wherever the
// adapter says `enemy` (the only answer that sends an order and prints "team moving to the wall"), a real `Sim` must
// take that order, throw the cell out and leave the building standing, for every shipped structure type.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { structures, units } from '@lions/data';
import { Sim, fx } from '@lions/sim';
import { resolveBreachOrder } from './breach';
import { resolvePointer } from './intents';
import { breachTargetOf, cursorAt, simBreachWorld, simIntentWorld, type PointerPoint } from './pointer';

const W = 32;
const seen = (): boolean => true;
const dark = (): boolean => false;
type StructureJson = Parameters<Sim['addStructureType']>[0];

function world() {
  const sim = new Sim({ seed: 7, width: W, height: W, capacity: 32, breach: true });
  const rifles = sim.addUnitType(units.sarim_rifles);
  const squad = sim.addUnitType(units.inf_squad);
  const team = sim.addUnitType(units.demo_squad);
  const block = (id: keyof typeof structures, x: number, y: number, opts?: { owner?: number; progress?: number }): number => {
    const json = structures[id] as StructureJson;
    const type = sim.addStructureType(json);
    const perTile = (json as { per_tile?: boolean }).per_tile === true;
    return sim.addStructure(type, perTile ? [y * W + x] : [y * W + x, y * W + x + 1, (y + 1) * W + x, (y + 1) * W + x + 1], opts);
  };
  /** Send a unit of `side` into structure `s`; true once it is inside. */
  const man = (s: number, side: number, x: number, y: number, type = side === 0 ? squad : rifles): boolean => {
    const id = sim.spawn(type, side, fx.from(x), fx.from(y));
    sim.queueCommand({ kind: 'garrison', ids: [id], structure: s });
    for (let k = 0; k < 400 && sim.state.garrisonedIn[id] !== s; k++) sim.tick();
    return sim.state.garrisonedIn[id] === s;
  };
  return { sim, team, block, man };
}

describe('what a building is to the armed Breach button', () => {
  // Mutations: the fog gate dropped (a garrison read off the dark); `isHostileSide` and `isOwnSide` swapped.
  it('a house with a cell inside is the enemy\'s only while it is in sight, and is its holder\'s own from either seat', () => {
    const { sim, block, man } = world();
    const house = block('house', 10, 10);
    expect(man(house, 1, 12.5, 10.5)).toBe(true);
    expect(breachTargetOf(sim, house, 0, seen)).toBe('enemy');
    expect(breachTargetOf(sim, house, 0, dark)).toBe('empty');
    expect(breachTargetOf(sim, house, 1, seen)).toBe('yours');
    expect(breachTargetOf(sim, house, 1, dark)).toBe('yours');
  });

  // Mutations: an empty house read as held; the player's own garrison read as a target.
  it('an empty house is empty, and one the player holds is the player\'s', () => {
    const { sim, block, man } = world();
    const empty = block('house', 10, 10);
    const mine = block('house', 16, 10);
    expect(man(mine, 0, 18.5, 10.5)).toBe(true);
    expect(breachTargetOf(sim, empty, 0, seen)).toBe('empty');
    expect(breachTargetOf(sim, mine, 0, seen)).toBe('yours');
  });

  // Mutations: each of the three `unfit` clauses dropped in turn; the owner clause dropped.
  it('a wall, a gate, a building with no room inside and a work still going up are unfit; a work of the player\'s own is the player\'s', () => {
    const { sim, block } = world();
    expect(breachTargetOf(sim, block('wall', 4, 4), 0, seen)).toBe('unfit');
    expect(breachTargetOf(sim, block('compound_gate', 8, 4), 0, seen)).toBe('unfit');
    expect(breachTargetOf(sim, block('militia_field_clinic', 12, 4), 0, seen)).toBe('unfit');
    // A neutral house still going up (the sim's own refusal names an unfinished work; `progress` is what it reads).
    expect(breachTargetOf(sim, block('house', 16, 4, { progress: 0 }), 0, seen)).toBe('unfit');
    expect(breachTargetOf(sim, block('kdf_outpost', 20, 4), 0, seen)).toBe('yours');
    expect(breachTargetOf(sim, block('kdf_outpost', 24, 4), 1, seen)).not.toBe('yours');
  });

  // Mutation: `unfit` asked after `enemy`: a breach there levels the post, and the button promises the building stands.
  it('a sandbag post with a man in it is unfit, not a target', () => {
    const { sim, block, man } = world();
    const post = block('sandbag_post', 10, 10, { owner: -1 });
    expect(man(post, 1, 11.5, 10.5)).toBe(true);
    expect(breachTargetOf(sim, post, 0, seen)).toBe('unfit');
  });

  it('the adapter is the one the click and the hover share: tiles to structures, the breach ability off the unit type', () => {
    const { sim, team, block } = world();
    const house = block('house', 10, 10);
    const w = simBreachWorld(sim, 0, seen);
    expect(w.structureAt(10.9, 11.2)).toBe(house);
    expect(w.structureAt(3.5, 3.5)).toBe(-1);
    const t = sim.spawn(team, 0, fx.from(5.5), fx.from(5.5));
    const r = sim.spawn(sim.addUnitType(units.inf_squad), 0, fx.from(6.5), fx.from(5.5));
    expect(w.canBreach(t)).toBe(true);
    expect(w.canBreach(r)).toBe(false);
    expect(w.targetOf(house)).toBe('empty');
  });
});

describe('the cursor while the Breach button is armed', () => {
  const at = (x: number, y: number): PointerPoint => ({ ground: { x, y }, x, y, hostile: -1, hostileAt: null, damaged: -1, damagedAt: null, wounded: -1, woundedAt: null, facade: -1 });

  // Mutations: the armed breach not asked (the house reads `garrison`, the right-click's order); `ok` and `refused` swapped.
  it('is the charge at a wall over a building the click would breach, and blocked anywhere else, whatever a right-click would mean there', () => {
    const { sim, team, block, man } = world();
    const held = block('house', 10, 10);
    block('house', 16, 10); // an empty one
    expect(man(held, 1, 12.5, 10.5)).toBe(true);
    const t = sim.spawn(team, 0, fx.from(12.5), fx.from(13.5));
    const intents = simIntentWorld(sim, () => false, 0);
    const breach = simBreachWorld(sim, 0, seen);
    const breachAt = (x: number, y: number): boolean => !resolveBreachOrder(breach, { ids: [t], x, y, open: true }).refused;
    const read = (x: number, y: number, armed: boolean): string =>
      cursorAt(sim, intents, at(x, y), { ids: [t], armed: null, confirm: false, armedSmoke: false, breachAt: armed ? breachAt : null }).key;
    expect(read(10.5, 10.5, true)).toBe('demolish');
    expect(read(16.5, 10.5, true)).toBe('blocked');
    expect(read(5.5, 20.5, true)).toBe('blocked');
    // Not armed: the same pointer reads as it always did, and never as a breach.
    expect(read(10.5, 10.5, false)).not.toBe('blocked');
    expect(read(16.5, 10.5, false)).not.toBe('blocked');
    expect(read(5.5, 20.5, false)).not.toBe('blocked');
  });
});

describe('a right-click never orders a breach (the lead, 23 Dec 2026: the Breach button only)', () => {
  // Mutation: a breach rung added to `resolvePointer` for a team that can breach.
  it('a demolition squad right-clicking a house the enemy holds gets what it always got, and no intent carries the mode', () => {
    const { sim, team, block, man } = world();
    const held = block('house', 10, 10);
    expect(man(held, 1, 12.5, 10.5)).toBe(true);
    const t = sim.spawn(team, 0, fx.from(12.5), fx.from(13.5));
    for (const confirm of [false, true]) {
      const res = resolvePointer(simIntentWorld(sim, () => false, 0), { ids: [t], x: 10.5, y: 10.5, append: false, armed: null, confirm });
      expect(res.intents.length).toBeGreaterThan(0);
      expect(res.intents.some((i) => 'mode' in i)).toBe(false);
    }
  });

  // The structural half: ONE module in the app writes the mode onto an intent. Mutation: a second writer anywhere in
  // `packages/app/src` (`resolvePointer`, or main.ts's right-click handler).
  it('only input/breach.ts builds a demolish in its breach mode', () => {
    const SRC = join(__dirname, '..');
    const walk = (dir: string): string[] =>
      readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [join(dir, e.name)] : []
      );
    const code = (f: string): string => readFileSync(f, 'utf8').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '');
    const writers = walk(SRC).filter((f) => /mode: 'breach'/.test(code(f))).map((f) => f.slice(SRC.length + 1));
    expect(writers).toEqual(['input/breach.ts']);
  });
});

describe('where the button says "team moving to the wall", the sim breaches and the building stands', () => {
  const reached: string[] = [];
  for (const id of Object.keys(structures) as (keyof typeof structures)[]) {
    it(`${id}`, () => {
      const { sim, team, block, man } = world();
      const s = block(id, 10, 10);
      // A type nobody can be sent into (no seats, a gate, a side's own work) can never read `enemy`.
      const held = man(s, 1, 12.5, 10.5);
      const target = breachTargetOf(sim, s, 0, seen);
      if (!held) {
        expect(target).not.toBe('enemy');
        return;
      }
      if (target !== 'enemy') return;
      reached.push(id);
      const t = sim.spawn(team, 0, fx.from(12.5), fx.from(12.5));
      sim.queueCommand({ kind: 'demolish', ids: [t], structure: s, mode: 'breach' });
      let breached = false;
      for (let k = 0; k < 900 && !breached; k++) breached = sim.tick().some((e) => e.kind === 'structureBreached' && e.structure === s);
      expect(breached).toBe(true);
      expect(sim.structures.alive[s]).toBe(1);
      expect(sim.structures.occupants[s]).toBe(0);
    });
  }

  // Not vacuous: the loop above must have breached the buildings a player meets. A literal list, not a count. The camp
  // and the KDF outpost are not on it though a cell can get inside: they are side 0's own (the camp produces for it,
  // the outpost is its work), the sim refuses a side its own structure, and the button says "that one is yours".
  it('covers every shipped building a cell can hold and the player does not own', () => {
    expect(reached.sort()).toEqual(['apartment', 'clinic', 'concrete', 'hall', 'house', 'militia_firing_position', 'pump_house', 'relay', 'shanty', 'warehouse']);
  });
});
