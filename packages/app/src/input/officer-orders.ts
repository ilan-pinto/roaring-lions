// GH-2845 (officers S10a): an officer's orders, from a key or a card button to the commands the sim runs.
//
// Rally, assault on my mark and dig in go out at once: they need no place, and the SIM refuses one that would change
// nothing (`orderRefused`), so nothing is decided twice. The priority call arms a click. Smoke and bound arms two (where
// to lay smoke, where to drive) and is the app's alone: one `smoke` a hull and one `move`, queued together, so the screens
// stand on the tick the hulls start. Pure of the DOM: `main.ts` wires it, as it does `formation-arming.ts`.
import { fx, type Command, type Sim, type SimEvent } from '@lions/sim';
import { t } from '../i18n/t';
import { refusalLine, type OfficerOrderId, type OfficerRefusal } from '../ui/officer-card';
import { officerDown, officerInside, smokeHulls, type OfficerInfo, type PriorityCallDesk, type SmokeAndBound } from '../ui/officer-facts';

/** `tuning.ts`'s `SMOKE_COOLDOWN` (ticks) and the square of its reach, `SMOKE_RANGE_SQ`, in tiles. Copied: the sim does
 *  not export them, and it keeps a hull's cooldown to itself. `officer-orders.test.ts` pins both. */
export const SMOKE_COOLDOWN_TICKS = 900;
export const SMOKE_REACH_SQ_TILES = 80;

/** When each hull last laid smoke, from the sim's `smokeLaid` events. After a resumed save it starts empty, so for up to
 *  45 s a hull may read ready that is not; the sim then lays no screen for it and nothing else goes wrong. */
export function createSmokeClock(): { observe(events: readonly SimEvent[]): void; ready(id: number, tick: number): boolean } {
  const laid = new Map<number, number>();
  return {
    observe(events) {
      for (const e of events) {
        if (e.kind === 'smokeLaid' && e.by >= 0) laid.set(e.by, e.tick);
      }
    },
    ready: (id, tick) => tick - (laid.get(id) ?? -Infinity) >= SMOKE_COOLDOWN_TICKS,
  };
}

export interface Screen {
  readonly id: number;
  readonly x: number;
  readonly y: number;
}

/**
 * Who lays smoke where. Up to `max_screens` points stand on the line through the click, square to the way from the officer
 * to it, `spacing_tiles` apart and centred on the click; each goes to the nearest hull that is ready and can reach it, the
 * closest pair first. A point nobody reaches, or off the map, gets no screen. Positions in tiles.
 */
export function smokeLine(
  officer: { readonly x: number; readonly y: number },
  hulls: readonly Screen[],
  spec: Pick<SmokeAndBound, 'spacing_tiles' | 'max_screens'>,
  click: { readonly x: number; readonly y: number },
  map: { readonly width: number; readonly height: number }
): Screen[] {
  const dx = click.x - officer.x;
  const dy = click.y - officer.y;
  const len = Math.hypot(dx, dy);
  // A click on the officer himself has no direction: the line runs along the map's x.
  const [ux, uy] = len < 0.01 ? [1, 0] : [-dy / len, dx / len];
  const n = Math.min(spec.max_screens, hulls.length);
  const pairs: { d: number; k: number; hull: number; x: number; y: number }[] = [];
  for (let k = 0; k < n; k++) {
    const off = (k - (n - 1) / 2) * spec.spacing_tiles;
    const x = click.x + ux * off;
    const y = click.y + uy * off;
    if (x < 0 || y < 0 || x >= map.width || y >= map.height) continue;
    hulls.forEach((h, hull) => {
      const d = (h.x - x) ** 2 + (h.y - y) ** 2;
      if (d <= SMOKE_REACH_SQ_TILES) pairs.push({ d, k, hull, x, y });
    });
  }
  pairs.sort((a, b) => a.d - b.d || a.k - b.k || a.hull - b.hull);
  const out: (Screen & { k: number })[] = [];
  const spent = new Set<number>();
  for (const p of pairs) {
    if (spent.has(p.hull) || out.some((s) => s.k === p.k)) continue;
    spent.add(p.hull);
    out.push({ id: hulls[p.hull].id, x: p.x, y: p.y, k: p.k });
  }
  return out.sort((a, b) => a.k - b.k).map(({ id, x, y }) => ({ id, x, y }));
}

export interface PriorityDesk extends PriorityCallDesk {
  canPriorityCall(x: number, y: number): boolean;
}

export interface OfficerOrdersDeps {
  readonly sim: Sim;
  /** The officer whose card is up, or -1. */
  officer(): number;
  info(o: number): OfficerInfo | null;
  /** The runtime that answers the priority call, or null where there is none. */
  desk(): PriorityDesk | null;
  /** The player's own living selection: assault on my mark goes to these. */
  selected(): number[];
  sink: { queueCommand(c: Command): void };
  smokeReady(id: number): boolean;
  note(text: string, tone: 'info' | 'mute'): void;
  retire(text: string, tone: 'info' | 'mute'): void;
  /** What the ground is there, by the plain Move's own test (`IntentWorld.groundAt`). */
  ground(x: number, y: number): 'open' | 'blocked' | 'offmap';
  /** An order was refused before it reached the sim: the deny cue, and its button goes red. */
  refused(id: OfficerOrderId): void;
  marker(x: number, y: number): void;
  /** A priority call went out: its aircraft (GH-2846). */
  called(x: number, y: number): void;
  /** One of his orders has just been armed: disarm everything else that owns the next click. */
  onArmed(): void;
}

export type OfficerArm = { readonly order: 'call_strike' } | { readonly order: 'smoke_and_bound'; readonly smokeAt: { x: number; y: number } | null };

/** What the pointer says while one of his orders is armed: the text, and whether a click here would be refused. */
export interface OfficerAimTip {
  readonly text: string;
  readonly refused: boolean;
  /** GH-2846: he cannot see the point. Amber, as the lead ruled (4 Oct 2026): it is his limit, not an enemy's mark. */
  readonly noSight?: boolean;
}

export interface OfficerOrders {
  armed(): OfficerArm | null;
  /** The first or the second order key. Nothing at all without an officer who has that order. */
  press(slot: 0 | 1): void;
  /** A card button. */
  activate(id: OfficerOrderId): void;
  /** Put it down, sending nothing. True when one was armed. */
  disarm(): boolean;
  /** GH-2846: whose order is armed (-1 with none), and the hulls that will lay smoke while the screen is being placed. */
  lifting(): { readonly officer: number; readonly smoking: readonly number[] | null };
  /** Spend a map click. False when nothing is armed. */
  spend(x: number, y: number): boolean;
  aim(x: number, y: number): OfficerAimTip | null;
}

export function createOfficerOrders(deps: OfficerOrdersDeps): OfficerOrders {
  const { sim } = deps;
  let arm: OfficerArm | null = null;
  /** Whose order is armed: another officer's card coming up must not spend it. */
  let owner = -1;
  let armNote: string | null = null;

  const setNote = (text: string | null): void => {
    if (armNote !== null) deps.retire(armNote, 'info');
    armNote = text;
    if (text !== null) deps.note(text, 'info');
  };
  const putDown = (): boolean => {
    const was = arm !== null;
    arm = null;
    owner = -1;
    setNote(null);
    return was;
  };
  const refuse = (o: number, order: OfficerOrderId, why: OfficerRefusal, waitTicks = 0): void => {
    const line = refusalLine(order, why, deps.info(o)?.short ?? '', waitTicks);
    deps.note(t('hud.officer.refused', { order: t(`hud.officer.order.${order}`), why: t(line.key, line.params) }), 'mute');
    deps.refused(order);
  };
  /** Why an app-side order cannot be given at all now, before any place is asked for. */
  const blocked = (o: number, order: 'call_strike' | 'smoke_and_bound'): { why: OfficerRefusal; wait?: number } | null => {
    if (officerInside(sim, o)) return { why: sim.state.tunnelIn[o] >= 0 ? 'buried' : sim.state.carriedBy[o] >= 0 ? 'carried' : 'garrisoned' };
    if (sim.state.pinned[o] === 1) return { why: 'pinned' };
    if (order === 'smoke_and_bound') return ready(o).length === 0 ? { why: 'no_smoke' } : null;
    const desk = deps.desk();
    if (desk === null) return { why: 'no_intel' };
    if (desk.priorityCallCooldown > 0) return { why: 'cooling', wait: desk.priorityCallCooldown };
    return desk.intel < desk.priorityCallCost ? { why: 'no_intel' } : null;
  };
  const at = (i: number): Screen => ({ id: i, x: fx.toNumber(sim.state.posX[i]), y: fx.toNumber(sim.state.posY[i]) });
  /** Who goes: himself, then the hulls near him with smoke ready, nearest first, then the rest; `max_screens` in all, as
   *  the order's own text says ("Up to 4 vehicles near Ronen go."). */
  const party = (o: number): number[] => {
    const spec = deps.info(o)?.smoke ?? null;
    if (spec === null) return [];
    const him = at(o);
    const rank = (i: number): number => (i === o ? -1 : ((at(i).x - him.x) ** 2 + (at(i).y - him.y) ** 2) + (deps.smokeReady(i) ? 0 : 1e6));
    return smokeHulls(sim, o, spec)
      .sort((a, b) => rank(a) - rank(b) || a - b)
      .slice(0, spec.max_screens);
  };
  const ready = (o: number): number[] => party(o).filter((i) => deps.smokeReady(i));
  const screens = (o: number, x: number, y: number): Screen[] => {
    const spec = deps.info(o)?.smoke ?? null;
    return spec === null ? [] : smokeLine(at(o), ready(o).map(at), spec, { x, y }, sim);
  };

  /** Why a hull cannot be sent there, in the plain Move's words, or null for ground it can. */
  const badGround = (x: number, y: number): string | null => {
    const g = deps.ground(x, y);
    return g === 'open' ? null : t(g === 'offmap' ? 'intent.ground.offmap' : 'intent.ground.blocked');
  };

  const activate = (id: OfficerOrderId): void => {
    const o = deps.officer();
    if (o < 0 || officerDown(sim, o) || deps.info(o)?.orders.includes(id) !== true) return;
    // No runtime to answer the call (a sandbox without one): the card draws no button for it, and the key is as quiet.
    if (id === 'call_strike' && deps.desk() === null) return;
    if (id === 'rally') deps.sink.queueCommand({ kind: 'rally', officer: o });
    else if (id === 'dig_in') deps.sink.queueCommand({ kind: 'digIn', officer: o });
    else if (id === 'assault_order') deps.sink.queueCommand({ kind: 'assaultOrder', officer: o, squads: deps.selected().filter((i) => i !== o) });
    else {
      if (arm?.order === id) {
        putDown();
        return;
      }
      const no = blocked(o, id);
      if (no !== null) {
        refuse(o, id, no.why, no.wait);
        return;
      }
      putDown();
      deps.onArmed();
      arm = id === 'call_strike' ? { order: id } : { order: id, smokeAt: null };
      owner = o;
      setNote(t(id === 'call_strike' ? 'hud.officer.arm.call_strike' : 'hud.officer.arm.smoke', { name: deps.info(o)?.short ?? '' }));
    }
  };

  return {
    armed: () => arm,
    activate,
    press(slot) {
      const o = deps.officer();
      const id = o < 0 ? undefined : deps.info(o)?.orders[slot];
      if (id !== undefined) activate(id);
    },
    disarm: putDown,
    lifting: () => ({ officer: owner, smoking: arm?.order === 'smoke_and_bound' ? ready(owner) : null }),
    spend(x, y) {
      if (arm === null) return false;
      const o = owner;
      const order = arm.order;
      if (officerDown(sim, o)) {
        putDown();
        return true;
      }
      const no = blocked(o, order);
      if (no !== null) {
        putDown();
        refuse(o, order, no.why, no.wait);
        return true;
      }
      if (arm.order === 'call_strike') {
        const [px, py] = [fx.from(x), fx.from(y)];
        if (deps.desk()?.canPriorityCall(px, py) !== true) {
          // A point he does see and still no call: the battle is over. Nothing to say, and nothing left to click for.
          if (sim.canObserve(o, px, py)) {
            putDown();
            deps.refused(order);
            return true;
          }
          // It stays armed: the player tries the next point.
          refuse(o, order, 'no_sight');
          return true;
        }
        deps.sink.queueCommand({ kind: 'priorityCall', side: sim.state.side[o], x: px, y: py });
        putDown();
        deps.marker(x, y);
        deps.called(x, y);
        return true;
      }
      if (arm.smokeAt === null) {
        if (screens(o, x, y).length === 0) {
          deps.refused(order);
          return true;
        }
        arm = { order: 'smoke_and_bound', smokeAt: { x, y } };
        setNote(t('hud.officer.arm.drive', { name: deps.info(o)?.short ?? '' }));
        return true;
      }
      const bad = badGround(x, y);
      if (bad !== null) {
        deps.note(bad, 'mute');
        deps.refused(order);
        return true;
      }
      // Asked again from where the hulls stand now: seconds may have passed since the first click.
      for (const s of screens(o, arm.smokeAt.x, arm.smokeAt.y)) deps.sink.queueCommand({ kind: 'smoke', ids: [s.id], x: fx.from(s.x), y: fx.from(s.y) });
      deps.sink.queueCommand({ kind: 'move', ids: party(o), x: fx.from(x), y: fx.from(y) });
      putDown();
      deps.marker(x, y);
      return true;
    },
    aim(x, y) {
      if (arm === null || officerDown(sim, owner)) return null;
      if (arm.order === 'call_strike') {
        const seen = sim.canObserve(owner, fx.from(x), fx.from(y));
        return seen ? null : { text: t('hud.officer.aim.noSight', { name: deps.info(owner)?.short ?? '' }), refused: true, noSight: true };
      }
      if (arm.smokeAt !== null) {
        const bad = badGround(x, y);
        return bad === null ? null : { text: bad, refused: true };
      }
      const n = screens(owner, x, y).length;
      return { text: t('hud.officer.aim.smoke', { n }), refused: n === 0 };
    },
  };
}

// --- what the last tick did with them ---------------------------------------------------------------------------

export interface OfficerNews {
  readonly text: string;
  readonly tone: 'info' | 'mute' | 'bad';
  /** The order the sim refused, or null for a line that is not a refusal. */
  readonly refused: OfficerOrderId | null;
}

/**
 * The feed's half: called after every tick with that tick's events. An order the sim took is a use spent (it raises no
 * event of its own); one it refused is an `orderRefused`; a man who has just fallen says his orders are off, once.
 */
export function createOfficerWatch(sim: Sim, info: (o: number) => OfficerInfo | null): { afterTick(officers: readonly number[], events: readonly SimEvent[]): OfficerNews[] } {
  const uses = new Map<string, number>();
  const down = new Set<number>();
  return {
    afterTick(officers, events) {
      const out: OfficerNews[] = [];
      for (const o of officers) {
        const who = info(o);
        if (who === null) continue;
        for (const id of who.orders) {
          if (id === 'call_strike' || id === 'smoke_and_bound') continue;
          const now = sim.officerOrderOf(o, id)?.charges ?? 0;
          const key = `${o}:${id}`;
          if (now < (uses.get(key) ?? now)) out.push({ text: t('hud.officer.given', { order: t(`hud.officer.order.${id}`), name: who.short }), tone: 'info', refused: null });
          uses.set(key, now);
        }
        if (officerDown(sim, o) && !down.has(o)) {
          down.add(o);
          out.push({ text: t('hud.officer.isDown', { name: who.short }), tone: 'bad', refused: null });
        }
      }
      for (const e of events) {
        if (e.kind !== 'orderRefused' || !officers.includes(e.entity)) continue;
        const wait = (sim.officerOrderOf(e.entity, e.ability)?.readyTick ?? 0) - sim.tickCount;
        const line = refusalLine(e.ability, e.reason, info(e.entity)?.short ?? '', wait);
        out.push({ text: t('hud.officer.refused', { order: t(`hud.officer.order.${e.ability}`), why: t(line.key, line.params) }), tone: 'mute', refused: e.ability });
      }
      return out;
    },
  };
}
