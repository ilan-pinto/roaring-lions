// GH-2358: the SPAWN-ORDER ARM, an opt-in and default-OFF instrument for `lane-probe.ts` (report-only).
//
// `versusSpawns` (packages/app/src/net/versus-force.ts) places the FRIENDLY end's force first, so on every probe world
// the west seat holds entity ids 0..n-1 and the east seat n..2n-1. Any tie that the sim breaks by entity index (target
// selection, movement, who fires first in a tick) therefore goes west. This arm spawns the HOSTILE end's force first and
// nothing else: the same placements, offsets, facings, layout call, anchors and sides, in the same order WITHIN each force.
// The ONLY difference is which end draws ids 0..n-1.
//
// RNG: the sim keys a stream on the entity id (`Rng`: state[i] seeded from (seed, i)). Swapping ids therefore hands each
// unit the stream of its new id; that is what "spawned first" means to the sim and the arm does not re-key it (re-keying
// would need a sim change and would be a different experiment). The streams are iid, so the arm moves who holds the low
// ids and, per unit, which iid stream it draws; across fresh seeds the second effect averages out.
//
// This file is a copy of the spawn body of `versusSpawns` with the two placement loops in the other order; it lives here
// because the real one is in app code and `versus-probe.ts` is not to be touched. `spawn-order.test.ts` pins the copy
// against `versusSpawns` (same positions, facings, types; ids swapped).
import type { Faction, SpawnEnd } from '@lions/net';
import type { Sim } from '@lions/sim';
import type { SandboxAnchors } from '../../../packages/app/src/sandbox-anchors';
import { hostileFacing } from '../../../packages/app/src/sandbox-facing';
import { placeOnOpen } from '../../../packages/app/src/sandbox-place';
import { frontOf, layOutForce } from '../../../packages/app/src/start-force-layout';
import { versusForceOf, versusSpawns, type VersusForce, type Withhold } from '../../../packages/app/src/net/versus-force';

export type SpawnOrder = 'normal' | 'swapped';

/** `versusSpawns`, with the hostile end's force placed BEFORE the friendly end's. */
export function versusSpawnsHostileFirst(
  sim: Sim,
  typeOf: Map<string, number>,
  anchors: SandboxAnchors,
  factions: readonly [Faction, Faction] = ['kdf', 'kdf'],
  ends: readonly [SpawnEnd, SpawnEnd] = ['friendly', 'hostile'],
  withhold: readonly [Withhold | undefined, Withhold | undefined] = [undefined, undefined],
  reserved?: ReadonlySet<number> | null,
): VersusForce {
  if (ends[0] === ends[1]) throw new Error(`versusSpawnsHostileFirst: the two sides need two ends, got ${ends[0]} twice`);
  const atFriendly: 0 | 1 = ends[0] === 'friendly' ? 0 : 1;
  const atHostile: 0 | 1 = atFriendly === 0 ? 1 : 0;
  const placeF = placeOnOpen(sim, typeOf);
  const placeH = placeOnOpen(sim, typeOf);
  const [ax, ay] = anchors.friendly;
  const [bx, by] = anchors.hostile;
  const faceA = hostileFacing(bx, by, ax, ay);
  const faceB = hostileFacing(ax, ay, bx, by);
  const bySide: [number[], number[]] = [[], []];
  for (const [id, dx, dy] of versusForceOf(factions[atHostile], withhold[atHostile], anchors)) bySide[atHostile].push(placeH(id, atHostile, bx - dx, by - dy, faceB));
  for (const [id, dx, dy] of versusForceOf(factions[atFriendly], withhold[atFriendly], anchors)) bySide[atFriendly].push(placeF(id, atFriendly, ax + dx, ay + dy, faceA));
  if (reserved !== null) {
    layOutForce(sim, bySide[atFriendly], anchors.fronts?.friendly ?? frontOf(anchors.friendly, anchors.hostile), reserved);
    layOutForce(sim, bySide[atHostile], anchors.fronts?.hostile ?? frontOf(anchors.hostile, anchors.friendly), reserved);
  }
  return { bySide };
}

/** The one dispatch: `normal` IS `versusSpawns` (the very call, so flag off is a no-op by construction). */
export function spawnForce(order: SpawnOrder, sim: Sim, typeOf: Map<string, number>, anchors: SandboxAnchors, factions?: readonly [Faction, Faction], ends?: readonly [SpawnEnd, SpawnEnd], withhold?: readonly [Withhold | undefined, Withhold | undefined], reserved?: ReadonlySet<number> | null): VersusForce {
  return order === 'swapped' ? versusSpawnsHostileFirst(sim, typeOf, anchors, factions, ends, withhold, reserved) : versusSpawns(sim, typeOf, anchors, factions, ends, withhold, reserved);
}
