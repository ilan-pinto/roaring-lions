// GH-2083: the albedo of a PALETTE part. A flat GLB ships no material: the runtime colours each node from the palette by its `rl_role`
// (`rampForRole`, `rampForVehicleRole`, `rampForBuildingRole`, `rampForDecorRole`, `rampForPropRole`), at the ramp's lit tone (`liftTone`).
// The inspector asks those same functions, so a flat asset has an albedo, a saturation and a near-black share like a baked one does (63 flat
// GLBs read none before this). Nothing here is a second palette: a role the runtime does not know throws there, and reads "unresolved" here.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rampForDecorRole } from '../../../packages/render/src/three/terrain/decor-role';
import { rampForPropRole } from '../../../packages/render/src/three/terrain/prop-role';
import { rampForBuildingRole } from '../../../packages/render/src/three/units/building-mesh-role';
import { rampForRole, type MeshFaction } from '../../../packages/render/src/three/units/mesh-role';
import { rampForVehicleRole } from '../../../packages/render/src/three/units/vehicle-mesh-role';
import { liftTone } from '../../../packages/render/src/three/world-materials';
import type { ArtClass } from './classify';
import { SRGB_TO_LINEAR, lumaLinear } from './pixels';

export interface PaletteColour {
  hex: string;
  /** Linear luminance, 0..1. */
  luma: number;
  /** HSV saturation, 0..1. */
  sat: number;
}

export function colourOfHex(hex: string): PaletteColour {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  return { hex, luma: lumaLinear(SRGB_TO_LINEAR[r], SRGB_TO_LINEAR[g], SRGB_TO_LINEAR[b]), sat: mx === 0 ? 0 : (mx - mn) / mx };
}

/** The repo root, three folders above this module: a path, not `new URL(...).pathname`, which keeps a space or a hash
 *  percent-encoded and names no directory (GH-2576). */
export function repoRootOf(metaUrl: string): string {
  return path.resolve(path.dirname(fileURLToPath(metaUrl)), '../../..');
}
const ROOT = repoRootOf(import.meta.url);
let factions: Map<string, MeshFaction> | null = null;
let wallColours: Map<string, string> | null = null;

function loadFactions(root: string): Map<string, MeshFaction> {
  if (factions) return factions;
  factions = new Map();
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { walk(p); continue; }
      if (!e.name.endsWith('.json')) continue;
      const j = JSON.parse(readFileSync(p, 'utf8')) as { id?: string; faction?: string };
      if (typeof j.id === 'string' && typeof j.faction === 'string') factions!.set(j.id, j.faction === 'kdf' ? 'kdf' : j.faction === 'civilian' ? 'civilian' : 'enemy');
    }
  };
  walk(path.join(root, 'data', 'units'));
  return factions;
}

function loadWallColours(root: string): Map<string, string> {
  if (wallColours) return wallColours;
  wallColours = new Map();
  const j = JSON.parse(readFileSync(path.join(root, 'data', 'structures.json'), 'utf8')) as { types: Record<string, { color?: string }> };
  for (const [id, t] of Object.entries(j.types)) if (typeof t.color === 'string') wallColours.set(id, t.color);
  return wallColours;
}

/** The palette colour the runtime draws a flat part of `cls` in, or null when the role is not in the runtime's vocabulary. `id` is the file's base name. */
export function paletteColour(cls: ArtClass, id: string, role: string | null, opts: { root?: string; faction?: MeshFaction } = {}): PaletteColour | null {
  const root = opts.root ?? ROOT;
  if (!role) return null;
  try {
    let ramp: readonly string[];
    switch (cls) {
      case 'infantry': ramp = rampForRole(role, opts.faction ?? loadFactions(root).get(id) ?? 'enemy'); break;
      case 'tracked_vehicle': case 'wheeled_vehicle': case 'aircraft': case 'drone': ramp = rampForVehicleRole(id, role); break;
      case 'building': case 'barrier': ramp = rampForBuildingRole(role, loadWallColours(root).get(id) ?? 'dust.1'); break;
      case 'tree': case 'rock': case 'ground_cover': ramp = rampForDecorRole(role); break;
      case 'prop': ramp = rampForPropRole(role); break;
      default: return null;
    }
    return colourOfHex(liftTone(ramp));
  } catch {
    return null;
  }
}
