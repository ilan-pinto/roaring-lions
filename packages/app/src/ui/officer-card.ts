// GH-2845 (officers S10a): the field commander's card, the chips on the units he helps and the feed lines his orders leave.
// PURE: numbers and flags in, catalogue keys and arguments out. `officer-facts.ts` reads the sim, `hud.ts` prints it, and
// `input/officer-orders.ts` sends the orders. Nothing here is a mark in the world (the standing rule).
import type { SimEvent } from '@lions/sim';

/** One officer order, by its key in the unit JSON's `orders`. */
export type OfficerOrderId = 'rally' | 'assault_order' | 'call_strike' | 'smoke_and_bound' | 'dig_in';

/** The order the card and the two order keys list them in. Maya is the only one with two: Rally first. */
export const OFFICER_ORDER_IDS: readonly OfficerOrderId[] = ['rally', 'call_strike', 'smoke_and_bound', 'dig_in', 'assault_order'];

export type OfficerBranch = 'infantry' | 'fires' | 'armour' | 'engineer';

/** The order glyph's colour family, the order row's own (`--order-*`). */
export const OFFICER_ORDER_FAMILY: Readonly<Record<OfficerOrderId, 'manoeuvre' | 'offensive' | 'control' | 'obscurant'>> = {
  rally: 'control',
  assault_order: 'offensive',
  call_strike: 'offensive',
  smoke_and_bound: 'obscurant',
  dig_in: 'control',
};

export interface OfficerOrderFacts {
  readonly id: OfficerOrderId;
  /** Uses left and in all; null for an order that is not counted (the priority call, smoke and bound). */
  readonly uses: { readonly left: number; readonly max: number } | null;
  /** Ticks until it may be given again; 0 when it may. */
  readonly waitTicks: number;
  /** The priority call's next price and what the player has; null for every other order. */
  readonly intel: { readonly cost: number; readonly have: number } | null;
  /** Vehicles with smoke ready; null for every order but smoke and bound. */
  readonly hulls: number | null;
}

export interface OfficerFacts {
  /** The short form, his given name. */
  readonly name: string;
  readonly branch: OfficerBranch;
  /** Dead, or lying wounded. */
  readonly down: boolean;
  readonly pinned: boolean;
  /** Where he cannot command from: a building, a vehicle or a tunnel. An observer sees from a window, so for him a tunnel only. */
  readonly inside: boolean;
  /** Units his presence covers now, or, for the observer, guns firing at something he sees. */
  readonly helped: number;
  readonly orders: readonly OfficerOrderFacts[];
}

export type OfficerTone = 'good' | 'warn' | 'bad' | 'dim';

export interface OfficerOrderView {
  readonly id: OfficerOrderId;
  readonly label: string;
  readonly family: (typeof OFFICER_ORDER_FAMILY)[OfficerOrderId];
  readonly pips: { readonly left: number; readonly max: number } | null;
  /** Whole seconds to wait, 0 when it may be given. */
  readonly wait: number;
  readonly hulls: number | null;
  readonly armed: boolean;
  /** It would change nothing now. Still pressed, so the feed can say why (the order row's rule). */
  readonly inert: boolean;
}

export interface OfficerCardView {
  readonly name: string;
  readonly branch: string;
  readonly status: { readonly key: string; readonly params: Readonly<Record<string, number>>; readonly tone: OfficerTone };
  /** The small line under the orders, or null. */
  readonly sub: { readonly key: string; readonly params: Readonly<Record<string, number>> } | null;
  readonly orders: readonly OfficerOrderView[];
}

/** Whole seconds, rounded up: a wait never reads 0 while it still holds. */
export const officerSeconds = (ticks: number): number => (ticks > 0 ? Math.ceil(ticks / 20) : 0);

function statusOf(f: OfficerFacts): OfficerCardView['status'] {
  if (f.down) return { key: 'hud.officer.status.down', params: {}, tone: 'bad' };
  if (f.inside) return { key: 'hud.officer.status.inside', params: {}, tone: 'warn' };
  if (f.pinned) return { key: 'hud.officer.status.pinned', params: {}, tone: 'warn' };
  if (f.branch === 'fires') return { key: 'hud.officer.status.observing', params: { n: f.helped }, tone: 'good' };
  if (f.helped === 0) return { key: 'hud.officer.status.alone', params: {}, tone: 'dim' };
  return { key: 'hud.officer.status.commanding', params: { n: f.helped }, tone: 'good' };
}

export function officerCard(f: OfficerFacts, armed: OfficerOrderId | null = null): OfficerCardView {
  const silent = f.down || f.pinned || f.inside;
  const call = f.orders.find((o) => o.intel !== null)?.intel ?? null;
  return {
    name: f.name,
    branch: `hud.officer.branch.${f.branch}`,
    status: statusOf(f),
    sub:
      f.down
        ? { key: 'hud.officer.sitsOut', params: {} }
        : call === null
        ? null
        : call.cost === 0
          ? { key: 'hud.officer.nextCallFree', params: {} }
          : { key: 'hud.officer.nextCall', params: { n: call.cost } },
    orders: f.orders.map((o) => ({
      id: o.id,
      label: `hud.officer.order.${o.id}`,
      family: OFFICER_ORDER_FAMILY[o.id],
      pips: o.uses,
      wait: officerSeconds(o.waitTicks),
      hulls: o.hulls,
      armed: armed === o.id,
      inert:
        silent ||
        o.waitTicks > 0 ||
        (o.uses !== null && o.uses.left === 0) ||
        (o.intel !== null && o.intel.have < o.intel.cost) ||
        o.hulls === 0,
    })),
  };
}

// --- the chips on a unit he helps -------------------------------------------------------------------------------

export interface OfficerChipFacts {
  /** The officer whose presence covers this unit, by his short name; null when none does. */
  readonly under: string | null;
  /** It is under fire's effect and recovers faster for him. */
  readonly recovering: boolean;
  /** It does demolition or building work, and faster for him. */
  readonly working: boolean;
  /** The observer who sees what this gun fires at, or null. */
  readonly spottedBy: string | null;
  readonly digTicks: number;
  readonly dugIn: boolean;
}

export interface OfficerChip {
  readonly key: string;
  readonly params: Readonly<Record<string, string | number>>;
}

export function officerChips(c: OfficerChipFacts): OfficerChip[] {
  const out: OfficerChip[] = [];
  if (c.under !== null) out.push({ key: 'hud.officer.chip.under', params: { name: c.under } });
  if (c.recovering) out.push({ key: 'hud.officer.chip.recovering', params: {} });
  if (c.working) out.push({ key: 'hud.officer.chip.working', params: {} });
  if (c.spottedBy !== null) out.push({ key: 'hud.officer.chip.spotted', params: { name: c.spottedBy } });
  if (c.dugIn) out.push({ key: 'hud.officer.chip.dugIn', params: {} });
  else if (c.digTicks > 0) out.push({ key: 'hud.officer.chip.digging', params: { s: officerSeconds(c.digTicks) } });
  return out;
}

// --- why an order was refused -----------------------------------------------------------------------------------

type SimRefusal = Extract<SimEvent, { kind: 'orderRefused' }>['reason'];
/** The sim's reasons, and the four only the app can meet (the priority call and smoke and bound are not sim orders). */
export type OfficerRefusal = SimRefusal | 'no_sight' | 'no_intel' | 'no_smoke';

export interface OfficerLine {
  /** `hud.officer.reason.*`, or `hud.officer.given` / `hud.officer.isDown` for a line that is not a refusal. */
  readonly key: string;
  readonly params: Readonly<Record<string, string | number>>;
}

/** The reason as a catalogue key. `no_one` is worded by the order: a rally wants pinned men, an assault wants a selection. */
export function refusalLine(order: OfficerOrderId, why: OfficerRefusal, name: string, waitTicks: number): OfficerLine {
  const key = why === 'no_one' ? `hud.officer.reason.no_one.${order}` : `hud.officer.reason.${why}`;
  return { key, params: { name, s: officerSeconds(waitTicks) } };
}
