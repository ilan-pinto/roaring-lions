import type { Command } from '@lions/sim';
import type { Faction, Seat } from './config';
import { canonicalOrder, type Frame } from './frames';

/** What ownership needs to know, answered from the live sim by the app
 *  (`st.side[id]`, with `id >= sim.count` undefined) and by a table in tests. */
export interface SeatWorld {
  sideOfSeat(seat: Seat): number;
  sideOfEntity(id: number): number | undefined;
  /** Map size in tiles; a point is Q16.16, so the edge is `width * 65536`. */
  readonly width: number;
  readonly height: number;
  /** Structure and tunnel ids are `0..count-1` in the sim; anything else names nothing. */
  structureExists(id: number): boolean;
  tunnelExists(id: number): boolean;
  /** GH-7 S3: device `id` is in the sim's device table (placed at load, so both machines agree; spent or not is the sim's). */
  deviceExists(id: number): boolean;
  /** GH-681: the faction a seat plays, from the shared match config (single-
   *  player: KDF). Only the Sarim seat sends tunnel orders (T-R4). */
  factionOfSeat(seat: Seat): Faction;
  /** GH-681: the side that may enter route `id` (`Sim.tunnelOwner`), -1 for
   *  none or no such route. Load-time sim data, so both machines agree. */
  tunnelOwner(id: number): number;
  /** A versus room (`config.mode === 'versus'`). Intel -- `callStrike` and
   *  `reveal` -- is priced, cooled down and ranged only by the mission
   *  runtime, and a room runs none, so in versus both kinds are dropped
   *  (#559 F1): the same answer on both machines, from the shared config.
   *  `support` (N2) is priced only by the runtime too, and drops in versus
   *  for the same reason (LD5: fire support stays off in versus), as do field
   *  works' `raiseWorks` and `cancelWorks` (GH-277) -- except in a field-works
   *  room (`fieldWorks`, below), whose works-only runtime prices them. */
  readonly versus: boolean;
  /** A room on the skirmish economy (`economyRoom(config)`, N3 Task 4): a
   *  versus room whose seats field different factions, which runs a
   *  `MissionRuntime`. There the four production kinds -- `build`,
   *  `cancelBuild`, `setRally`, `clearRally` -- pass for the seat's own side.
   *  False in single-player and in a mirror room, which has no runtime. */
  readonly economy: boolean;
  /** GH-976 v2: a flag room that plays the set-up rules (`flagSetupRoom(config)`). The three set-up commands -- `setupReady`,
   *  `fortify`, `unfortify` -- pass only here, and only for the seat's own side: the same answer on both machines, from the shared config. */
  readonly setupRoom: boolean;
  /** Versus field works (the lead's ruling, 18 Nov 2026): a room the host opened with `fieldWorks` (`fieldWorksRoom(config)`),
   *  which runs a works-only runtime. There `raiseWorks` and `cancelWorks` pass for the seat's OWN side; in every other versus
   *  room they drop, as before. Optional so a world built before it reads as false. */
  readonly fieldWorks?: boolean;
  /** GH-859 P1a: whether `seat` may order formation `id` -- a shipped formation whose `factions` include
   *  the seat's own. Shipped data, so both machines answer alike; an id nobody ships answers false and the
   *  order vanishes on both. */
  formationAllowed(seat: Seat, id: string): boolean;
  /** GH-3031 slice 2: whether `seat` may order a breach (the `breach` mode of `demolish`) in this room. One constant of the
   *  build (`breachOpenIn`), so both machines answer alike. Optional so a world built before it reads as CLOSED: a breach
   *  drops there, whole. */
  breachAllowed?(seat: Seat): boolean;
}

/**
 * The ownership check every client runs identically before `queueCommand`
 * (spec §3.3): a command naming any entity not on the issuing seat's side is
 * dropped. The sim itself checks nothing (`sim.ts:1784`), and a tampered
 * client's order must vanish the same way on both machines, which is why this
 * is deterministic and here rather than in the room.
 */
export function validateCommand(cmd: Command, seat: Seat, world: SeatWorld): boolean {
  const side = world.sideOfSeat(seat);
  const own = (id: number): boolean => world.sideOfEntity(id) === side;
  // Q16.16 compared as integers; NaN fails every comparison, so it is off the map.
  const onMap = (x: number, y: number): boolean =>
    x >= 0 && y >= 0 && x < world.width * 65536 && y < world.height * 65536;
  // An integer TILE on the map (`fortify`/`unfortify` name tiles, not Q16.16 points).
  const onTile = (x: number, y: number): boolean => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < world.width && y < world.height;
  switch (cmd.kind) {
    case 'move': case 'attackMove':
      return (
        cmd.ids.length > 0 && cmd.ids.every(own) && onMap(cmd.x, cmd.y) &&
        (cmd.formation === undefined || world.formationAllowed(seat, cmd.formation))
      );
    case 'smoke':
      return cmd.ids.length > 0 && cmd.ids.every(own) && onMap(cmd.x, cmd.y);
    case 'halt':
      return cmd.ids.length > 0 && cmd.ids.every(own);
    case 'unload':
      // GH-698: an unload-at-point's point is on the map, as every order's point is.
      return cmd.ids.length > 0 && cmd.ids.every(own) && (cmd.x === undefined || cmd.y === undefined || onMap(cmd.x, cmd.y));
    case 'setStance':
      // N3 Task 9: a patrol's every waypoint must be on the map (the count and
      // the integers are `cleanCommand`'s); the sim clamps nothing it was not sent.
      return (
        cmd.ids.length > 0 && cmd.ids.every(own) &&
        (cmd.stance !== 'patrol' || cmd.waypoints.every(([x, y]) => onMap(x, y)))
      );
    case 'garrison':
      return cmd.ids.length > 0 && cmd.ids.every(own) && world.structureExists(cmd.structure);
    case 'demolish':
      // GH-3031 slice 2: a breach passes only where the room takes one. It is dropped WHOLE here, on both machines, and is
      // never passed on without its `mode`: that order levels the building. A plain demolition is as before.
      return cmd.ids.length > 0 && cmd.ids.every(own) && world.structureExists(cmd.structure) &&
        (cmd.mode === undefined || world.breachAllowed?.(seat) === true);
    case 'chargeTunnel':
      return cmd.ids.length > 0 && cmd.ids.every(own) && world.tunnelExists(cmd.tunnel);
    case 'defuse':
      // GH-7 S3: devices are mission data and a versus room has no mission (the design's §2.6), so the order drops there on
      // both machines, as intel does. Elsewhere: own units, and a device that was placed.
      return !world.versus && cmd.ids.length > 0 && cmd.ids.every(own) && world.deviceExists(cmd.device);
    case 'load':
      // GH-972: every carrier a group load names is the seat's own, or the sim would send riders to a rival's hull.
      return cmd.ids.length > 0 && cmd.ids.every(own) && own(cmd.carrier) && (cmd.carriers === undefined || cmd.carriers.every(own));
    case 'enterTunnel':
      // GH-681 (T-R4): the Sarim seat's verb, on a route its own side owns. The
      // KDF seat's tunnel verb is `chargeTunnel`. The sim refuses the same
      // order on its own terms too (owner, foot, capacity); this check makes a
      // tampered one vanish identically on both machines before the queue.
      return (
        cmd.ids.length > 0 && cmd.ids.every(own) && world.factionOfSeat(seat) === 'sarim' &&
        world.tunnelExists(cmd.tunnel) && world.tunnelOwner(cmd.tunnel) === side
      );
    case 'vent':
      // A KDF seat can never have a buried unit; the faction check keeps the
      // rule symmetrical with `enterTunnel` rather than resting on that proof.
      return cmd.ids.length > 0 && cmd.ids.every(own) && world.factionOfSeat(seat) === 'sarim';
    case 'attack': {
      // The target must exist and be the OTHER side's: an order to fire on
      // your own unit, or on an id that is nothing, vanishes on both machines.
      const theirs = world.sideOfEntity(cmd.target);
      return cmd.ids.length > 0 && cmd.ids.every(own) && theirs !== undefined && theirs !== side;
    }
    case 'rescue':
      // GH-707: own medics only, and a target that exists. Outside versus the target may be of ANY side:
      // rescuing your own, a civilian or an enemy wounded are all orders (Conduct pays for the last two).
      // In a versus room it must be the seat's OWN side's (the lead, 30 Oct 2026): carrying an enemy's man
      // off the field is not a rescue a room has a rule for. Whether he is down and known is the sim's.
      return cmd.ids.length > 0 && cmd.ids.every(own) && world.sideOfEntity(cmd.target) !== undefined
        && (!world.versus || world.sideOfEntity(cmd.target) === side);
    case 'tend':
      // GH-1946: own medics, and a target that exists on the seat's OWN side: tending a squad is healing it, and a medic does not heal the enemy. Whether it
      // is damaged, foot and in reach is the sim's. CLOSED in every versus room (the medic design, D11) until the 54-cell fairness read: the receiver drops
      // it on both machines, and the room's roster carries no tend job either (`match-world.ts`), so the two cannot disagree.
      return !world.versus && cmd.ids.length > 0 && cmd.ids.every(own) && world.sideOfEntity(cmd.target) === side;
    case 'repair':
      // GH-10 S3: own repairers, and a hull that exists on the seat's OWN side: the sim repairs only its own side's vehicles. Whether
      // the hull is a damaged ground vehicle in reach is the sim's. CLOSED in every versus room (the repair design, D9) until a versus
      // probe: the receiver drops it on both machines, and the room's roster carries no `repair` block either (`withoutRepair`), so the
      // two cannot disagree.
      return !world.versus && cmd.ids.length > 0 && cmd.ids.every(own) && world.sideOfEntity(cmd.target) === side;
    case 'callStrike':
      return !world.versus && own(cmd.caller) && onMap(cmd.x, cmd.y);
    case 'rally': case 'digIn':
      // GH-298 (officers S5): officers stay out of versus (the build plan, section 5), so every room drops their orders
      // on both machines; outside a room the officer must be the seat's own.
      return !world.versus && own(cmd.officer);
    case 'assaultOrder':
      return !world.versus && own(cmd.officer) && cmd.squads.length > 0 && cmd.squads.every(own);
    case 'reveal':
      return !world.versus && cmd.side === side && onMap(cmd.x, cmd.y);
    case 'build': case 'cancelBuild': case 'clearRally':
      // N3 Task 4: production runs wherever a runtime prices it -- single-player
      // and an economy room -- and always on the seat's OWN side: a forged
      // `side` vanishes here on both machines.
      return (!world.versus || world.economy) && cmd.side === side;
    case 'setRally':
      return (!world.versus || world.economy) && cmd.side === side && onMap(cmd.x, cmd.y);
    case 'support': case 'priorityCall': // GH-298 (officers S6): officers stay out of versus, as fire support does
      return !world.versus && cmd.side === side && onMap(cmd.x, cmd.y);
    case 'construct': case 'cancelConstruct':
      // The sim's own field-works orders never come from a client (`cleanCommand`
      // refuses them): a client asks with `raiseWorks`/`cancelWorks`, below.
      return false;
    case 'raiseWorks':
      // Field works (GH-277) are priced only by the mission runtime, like `build`, so they drop
      // in versus -- except in a field-works room, whose works-only runtime prices them for each
      // side (the lead, 18 Nov 2026). Builders, when named, must be the seat's own.
      return (!world.versus || world.fieldWorks === true) && cmd.side === side && cmd.ids.every(own);
    case 'cancelWorks':
      // The site must be the seat's own as well: the runtime refuses another side's (`canCancelWorks`).
      return (!world.versus || world.fieldWorks === true) && cmd.side === side;
    case 'setupReady':
      // GH-976 v2: a set-up room's own side. Whether the bell has rung is the sim's (a late Ready is a no-op there).
      return world.setupRoom && cmd.side === side;
    case 'fortify':
      // The slot is one of the kit's three and (x, y) an integer tile on the map (tiles, not Q16.16); the region, the ban and
      // the allowance are `Sim.fortifyReason`'s.
      return world.setupRoom && cmd.side === side && Number.isInteger(cmd.kit) && cmd.kit >= 0 && cmd.kit <= 2 && onTile(cmd.x, cmd.y);
    case 'unfortify':
      return world.setupRoom && cmd.side === side && onTile(cmd.x, cmd.y);
  }
}

export function applyFrame(
  frame: Frame,
  sink: { queueCommand(cmd: Command): void },
  world: SeatWorld
): { queued: number; dropped: number } {
  let queued = 0;
  let dropped = 0;
  for (const s of canonicalOrder(frame.cmds)) {
    if (validateCommand(s.cmd, s.seat, world)) {
      sink.queueCommand(s.cmd);
      queued++;
    } else {
      dropped++;
    }
  }
  return { queued, dropped };
}
