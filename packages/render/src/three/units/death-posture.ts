/**
 * Which death a team plays, by whether its weapon was set up (GH-3095 part 4).
 *
 * A crew-served team's file may say, in its scene extras:
 *   `rl_death_by_posture = { "deployed": ["fall","wreck"], "carried": ["fallAlt","wreckAlt"], "standing": ["at_fire_spike"] }`
 * A crew killed down at its weapon plays `deployed`, one killed on its feet `carried`; `standing` names the bones that stay where they
 * stand while a ragdoll takes the men. Only for a file with a `kneel` clip: that is the clip the depth is drawn with. A crew without one
 * (the NLOS team) shows its weapon set up at depth 0, so depth would pick the wrong death for it, and the two pairs are refused. A file
 * that says nothing keeps the pick by entity id (`pickDeathClips`). A crew pinned on the move huddles with the weapon still in its
 * hands, at depth 0: it dies `carried` too. Presentation only.
 */
import type * as THREE from 'three';
import { pickDeathClips, type DeathClipPick } from './mesh-anim';
import type { ClipName } from '../../sheet';

export interface DeathByPosture {
  readonly deployed?: DeathClipPick;
  readonly carried?: DeathClipPick;
  /** Bones no ragdoll moves, by name, unless the death is the `carried` one: a launcher in a man's hands falls with him. */
  readonly standing: readonly string[];
}

/** Down at least half way (`ThreeRenderer.unitDepth`, 0 standing to 1 down) counts as set up. */
export const DEPLOYED_DEPTH = 0.5;

const PAIRS: readonly DeathClipPick[] = [
  { fall: 'fall', wreck: 'wreck' },
  { fall: 'fallAlt', wreck: 'wreckAlt' },
];

/** `rl_death_by_posture`, validated against the file's own clips and bones: a bad entry is dropped with the file named. */
export function parseDeathPostureExtras(
  raw: unknown, clips: { has(name: ClipName): boolean }, root: THREE.Object3D, label: string
): DeathByPosture | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    console.warn(`mesh-unit: ${label} declares a malformed rl_death_by_posture -- ignored`);
    return undefined;
  }
  const said = raw as Record<string, unknown>;
  const pairOf = (key: 'deployed' | 'carried'): DeathClipPick | undefined => {
    const v = said[key];
    if (v === undefined) return undefined;
    const pair = Array.isArray(v) && v.length === 2 ? PAIRS.find((p) => p.fall === v[0] && p.wreck === v[1]) : undefined;
    if (pair && clips.has(pair.fall) && clips.has(pair.wreck) && clips.has('kneel')) return pair;
    console.warn(`mesh-unit: ${label} declares rl_death_by_posture."${key}" as ${JSON.stringify(v)}, not a fall and its wreck in a file that kneels -- ignored`);
    return undefined;
  };
  const deployed = pairOf('deployed');
  const carried = pairOf('carried');
  const names = Array.isArray(said.standing) ? said.standing : said.standing === undefined ? [] : [said.standing];
  const standing = names.filter((n): n is string => {
    const node = typeof n === 'string' ? root.getObjectByName(n) : undefined;
    if (node && (node as THREE.Bone).isBone) return true;
    console.warn(`mesh-unit: ${label} declares rl_death_by_posture.standing ${JSON.stringify(n)}, not a bone in the file -- ignored`);
    return false;
  });
  if (standing.length > 0 && !carried && clips.has('kneel')) {
    console.warn(`mesh-unit: ${label} declares rl_death_by_posture.standing with no "carried" pair -- a crew killed on the move would leave ${standing.join(', ')} hanging`);
  }
  if (standing.length > 0 && carried && !deployed) {
    console.warn(`mesh-unit: ${label} declares rl_death_by_posture.standing with no "deployed" pair -- a crew killed at its weapon may still drop it`);
  }
  if (deployed && carried && deployed.fall === carried.fall) {
    console.warn(`mesh-unit: ${label} declares the same pair as rl_death_by_posture."deployed" and "carried" -- a weapon that is set up would drop too`);
  }
  if (!deployed && !carried && standing.length === 0) return undefined;
  return { ...(deployed && { deployed }), ...(carried && { carried }), standing };
}

/** The bones that stay where they are while a ragdoll plays the death `pick`. */
export function standingBonesOf(says: DeathByPosture | undefined, pick: DeathClipPick): readonly string[] {
  return says === undefined || says.carried?.fall === pick.fall ? [] : says.standing;
}

/** The same bones in the hands of a man killed carrying the weapon: it leaves him and falls beside him, as a rifle does. */
export function droppedBonesOf(says: DeathByPosture | undefined, pick: DeathClipPick): readonly string[] {
  return says?.carried?.fall === pick.fall ? says.standing : [];
}

/** The fall and the corpse of one death. `depth` is how far down the team was when it was killed;
 *  null, which the renderer never passes, is a caller that cannot know. */
export function deathPickFor(
  entityId: number, available: ReadonlySet<ClipName>, says: DeathByPosture | undefined, depth: number | null
): DeathClipPick {
  const own = depth === null ? undefined : depth >= DEPLOYED_DEPTH ? says?.deployed : says?.carried;
  return own ?? pickDeathClips(entityId, available);
}
