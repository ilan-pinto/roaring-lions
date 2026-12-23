/**
 * The player's breach, from the armed Breach button (GH-3031 slice 4).
 *
 * The lead's rulings of 23 Dec 2026: the breach is ordered from the Breach button ONLY. A right-click on a building
 * stays "walk in" (or whatever it meant) for every unit, so nothing here is reached from `resolvePointer`. The words are
 * the lead's, approved word for word; each is a catalogue line.
 *
 * What the click means is decided here, once, for the click and for the hover that predicts it (`breachHover`), as
 * `resolvePointer` does for the right-click. Whether a breach then HAPPENS is the sim's: it accepts or drops the
 * `demolish` in its `breach` mode on its own rules, and nothing here stands in for them. This module only words the
 * click and keeps it from sending an order whose line would be untrue (a team "moving to the wall" of a house with
 * nobody in it).
 *
 * No sim import: a `BreachWorld` is the narrow slice, so a test describes a situation instead of building a world.
 */
import { t } from '../i18n/t';
import type { PlayerIntent } from './intents';

/**
 * What the building under the click is to the player, as the PLAYER may know it:
 * - `enemy`: a building shown as held by an enemy (the banner's own rule: in sight right now);
 * - `yours`: held by the player's own side, or a work or camp of its own;
 * - `unfit`: nothing a team could be thrown out of: a wall, a gate, a work still going up, a building with no room inside;
 * - `empty`: a building with room inside and nobody shown in it.
 */
export type BreachTarget = 'enemy' | 'yours' | 'unfit' | 'empty';

export interface BreachWorld {
  /** The structure under the point, or -1. */
  structureAt(x: number, y: number): number;
  /** May this unit be given a breach (the `breach` ability, `UnitType.canBreach`). */
  canBreach(id: number): boolean;
  targetOf(structure: number): BreachTarget;
}

export interface BreachContext {
  /** The selected own living units. */
  ids: readonly number[];
  x: number;
  y: number;
  /** The room takes a breach (`breachOpenIn`). False sends nothing and says why. */
  open: boolean;
}

export interface BreachResolution {
  /** One `demolish` in its `breach` mode, or none. */
  intents: PlayerIntent[];
  /** The order's mark on the field: only when an order was sent. */
  marker: boolean;
  note?: { text: string; tone: 'info' | 'mute' };
  /** The click sent nothing, for a reason the player can act on: the deny cue, the `blocked` cursor. */
  refused: boolean;
  /** The building the order names, when one was sent: what the hover prices. */
  structure: number;
}

const refuse = (key?: string): BreachResolution => ({
  intents: [],
  marker: false,
  refused: true,
  structure: -1,
  ...(key !== undefined ? { note: { text: t(key), tone: 'mute' as const } } : {}),
});

/** The catalogue line of each refusal. A getter-free table of KEYS, resolved at call time (never at module load). */
const REFUSAL_KEY: Readonly<Record<Exclude<BreachTarget, 'enemy'>, string>> = {
  yours: 'intent.breach.yours',
  unfit: 'intent.breach.unfit',
  empty: 'intent.breach.empty',
};

/**
 * Does the armed Breach button still have anyone to send? False once the selection holds no unit that can breach (the
 * team was lost, or the player selected somebody else): the caller then puts the mode down, so the next click is an
 * ordinary click and not a refusal the player cannot see the reason for (the button itself is gone by then).
 */
export function breachTeamSelected(world: BreachWorld, ids: readonly number[]): boolean {
  return ids.some((i) => world.canBreach(i));
}

/**
 * What a click with the Breach button armed means: the teams that can breach are sent to the building shown as
 * enemy-held, and nobody else in the selection is sent anywhere (as a defuse sends its team alone). Anything else
 * sends nothing.
 *
 * A click on open ground, or with no breacher left in the selection, is refused without a line: no approved wording
 * exists for either, and the `blocked` cursor has already said so.
 */
export function resolveBreachOrder(world: BreachWorld, ctx: BreachContext): BreachResolution {
  if (!ctx.open) return refuse('intent.breach.closed');
  const team = ctx.ids.filter((i) => world.canBreach(i));
  if (team.length === 0) return refuse();
  const s = world.structureAt(ctx.x, ctx.y);
  if (s < 0) return refuse();
  const target = world.targetOf(s);
  if (target !== 'enemy') return refuse(REFUSAL_KEY[target]);
  return {
    intents: [{ kind: 'demolish', ids: team, structure: s, mode: 'breach' }],
    marker: true,
    refused: false,
    structure: s,
    note: { text: t('intent.breach'), tone: 'info' },
  };
}

/**
 * The line beside the cursor while the Breach button is armed over a building the click would breach: the word and
 * the Conduct the breach will cost, before the click. `cost` is what the mission will deduct for THIS building, asked
 * of whoever knows it and never worked out here; 0 (nothing to pay, or no Conduct in play) reads as the bare word.
 */
export function breachHoverLine(cost: number): string {
  return cost > 0 ? t('intent.breach.hover', { n: cost }) : t('order.breach');
}
