/**
 * The computer seat (GH-1388): the arena's `rush` script offered as an opponent in an OFFLINE versus match.
 *
 * It is a player like any other. Each decision it reads the same fog-honest `SideView` the AI harness shows a model (`sideView`, built
 * from this seat's OWN fog, `FogTracker`), runs the script, and hands the commands to the arena's `OrderDesk`, which paces them as the
 * room does (at most one flush of four commands every 20 ticks). What leaves the desk are ordinary `Command`s, stamped with the seat and
 * put in the frame like a human's, so `applyFrame`'s ownership check, `cleanCommand` and the sim's own validation apply to them
 * exactly as to a seat on the network. It writes no sim state and reads none directly: the only handle on the sim it is given is the
 * world it builds the view from. `computer-seat.test.ts` scans this file for that.
 *
 * Cadence is the arena's realtime player (`runInProcess`): one decision every `REALTIME_EVERY_TICKS` (100 ticks, 5 s), the first at tick
 * 100, in the frame of that tick. The script is `rush`, untouched: it sends every idle unit still at home to attack-move on what it can
 * see, else on the enemy camp, and the seat's own sweep (`sweepStragglers`) sends any idle unit the script left behind. It issues no build, so this opponent fights with the force it starts with.
 */
import { fx, type Command } from '@lions/sim';
import type { Seat, Stamped } from '@lions/net';
import type { ComputerLevelId } from '@lions/data';
import type { MatchWorld } from '../match-world';
import { FogTracker } from './fog-tracker';
import { OrderDesk } from './order-desk';
import { REALTIME_EVERY_TICKS, rush } from './policy';
import { sideView, type SideView } from './view';
import { aimOf, type CommanderPolicy, type PolicyResult } from './commander';
import type { Remembered } from './contact-memory';
import { zoneFacts } from './zones';

/** A script the seat can run in place: it answers at once. (`rush` and `passive` do; a slow or external policy is the arena's.) */
export type SyncPolicy = (view: SideView) => Command[];

export interface ComputerSeatOptions {
  seat: Seat;
  side: 0 | 1;
  /** Default: the arena's `rush`, as it is. */
  policy?: SyncPolicy;
  /** GH-1391: the commander (`createCommander`) instead of the bare script: it also reads the income-zone board, and may name units the sweep must leave where they hold. */
  commander?: CommanderPolicy;
  /** Ticks between decisions; default `REALTIME_EVERY_TICKS`. */
  every?: number;
  /** GH-2202: the computer level the commander was built for (informational: the behaviour is the commander's own options). */
  level?: ComputerLevelId;
}

/** The room's cap on ids in one command (GH-566), as `rush` keeps it. */
const MAX_IDS_PER_COMMAND = 256;

/**
 * GH-1388, the stalemate sweep: `rush` orders only units that are idle AND within `RUSH_HOME_TILES` of home, so a unit that stops away
 * from home is never ordered again and a passive human is never found. Every OWN idle unit that the script did not order, and that can
 * still act (not disarmed, immobile or routed), gets one attack-move: on the contact nearest the group, else on the enemy camp. A
 * contact is only what this seat's own fog shows (`view.contacts`), the camp is what a human reads off the map. Commands only, a pure
 * function of the view: no clock, no randomness. `rush` itself is untouched (the arena and the probes play it as it is).
 */
export function sweepStragglers(view: SideView, ordered: readonly Command[], keep: ReadonlySet<number> = new Set()): Command[] {
  const taken = new Set<number>(keep);
  for (const c of ordered) if ('ids' in c) for (const id of c.ids) taken.add(id);
  const strays = view.units.filter((u) => u.flags.includes('idle') && !taken.has(u.id)
    && !u.flags.some((f) => f === 'disarmed' || f === 'immobile' || f === 'routed'));
  if (strays.length === 0) return [];
  let cx = 0;
  let cy = 0;
  for (const u of strays) { cx += u.tile[0]; cy += u.tile[1]; }
  cx /= strays.length;
  cy /= strays.length;
  let tx = view.enemyCamp[0];
  let ty = view.enemyCamp[1];
  let best = Infinity;
  for (const c of view.contacts) {
    const d = (c.tile[0] - cx) ** 2 + (c.tile[1] - cy) ** 2;
    if (d < best) { best = d; tx = c.tile[0]; ty = c.tile[1]; }
  }
  const ids = strays.map((u) => u.id);
  const out: Command[] = [];
  for (let i = 0; i < ids.length; i += MAX_IDS_PER_COMMAND) {
    out.push({ kind: 'attackMove', ids: ids.slice(i, i + MAX_IDS_PER_COMMAND), x: fx.from(tx + 0.5), y: fx.from(ty + 0.5), sweep: true });
  }
  return out;
}

/**
 * The view the seat's sweep aims by, from what the commander decided: a level's aim (GH-2059, `target`) in place of the contacts, and a goal
 * (GH-3296, a flag room: the enemy flag ground) in place of the enemy camp. The contact memory's aim (`aim`: nobody in sight) stands before the
 * level's aim, as the march reads them. With none of the three it is the very view it was given.
 */
export function sweepViewOf(view: SideView, decided: Pick<PolicyResult, 'target' | 'goal' | 'aim'>): SideView {
  const based: SideView = decided.goal === undefined ? view : { ...view, enemyCamp: [decided.goal[0], decided.goal[1]] };
  if (decided.aim !== undefined) return { ...based, contacts: decided.aim };
  return decided.target === undefined ? based : { ...based, contacts: aimOf(view, decided.target) };
}

const isMove = (c: Command): c is Extract<Command, { kind: 'move' | 'attackMove' }> => c.kind === 'move' || c.kind === 'attackMove';

export class ComputerSeat {
  private world: MatchWorld | null = null;
  private fog: FogTracker | null = null;
  /** Ticks whose fog step has been taken: the tracker is stepped once per tick, as the renderer steps its own. */
  private fogged = 0;
  private seq = 0;
  /** GH-3156: orders decided and not yet taken by the desk, oldest first. The desk holds `DESK_MAX_QUEUE`; what it refuses waits here. */
  private backlog: Command[] = [];
  private readonly out: Command[] = [];
  private readonly desk = new OrderDesk((cmd) => { this.out.push(cmd); });
  private readonly policy: SyncPolicy;
  readonly every: number;
  /** Decisions taken, for the tests and the console. */
  decisions = 0;
  /** The commander's contact memory after its last decision (contacts that have left sight); empty with no memory. For the tests and the console. */
  remembered: readonly Remembered[] = [];

  /** The computer level this seat was built for (GH-2202), or undefined for the commander with no level. For the tests and the console. */
  get level(): ComputerLevelId | undefined { return this.o.level; }

  /** Which seat this is: the commander (what the lobby offers, GH-1391 row 1) or a bare script (`rush`, the arena's control). For the tests and the console. */
  get kind(): 'commander' | 'script' { return this.o.commander === undefined ? 'script' : 'commander'; }

  constructor(private readonly o: ComputerSeatOptions) {
    if (o.policy !== undefined && o.commander !== undefined) throw new Error('computer seat: give a policy or a commander, not both');
    this.policy = o.policy ?? (rush as SyncPolicy);
    this.every = o.every ?? REALTIME_EVERY_TICKS;
  }

  /** Gives the seat the world it plays in, before the first tick. */
  attach(world: MatchWorld): void {
    this.world = world;
    this.fog = new FogTracker(world.sim, this.o.side);
    this.fogged = 0;
  }

  /** Whether a decision falls on `tick`: the frame must then be the FIRST of its batch, so the sim has run every tick before it. */
  decidesAt(tick: number): boolean {
    return tick > 0 && tick % this.every === 0;
  }

  /** Queues an order for the desk. A move order replaces the same units' older move order that is still waiting: the newer one is what the seat means. */
  private give(cmd: Command): void {
    if (isMove(cmd)) {
      const ids = new Set(cmd.ids);
      this.backlog = this.backlog.flatMap((old): Command[] => {
        if (!isMove(old)) return [old];
        const left = old.ids.filter((id) => !ids.has(id));
        return left.length === 0 ? [] : [{ ...old, ids: left }];
      });
    }
    this.backlog.push(cmd);
  }

  /**
   * The commands this seat puts in the frame of `tick`. Called once per frame, in order, with the sim standing at the start of `tick`.
   * Returns them stamped with the seat, in the order the desk released them.
   */
  commandsFor(tick: number): Stamped[] {
    const world = this.world;
    const fog = this.fog;
    if (world === null || fog === null) return [];
    while (this.fogged < tick) {
      fog.step();
      this.fogged++;
    }
    if (this.decidesAt(tick)) {
      this.decisions++;
      const view = sideView(world, this.o.side, fog, null);
      const decided: PolicyResult = this.o.commander === undefined
        ? { commands: this.policy(view), keep: new Set<number>() }
        : this.o.commander(view, { zones: zoneFacts(world, this.o.side), unsent: new Set(this.backlog.flatMap((c) => ('ids' in c ? [...c.ids] : []))), inSight: (tile) => fog.visibleTile(tile[0] + 0.5, tile[1] + 0.5) });
      for (const cmd of decided.commands) this.give(cmd);
      this.remembered = decided.remembered ?? [];
      for (const cmd of sweepStragglers(sweepViewOf(view, decided), decided.commands, decided.keep)) this.give(cmd);
    }
    while (this.backlog.length > 0) {
      const taken = this.desk.submit(this.backlog[0], tick);
      if ('error' in taken && taken.error === 'queue_full') break;
      this.backlog.shift();
    }
    this.desk.onTick(tick);
    return this.out.splice(0).map((cmd) => ({ seat: this.o.seat, seq: this.seq++, cmd }));
  }
}
