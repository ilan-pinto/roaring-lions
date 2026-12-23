// What happened, where and when -- kept by the app for the after-action report
// (GH-417, ruling L-6). The sim already says everything this needs on its way
// out (`MissionEvent`s, `SimEvent`s); this only remembers it, with the one
// thing the events do not carry: WHERE, read off sim state at the tick the
// event arrived (invariant 4: read, never written).
//
// Pure: a log value and functions that add to it, so the report's rules are
// proved without a battlefield. `main.ts` feeds it from the loop that already
// handles every event; nothing else writes it.

import type { KillCause } from './kill-cause';
import { classifyReason } from './ui/conduct-invoice';

export interface LoggedLoss {
  tick: number;
  entity: number;
  type: string;
  /** The roster name, when the body had one. */
  name?: string;
  x: number;
  y: number;
  /** Why it died (GH-1380), read from the events of the tick it fell; absent when the world kept no tracker. */
  cause?: KillCause;
}

export interface LoggedDeduction {
  tick: number;
  reason: string;
  penalty: number;
  /** Where, when the reason names a zone (fire into protected ground). A
   *  civilian casualty or a razed structure says no place, and gets no pin. */
  x?: number;
  y?: number;
}

export interface LoggedObjective {
  tick: number;
  id: string;
  status: 'complete' | 'failed';
}

export interface MissionLog {
  losses: LoggedLoss[];
  deductions: LoggedDeduction[];
  objectives: LoggedObjective[];
  /** Hostile units killed, by anyone. */
  kills: number;
  /** GH-707 P2: wounded men our side evacuated (`woundEvacuated`, judged by the evacuated man's own side).
   *  Absent until the first one, so a world without wound content logs exactly what it did. */
  evacuated?: number;
}

export function newMissionLog(): MissionLog {
  return { losses: [], deductions: [], objectives: [], kills: 0 };
}

export interface LogContext {
  /** The TILE a unit stands on (sim positions are tile centres: floor them). */
  positionOf(entity: number): { x: number; y: number };
  /** The roster entry a player unit was spawned from, if any. */
  rosterOf(entity: number): { name?: string } | undefined;
  /** The cause the tracker derived for this entity's `destroyed` (GH-1380), if any. */
  causeOf?(entity: number): KillCause | undefined;
  /** A zone's rect `[x, y, w, h]`, if the map declares it. */
  zone(id: string): readonly number[] | undefined;
  /** The type id of the officer who was sent in, if any. */
  officer?: string;
}

/** One `MissionEvent`, remembered if the report needs it. */
export function logMissionEvent(
  log: MissionLog,
  ev:
    | { kind: 'unitLost'; tick: number; entity: number; unit: string }
    | { kind: 'roe'; tick: number; penalty: number; reason: string }
    | { kind: 'objective'; tick: number; id: string; status: string }
    | { kind: string; tick: number },
  ctx: LogContext
): void {
  if (ev.kind === 'unitLost' && 'entity' in ev && 'unit' in ev) {
    // GH-2847: an officer is wounded, never lost: the report has a line of its own for him (`OfficerReport`).
    if (ev.unit === ctx.officer) return;
    const p = ctx.positionOf(ev.entity);
    const r = ctx.rosterOf(ev.entity);
    const cause = ctx.causeOf?.(ev.entity);
    log.losses.push({
      tick: ev.tick,
      entity: ev.entity,
      type: ev.unit,
      ...(r?.name !== undefined ? { name: r.name } : {}),
      x: p.x,
      y: p.y,
      ...(cause !== undefined ? { cause } : {}),
    });
  } else if (ev.kind === 'roe' && 'reason' in ev && 'penalty' in ev) {
    // Only fire INTO protected ground names a zone; a destroyed structure's
    // `place` is a structure TYPE id, which must never be looked up as a zone.
    const r = classifyReason(ev.reason);
    const z = (r.cause === 'struck' || r.cause === 'strike') && r.place !== undefined ? ctx.zone(r.place) : undefined;
    const at = z && z.length >= 4 ? { x: z[0] + z[2] / 2 - 0.5, y: z[1] + z[3] / 2 - 0.5 } : {};
    log.deductions.push({ tick: ev.tick, reason: ev.reason, penalty: ev.penalty, ...at });
  } else if (ev.kind === 'objective' && 'status' in ev && (ev.status === 'complete' || ev.status === 'failed')) {
    log.objectives.push({ tick: ev.tick, id: ev.id, status: ev.status });
  }
}

/** One `SimEvent` `destroyed`: counts a hostile kill. */
export function logDestroyed(log: MissionLog, side: number): void {
  if (side === 1) log.kills++;
}

/** GH-707 P2: one SimEvent `woundEvacuated`. `entitySide` is the SIDE OF THE EVACUATED MAN (spec §6:
 *  our own men only -- an enemy or civilian we carried out is Conduct, not this line). A man admitted at an aid post and discharged as evacuated arrives as
 *  a `woundEvacuated` of his own (carrier -1), so he is counted here once, when he leaves. */
export function logWoundEvacuated(log: MissionLog, entitySide: number, viewer: number): void {
  if (entitySide === viewer) log.evacuated = (log.evacuated ?? 0) + 1;
}
