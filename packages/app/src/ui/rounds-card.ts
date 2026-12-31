// GH-3264: the rounds left in a weapon that can run out, as the unit card and the group's chip read them.
//
// A weapon may carry a `magazine` since GH-3016: each round fired costs one and at zero the weapon is silent. The count is the sim's
// (`state.storesLeft[id * 2 + slot]`, beside the type's `weapons[slot].magazine`); this file keeps none of its own. It turns those two
// arrays into facts and the facts into catalogue keys, with no DOM and no `Sim` in it, so a test describes a unit instead of building a
// world. Like every unit status it is card and chip text and never a mark in the world.
//
// A unit whose weapons have no magazine has no fact, so it gets no line and its card is the card it had: that is every shipped unit but
// the three missile teams of GH-3285 (`rounds-hud.test.ts` reads the whole roster).
//
// GH-3284 (missile resupply S4) adds what a team that is running out or refilling says. The count lines above are the lead's approved
// words, so neither addition touches them: a low stock (at or under the rounds the weapon keeps, `holdLast`) is the same line in amber
// with a note after it, and the restock clock is a line of its own (`restockCardLine`), read from the sim's `restockState` and
// `restockTicksLeft` and never worked out here.
import type { Params } from '../i18n/t';
import { TICKS_PER_SECOND } from './combat-state';

/** The sim's `RESTOCK_*` codes (`Sim.restockState`). COPIED, as `repair-card.ts` copies `REPAIR_STEP_*`: `@lions/sim` does not export
 *  them. `rounds-card.test.ts` reads every one against `packages/sim/src/sim.ts`. */
export const RESTOCK_NONE = 0;
export const RESTOCK_NO_SUPPLY = 1;
export const RESTOCK_MOVING = 2;
export const RESTOCK_FIRED = 3;
export const RESTOCK_HIT = 4;
export const RESTOCK_COUNTING = 5;

/** How many weapon slots the sim keeps stores for (`storesLeft` is two entries a unit; a third weapon never fires alone). */
export const STORES_SLOTS = 2;

/** A weapon as this file reads it. Structural: the sim's `WeaponStats` satisfies it. `magazine` is -1 for the unlimited stock. */
export interface RoundsWeapon {
  readonly id: string;
  readonly magazine: number;
  /** The rounds the weapon keeps for vehicles and aircraft (`WeaponStats.holdLast`); 0 or absent keeps none. */
  readonly holdLast?: number;
}

/** One weapon that can run out, on one unit. */
export interface RoundsFact {
  /** The weapon's slot on the unit, 0 or 1. */
  slot: number;
  weaponId: string;
  /** Rounds left, never below zero. */
  left: number;
  /** The rounds the unit spawned with. */
  full: number;
  /** The rounds the weapon keeps for vehicles and aircraft. Absent when it keeps none. */
  keep?: number;
}

/** The facts for unit `id`: one for each of its first two weapons that has a magazine, in the weapons' order. Empty for a unit that
 *  cannot run out. */
export function roundsFacts(weapons: readonly RoundsWeapon[], storesLeft: ArrayLike<number>, id: number): RoundsFact[] {
  const facts: RoundsFact[] = [];
  for (let slot = 0; slot < weapons.length && slot < STORES_SLOTS; slot++) {
    const weapon = weapons[slot];
    if (weapon.magazine < 0) continue;
    const keep = weapon.holdLast ?? 0;
    facts.push({ slot, weaponId: weapon.id, left: Math.max(0, storesLeft[id * STORES_SLOTS + slot]), full: weapon.magazine, ...(keep > 0 ? { keep } : {}) });
  }
  return facts;
}

/** What a rounds line is saying. `empty` and `low` are said in words as well as in ink (another key; a note), so neither rests on
 *  colour alone. `low`: down to the rounds the weapon keeps, so the unit no longer spends them on men on foot. */
export type RoundsState = 'stocked' | 'low' | 'empty';

export interface RoundsLine {
  slot: number;
  /** A catalogue key; the caller runs it through `t()` with `params` at render time. */
  key: string;
  params: Params;
  state: RoundsState;
  /** A second text for the same line, only while `low`: what the last rounds are for. */
  note?: { key: string; params: Params };
}

/**
 * The card's lines, one a fact. A unit with ONE weapon says "Rounds": the word can only mean that weapon. A unit with more names the
 * weapon, even when only one of them can run out, because "Rounds 3 of 4" beside a machine gun that never runs out would not say whose
 * they are. `nameOf` gives a weapon's display name, already safe for the caller's sink.
 */
export function roundsCardLines(facts: readonly RoundsFact[], weaponCount: number, nameOf: (weaponId: string) => string): RoundsLine[] {
  const named = weaponCount > 1;
  return facts.map((f) => {
    const state: RoundsState = f.left === 0 ? 'empty' : f.left <= (f.keep ?? 0) ? 'low' : 'stocked';
    const key = named ? (state === 'empty' ? 'hud.rounds.namedEmpty' : 'hud.rounds.named') : state === 'empty' ? 'hud.rounds.empty' : 'hud.rounds.count';
    return { slot: f.slot, key, params: { left: f.left, full: f.full, ...(named ? { weapon: nameOf(f.weaponId) } : {}) }, state, ...(state === 'low' ? { note: { key: 'hud.rounds.kept', params: { n: f.keep ?? 0 } } } : {}) };
  });
}

/** The restock line: a key, its params, and whether it waits on something the player can change. */
export interface RestockLine {
  key: string;
  params: Params;
  tone: 'info' | 'warn' | 'dim';
}

/**
 * What the sim says of the unit's next round, or null for nothing to say. `code` is `Sim.restockState`, `ticksLeft` is
 * `Sim.restockTicksLeft`, `spent` is `roundsSpent`, `inside` is whether it is in a building, where the sim restocks nobody. A team out of every supply point's reach is told how to restock only once it has
 * nothing left: before that it is simply a team in the field, and the card would nag it from its first shot.
 */
export function restockCardLine(code: number, ticksLeft: number, spent: boolean, inside = false): RestockLine | null {
  switch (code) {
    case RESTOCK_COUNTING:
      return { key: 'hud.rounds.next', params: { s: Math.ceil(ticksLeft / TICKS_PER_SECOND) }, tone: 'info' };
    case RESTOCK_MOVING:
      return { key: 'hud.rounds.waitMoving', params: {}, tone: 'warn' };
    case RESTOCK_FIRED:
      return { key: 'hud.rounds.waitFired', params: {}, tone: 'warn' };
    case RESTOCK_HIT:
      return { key: 'hud.rounds.waitHit', params: {}, tone: 'warn' };
    case RESTOCK_NO_SUPPLY:
      return spent ? { key: inside ? 'hud.rounds.notInside' : 'hud.rounds.restockAt', params: {}, tone: 'dim' } : null;
    default:
      return null;
  }
}

/** Does the sim count the unit as standing beside a supply point? The three codes it gives only after it has asked "is it moving". A team
 *  an enemy halted on its attack-move keeps its order (`moving` stays 1) and its clock runs, so "moving" would contradict the line. */
export function restockStanding(code: number): boolean {
  return code === RESTOCK_FIRED || code === RESTOCK_HIT || code === RESTOCK_COUNTING;
}

/** Has the unit nothing left to fire: it has weapons, and every one of them is an empty magazine. A gun that never runs out, or a
 *  second launcher with a round in it, keeps a unit armed. */
export function roundsSpent(weapons: readonly RoundsWeapon[], storesLeft: ArrayLike<number>, id: number): boolean {
  const facts = roundsFacts(weapons, storesLeft, id);
  return facts.length > 0 && facts.length === weapons.length && facts.every((f) => f.left === 0);
}

/** Is every weapon of the unit that can run out at its full load? False for a unit with none. */
export function roundsFull(weapons: readonly RoundsWeapon[], storesLeft: ArrayLike<number>, id: number): boolean {
  const facts = roundsFacts(weapons, storesLeft, id);
  return facts.length > 0 && facts.every((f) => f.left >= f.full);
}

/** Does a type with this aura hand out rounds (`restock_s` on one of its effects)? */
export function suppliesRounds(aura: readonly { readonly restockTicks: number }[] | null): boolean {
  return aura !== null && aura.some((e) => e.restockTicks > 0);
}
