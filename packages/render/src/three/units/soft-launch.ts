/**
 * GH-3095 (the lead, 23 Dec 2026, on the launch pictures): the flash of a missile launch and its two launch lights go to 0.3 of their
 * strength for the NLOS, Spike and Kornet teams, so the moment of the shot shows the team and not a white ball. Every other launcher
 * keeps the emitters as authored. It is a rule by team, not an edit of `fire_missile.json` and `rpg_backblast.json`, because the RPG,
 * recoilless and other teams share those files.
 */
import type { FlashLightSpec } from '../flash-light';
import type { ParticleSpec } from '../../vfx/emitters';

export const SOFT_LAUNCH = 0.3;

const SOFT_LAUNCH_TEAMS: ReadonlySet<string> = new Set(['at_nlos_team', 'at_team', 'atgm_cell']);

export function launchStrength(typeId: string): number {
  return SOFT_LAUNCH_TEAMS.has(typeId) ? SOFT_LAUNCH : 1;
}

/** `layer` with its size at `strength`, if it is the launch's hot core (additive); the smoke and the dust are not the flash. */
export function launchLayer(layer: ParticleSpec, strength: number): ParticleSpec {
  if (strength === 1 || layer.additive !== true || layer.size_px === undefined) return layer;
  const px = layer.size_px;
  return { ...layer, size_px: typeof px === 'number' ? px * strength : [px[0] * strength, px[1] * strength] };
}

/** A tube with less of its axis along the ground than this blows into the ground under it, not out behind the team. */
export const STEEP_TUBE = 0.5;

/**
 * GH-3095 (tech-artist review): how a layer thrown out of a tube's rear leaves it, for a tube with `level` of its axis along the
 * ground. A level tube blows a jet as authored. Under a steep one (the NLOS team's, 76 degrees up) the smoke hits the ground and
 * spreads all round at its own speed: slowed to the axis's share it stood in front of the launcher and hid it for 0.4 s. The flame
 * (additive) stays a short jet at the base.
 */
export function exhaustOf(layer: ParticleSpec, level: number): { layer: ParticleSpec; speed: number } {
  return level < STEEP_TUBE && layer.additive !== true ? { layer: { ...layer, cone_deg: 360 }, speed: 1 } : { layer, speed: level };
}

export function launchLight<T extends FlashLightSpec>(light: T, strength: number): T {
  return strength === 1 ? light : { ...light, intensity: (light.intensity ?? 0) * strength };
}
