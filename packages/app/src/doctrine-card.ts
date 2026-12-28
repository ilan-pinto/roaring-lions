// What one doctrine card says (GH-3305; the words and the layout are the lead's rulings on GH-3268). Every unit, price and
// limit is READ from the resolved doctrine against the faction's base, never typed a second time: the card and the camp
// menu cannot disagree (`doctrine-card.test.ts` holds each card to what a built match charges).
import { DOCTRINE_IDS, type Faction } from '@lions/net';
import { doctrinePicks, units } from '@lions/data';
import { priceUnder, resolvedDoctrineOf } from './doctrine-prepass';
import { t } from './i18n/t';

export interface DoctrineCard {
  readonly id: string;
  readonly labelKey: string;
  readonly blurbKey: string;
  readonly givesUpKey: string;
  /** Unit ids this pick takes off the camp menu, in the pick's own order (the order its sentence names them in). */
  readonly givesUp: readonly string[];
  /** Unit ids it adds, with what each then costs. Empty when it adds none, and the card then shows no heading for it. */
  readonly gets: readonly { readonly unit: string; readonly logistics: number }[];
  /** Units on both menus whose price it changes. */
  readonly prices: readonly { readonly unit: string; readonly was: number; readonly now: number }[];
  readonly limit: { readonly was: number | null; readonly now: number | null };
}

/** The order the cards stand in, as the approved mock has them. `doctrine-card.test.ts` holds it to `DOCTRINE_IDS`. */
const ORDER: Readonly<Record<Faction, readonly string[]>> = {
  kdf: ['kdf_armour', 'kdf_airmobile', 'kdf_urban'],
  sarim: ['sarim_standoff', 'sarim_raid', 'sarim_militia'],
};

const logisticsOf = (id: string): number => (units as unknown as Readonly<Record<string, { cost: { logistics: number } }>>)[id].cost.logistics;

/** What the pause menu calls a side's pick, or undefined with none. */
export function doctrineName(id: string | null): string | undefined {
  return id === null ? undefined : t(doctrinePicks[id].label);
}

export function doctrineCards(faction: Faction): readonly DoctrineCard[] {
  const base = resolvedDoctrineOf(faction, null);
  return ORDER[faction].filter((id) => DOCTRINE_IDS[faction].includes(id)).map((id) => {
    const pick = doctrinePicks[id];
    const picked = resolvedDoctrineOf(faction, id);
    const priceNow = (unit: string): number => priceUnder(picked, unit, logisticsOf(unit));
    const removed = pick.ops.flatMap((op) => (op.op === 'menu_remove' ? op.units : []));
    return {
      id,
      labelKey: pick.label,
      blurbKey: pick.blurb,
      givesUpKey: pick.gives_up,
      givesUp: removed.filter((u) => base.menu.includes(u) && !picked.menu.includes(u)),
      gets: picked.menu.filter((u) => !base.menu.includes(u)).map((unit) => ({ unit, logistics: priceNow(unit) })),
      // `picked.prices` is in op order. A unit the pick adds shows its price beside its name, not here.
      prices: Object.keys(picked.prices)
        .filter((u) => base.menu.includes(u) && picked.menu.includes(u))
        .map((unit) => ({ unit, was: priceUnder(base, unit, logisticsOf(unit)), now: priceNow(unit) }))
        .filter((p) => p.was !== p.now),
      limit: { was: base.popCap, now: picked.popCap },
    };
  });
}
