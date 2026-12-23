// GH-2845 (officers S10a): what the officer's card and chips need, read out of the sim. Reads only (invariant 4).
//
// Who stands under an officer's presence is worked out here from the type's own `aura` and the positions, by
// `stepUnitAuras`' rule: the sim publishes what a unit RECEIVES (`state.auraSuppDecay` and its neighbours), never from
// whom. `officer-facts.test.ts` holds the two together: a unit this file calls covered is one the sim has written to.
import { DOMAIN_FOOT, DOMAIN_VEHICLE, WEAPON_CLASS, WOUND_NONE, fx, type Sim } from '@lions/sim';
import type { OfficerBranch, OfficerChipFacts, OfficerFacts, OfficerOrderFacts, OfficerOrderId } from './officer-card';
import { OFFICER_ORDER_IDS } from './officer-card';

/** `structures.ts`'s `AFFECTS_FOOT` / `AFFECTS_VEHICLE`, copied: the sim does not export them. Pinned by the spec. */
export const AFFECTS_FOOT = 0;
export const AFFECTS_VEHICLE = 1;
/** `tuning.ts`'s `SUPP_DECAY`, copied and pinned the same way: a presence that recovers faster authors a smaller one. */
export const PLAIN_SUPP_DECAY = 65046;

/** `orders.smoke_and_bound` in the unit JSON: the app's order, so the app reads it (the sim does not). */
export interface SmokeAndBound {
  readonly radius: number;
  readonly spacing_tiles: number;
  readonly max_screens: number;
}

/** What the card needs of an officer's own JSON, which the sim does not carry. */
export interface OfficerInfo {
  readonly branch: OfficerBranch;
  /** Given name: "Maya" of "Maya Pereg". */
  readonly short: string;
  readonly orders: readonly OfficerOrderId[];
  readonly smoke: SmokeAndBound | null;
}

interface OfficerJson {
  readonly id: string;
  readonly name: string;
  readonly officer?: { readonly branch: string };
  readonly orders?: Readonly<Record<string, unknown>>;
}

/** Every officer in `units`, by type id. */
export function officerInfoFrom(units: Readonly<Record<string, object>>): ReadonlyMap<string, OfficerInfo> {
  const out = new Map<string, OfficerInfo>();
  for (const raw of Object.values(units)) {
    const u = raw as OfficerJson;
    if (u.officer === undefined) continue;
    const orders = u.orders ?? {};
    out.set(u.id, {
      branch: u.officer.branch as OfficerBranch,
      short: u.name.split(' ')[0],
      orders: OFFICER_ORDER_IDS.filter((id) => orders[id] !== undefined),
      smoke: (orders.smoke_and_bound as SmokeAndBound | undefined) ?? null,
    });
  }
  return out;
}

/** The side's officers, dead ones included (the card stays, greyed), in the order they took the field. */
export function officersOf(sim: Sim, side: number): number[] {
  if (!sim.officersLive) return [];
  const out: number[] = [];
  for (let i = 0; i < sim.entityCount; i++) {
    if (sim.state.side[i] === side && sim.unitTypes[sim.state.typeIdx[i]].isOfficer) out.push(i);
  }
  return out;
}

/** Whose card is up: the officer the player has selected, else the first still standing, else the first. -1 with none. */
export function shownOfficer(sim: Sim, officers: readonly number[], selection: readonly number[]): number {
  const picked = officers.find((o) => selection.includes(o));
  return picked ?? officers.find((o) => !officerDown(sim, o)) ?? officers[0] ?? -1;
}

export function officerDown(sim: Sim, o: number): boolean {
  return sim.state.alive[o] !== 1 || sim.state.woundState[o] !== WOUND_NONE;
}

/** In a building, aboard a carrier or in a tunnel: there his presence and his sim orders are off (`stepUnitAuras`, `applyOfficerOrder`). */
function contained(sim: Sim, i: number): boolean {
  const st = sim.state;
  return st.garrisonedIn[i] >= 0 || st.carriedBy[i] >= 0 || st.tunnelIn[i] >= 0;
}

/** Can he not command from where he is? The observer sees from a window and from a hatch (`Sim.canObserve`). */
export function officerInside(sim: Sim, o: number): boolean {
  return sim.unitTypes[sim.state.typeIdx[o]].observerScatter !== null ? sim.state.tunnelIn[o] >= 0 : contained(sim, o);
}

const near = (sim: Sim, a: number, b: number, radiusSq: number): boolean => {
  const dx = fx.sub(sim.state.posX[a], sim.state.posX[b]);
  const dy = fx.sub(sim.state.posY[a], sim.state.posY[b]);
  // Past 100 tiles the sum of the squares would not fit Q16.16, and no presence reaches a tenth of that.
  if (fx.abs(dx) > fx.fromInt(100) || fx.abs(dy) > fx.fromInt(100)) return false;
  return fx.add(fx.mul(dx, dx), fx.mul(dy, dy)) <= radiusSq;
};

/** What an order's tooltip says about its own numbers: reach in tiles, seconds, and vehicles. Read from the types, never typed out. */
export function officerTipParams(sim: Sim, o: number, id: OfficerOrderId, info: OfficerInfo): { name: string; r: number; s: number; n: number } {
  const orders = sim.unitTypes[sim.state.typeIdx[o]].orders;
  const tiles = (radiusSq: number): number => Math.round(Math.sqrt(fx.toNumber(radiusSq)));
  const base = { name: info.short, r: 0, s: 0, n: info.smoke?.max_screens ?? 0 };
  if (id === 'rally' && orders?.rally) return { ...base, r: tiles(orders.rally.radiusSq) };
  if (id === 'assault_order' && orders?.assault) return { ...base, r: tiles(orders.assault.radiusSq), s: orders.assault.durationTicks / 20 };
  if (id === 'dig_in' && orders?.digIn) return { ...base, r: tiles(orders.digIn.radiusSq), s: orders.digIn.settleTicks / 20 };
  return base;
}

/** Does officer `o`'s presence cover unit `i` now? */
export function officerCovers(sim: Sim, o: number, i: number): boolean {
  const st = sim.state;
  const area = sim.unitTypes[st.typeIdx[o]].aura;
  if (area === null || i === o || officerDown(sim, o) || st.pinned[o] === 1 || contained(sim, o)) return false;
  if (st.alive[i] !== 1 || st.side[i] !== st.side[o] || st.woundState[i] !== WOUND_NONE || contained(sim, i)) return false;
  const type = sim.unitTypes[st.typeIdx[i]];
  if (type.isAir || type.isWounded) return false;
  return area.some(
    (e) =>
      e.officer &&
      (e.affects !== AFFECTS_FOOT || type.moveDomain === DOMAIN_FOOT) &&
      (e.affects !== AFFECTS_VEHICLE || type.moveDomain === DOMAIN_VEHICLE) &&
      near(sim, i, o, e.radiusSq)
  );
}

/** Is unit `i` a mortar or a rocket launcher of `o`'s side with something to fire at? The classes `fireAt` lets an observer
 *  correct, NOT `isIndirect`: the over-the-hill missile team is that and gains nothing. A gun knocked out keeps a stale target. */
function gunHasTarget(sim: Sim, o: number, i: number): boolean {
  const st = sim.state;
  if (st.alive[i] !== 1 || st.side[i] !== st.side[o] || st.firepowerKilled[i] === 1 || contained(sim, i)) return false;
  const target = st.curTarget[i];
  const type = sim.unitTypes[st.typeIdx[i]];
  return target >= 0 && st.alive[target] === 1 && type.weapons.some((w) => w.cls === WEAPON_CLASS.mortar || w.cls === WEAPON_CLASS.rocket);
}

/** Does observer `o` see what unit `i`'s mortar or launcher is firing at? */
export function officerSpots(sim: Sim, o: number, i: number): boolean {
  const st = sim.state;
  if (sim.unitTypes[st.typeIdx[o]].observerScatter === null || !gunHasTarget(sim, o, i)) return false;
  return sim.canObserve(o, st.posX[st.curTarget[i]], st.posY[st.curTarget[i]]);
}

/**
 * GH-2846: whose ground rings stand out while the officers in `shown` are selected, hovered or have an order armed (the
 * lead's rulings M-1 and M-9, 4 Oct 2026). Whom an officer covers is lifted. For an observer it is every own gun with a
 * target: lifted where he sees it, amber where he does not. While smoke and bound is armed, `smoking` is the hulls that will
 * lay it, and they alone are lifted for `smoker`. No officer is ever marked, and null means nobody is asking.
 */
export function commandRings(sim: Sim, shown: readonly number[], smoker = -1, smoking: readonly number[] = []): Map<number, 'lifted' | 'noSight'> | null {
  const up = shown.filter((o) => !officerDown(sim, o));
  if (up.length === 0) return null;
  const out = new Map<number, 'lifted' | 'noSight'>();
  for (const o of up) {
    if (o === smoker) {
      for (const i of smoking) out.set(i, 'lifted');
      continue;
    }
    const observer = sim.unitTypes[sim.state.typeIdx[o]].observerScatter !== null;
    for (let i = 0; i < sim.entityCount; i++) {
      if (officerCovers(sim, o, i) || (observer && officerSpots(sim, o, i))) out.set(i, 'lifted');
      else if (observer && gunHasTarget(sim, o, i) && !out.has(i)) out.set(i, 'noSight');
    }
  }
  for (const i of [...out.keys()]) if (sim.unitTypes[sim.state.typeIdx[i]].isOfficer) out.delete(i);
  return out;
}

/** Own vehicles near `o` that carry smoke, himself included: smoke and bound's party. */
export function smokeHulls(sim: Sim, o: number, spec: SmokeAndBound): number[] {
  const st = sim.state;
  const out: number[] = [];
  for (let i = 0; i < sim.entityCount; i++) {
    if (st.alive[i] !== 1 || st.side[i] !== st.side[o] || contained(sim, i)) continue;
    const type = sim.unitTypes[st.typeIdx[i]];
    if (!type.canSmoke || type.isAir || type.moveDomain !== DOMAIN_VEHICLE) continue;
    if (i === o || near(sim, i, o, fx.from(spec.radius * spec.radius))) out.push(i);
  }
  return out;
}

/** The priority call as the mission's runtime answers it (`MissionRuntime`), or null where there is none. */
export interface PriorityCallDesk {
  readonly intel: number;
  readonly priorityCallCost: number;
  readonly priorityCallCooldown: number;
}

export function officerFacts(
  sim: Sim,
  o: number,
  info: OfficerInfo,
  desk: PriorityCallDesk | null,
  smokeReady: (id: number) => boolean
): OfficerFacts {
  const st = sim.state;
  const type = sim.unitTypes[st.typeIdx[o]];
  let helped = 0;
  for (let i = 0; i < sim.entityCount; i++) if (officerCovers(sim, o, i) || officerSpots(sim, o, i)) helped++;
  const orders: OfficerOrderFacts[] = [];
  for (const id of info.orders) {
    if (id === 'call_strike') {
      if (desk !== null) orders.push({ id, uses: null, waitTicks: desk.priorityCallCooldown, intel: { cost: desk.priorityCallCost, have: desk.intel }, hulls: null });
    } else if (id === 'smoke_and_bound') {
      const party = info.smoke === null ? [] : smokeHulls(sim, o, info.smoke);
      orders.push({ id, uses: null, waitTicks: 0, intel: null, hulls: Math.min(info.smoke?.max_screens ?? 0, party.filter(smokeReady).length) });
    } else {
      const now = sim.officerOrderOf(o, id);
      const spec = type.orders === null ? null : id === 'rally' ? type.orders.rally : id === 'assault_order' ? type.orders.assault : type.orders.digIn;
      if (now === null || spec === null) continue;
      orders.push({
        id,
        uses: { left: now.charges, max: spec.charges },
        waitTicks: now.charges > 0 ? Math.max(0, now.readyTick - sim.tickCount) : 0,
        intel: null,
        hulls: null,
      });
    }
  }
  return {
    name: info.short,
    branch: info.branch,
    down: officerDown(sim, o),
    pinned: st.pinned[o] === 1,
    inside: officerInside(sim, o),
    helped,
    orders,
  };
}

/** The chips for own unit `i`, or null when no officer is on the field (today's card, to the byte). */
export function officerChipFacts(sim: Sim, i: number, officers: readonly number[], short: (o: number) => string): OfficerChipFacts | null {
  if (officers.length === 0) return null;
  const st = sim.state;
  const type = sim.unitTypes[st.typeIdx[i]];
  const over = officers.filter((o) => officerCovers(sim, o, i));
  const effect = (test: (e: { suppDecay: number; workRate: number; buildRate: number }) => boolean): boolean =>
    over.some((o) => (sim.unitTypes[st.typeIdx[o]].aura ?? []).some((e) => e.officer && test(e)));
  const eye = officers.find((o) => officerSpots(sim, o, i));
  return {
    under: over.length > 0 ? short(over[0]) : null,
    recovering: st.suppression[i] > 0 && effect((e) => e.suppDecay < PLAIN_SUPP_DECAY),
    working: (type.canDemolish || type.canConstruct || type.canTunnelCharge) && effect((e) => e.workRate > fx.fromInt(1) || e.buildRate > fx.fromInt(1)),
    spottedBy: eye === undefined ? null : short(eye),
    digTicks: sim.digSettleOf(i),
    dugIn: sim.isDugIn(i),
  };
}
