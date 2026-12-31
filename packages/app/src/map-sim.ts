/**
 * Stand a parsed map's buildings in a `Sim`, out of `bootBattlefield` (Task 2
 * of the scene-host plan) -- so a scene host that wants the same buildings a
 * mission gets can ask for them the same way, rather than keeping a second
 * copy of this loop.
 *
 * Buildings are entities, not terrain: each contiguous run of identical map
 * symbols becomes one structure with HP, a garrison and rubble. The type
 * catalogue is registered in full every time (every structure type the game
 * knows, not just the ones this map uses) so a mission that spawns a `camp`
 * mid-run -- the one building type that arrives from mission JSON rather than
 * a map symbol -- still finds a registered type index for it.
 */
import type { Sim } from '@lions/sim';
import { structures as structureCatalogue, type ParsedMap } from '@lions/data';
import { localizedStructure } from './structure-text';

/**
 * Register every structure type the game knows against `sim`, then stand one
 * structure per run the map declares. Returns the type-id -> sim type-index
 * map, keyed exactly like `structures` (`@lions/data`). `economyRoom` is true only in a versus economy
 * room (`buildMatchWorld`): it gives the camp its `versus_aid` block. `closed` is a room's own cut of a type
 * (GH-3283: `withoutSupply`, the buildings that refill missiles); a mission passes none and registers the shipped type.
 */
export function standMapStructures(
  sim: Sim,
  map: ParsedMap,
  economyRoom = false,
  closed?: <T extends object>(type: T) => T,
): ReadonlyMap<string, number> {
  const structTypeIdx = new Map<string, number>();
  for (const [id, source] of Object.entries(structureCatalogue)) {
    // GH-1406: the type's DISPLAY name goes through the structure overlay, on a copy (`structure-text.ts`); nothing the sim hashes changes.
    const spec = localizedStructure(source);
    // GH-707 (30 Oct 2026): in a versus economy room a type that declares `versus_aid` (the camp) takes it as
    // its `aid` block, so the camp is its side's drop-off for a carried wounded man. Nowhere else: a mission's
    // camp is registered exactly as before, and the type index is the same either way.
    const versusAid = (spec as { versus_aid?: unknown }).versus_aid;
    const json = economyRoom && versusAid !== undefined ? { ...spec, aid: versusAid } : spec;
    structTypeIdx.set(id, sim.addStructureType((closed === undefined ? json : closed(json)) as Parameters<typeof sim.addStructureType>[0]));
  }
  for (const b of map.structures) {
    const t = structTypeIdx.get(b.type);
    if (t === undefined) throw new Error(`map references unknown structure type ${b.type}`);
    sim.addStructure(t, b.tiles);
  }
  return structTypeIdx;
}
