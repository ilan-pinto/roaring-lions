// GH-3264: the rounds left in a weapon that can run out, as the unit card and the group's chip read them.
//
// A weapon may carry a `magazine` since GH-3016: each round fired costs one and at zero the weapon is silent. The count is the sim's
// (`state.storesLeft[id * 2 + slot]`, beside the type's `weapons[slot].magazine`); this file keeps none of its own. It turns those two
// arrays into facts and the facts into catalogue keys, with no DOM and no `Sim` in it, so a test describes a unit instead of building a
// world. Like every unit status it is card and chip text and never a mark in the world.
//
// A unit whose weapons have no magazine has no fact, so it gets no line and its card is the card it had: that is every shipped unit today
// (`rounds-hud.test.ts` reads the whole roster).
//
// WHERE THE NEXT STATES GO. The missile resupply work (GH-3284) adds two things to this line: a low stock (the last rounds a team saves
// for vehicles) and a restock clock ("next in 9 s", or why it waits). Both are new members of `RoundsState` and new keys chosen in
// `roundsCardLines`; a clock is a new optional field on `RoundsFact`. Nothing else here has to change shape for them.
import type { Params } from '../i18n/t';

/** How many weapon slots the sim keeps stores for (`storesLeft` is two entries a unit; a third weapon never fires alone). */
export const STORES_SLOTS = 2;

/** A weapon as this file reads it. Structural: the sim's `WeaponStats` satisfies it. `magazine` is -1 for the unlimited stock. */
export interface RoundsWeapon {
  readonly id: string;
  readonly magazine: number;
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
}

/** The facts for unit `id`: one for each of its first two weapons that has a magazine, in the weapons' order. Empty for a unit that
 *  cannot run out. */
export function roundsFacts(weapons: readonly RoundsWeapon[], storesLeft: ArrayLike<number>, id: number): RoundsFact[] {
  const facts: RoundsFact[] = [];
  for (let slot = 0; slot < weapons.length && slot < STORES_SLOTS; slot++) {
    const weapon = weapons[slot];
    if (weapon.magazine < 0) continue;
    facts.push({ slot, weaponId: weapon.id, left: Math.max(0, storesLeft[id * STORES_SLOTS + slot]), full: weapon.magazine });
  }
  return facts;
}

/** What a rounds line is saying. `empty` is said in words as well as in ink (the key differs), so it never rests on colour alone. */
export type RoundsState = 'stocked' | 'empty';

export interface RoundsLine {
  slot: number;
  /** A catalogue key; the caller runs it through `t()` with `params` at render time. */
  key: string;
  params: Params;
  state: RoundsState;
}

/**
 * The card's lines, one a fact. A unit with ONE weapon says "Rounds": the word can only mean that weapon. A unit with more names the
 * weapon, even when only one of them can run out, because "Rounds 3 of 4" beside a machine gun that never runs out would not say whose
 * they are. `nameOf` gives a weapon's display name, already safe for the caller's sink.
 */
export function roundsCardLines(facts: readonly RoundsFact[], weaponCount: number, nameOf: (weaponId: string) => string): RoundsLine[] {
  const named = weaponCount > 1;
  return facts.map((f) => {
    const state: RoundsState = f.left === 0 ? 'empty' : 'stocked';
    const key = named ? (state === 'empty' ? 'hud.rounds.namedEmpty' : 'hud.rounds.named') : state === 'empty' ? 'hud.rounds.empty' : 'hud.rounds.count';
    return { slot: f.slot, key, params: { left: f.left, full: f.full, ...(named ? { weapon: nameOf(f.weaponId) } : {}) }, state };
  });
}
