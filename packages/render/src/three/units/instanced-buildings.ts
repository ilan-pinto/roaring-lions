/**
 * GH-2030: the clone-drawn building types that draw INSTANCED, as the compound wall has since GH-974.
 *
 * An explicit list, never `!perTile`: a type joins it only when it clears every condition below, and
 * `tools/src/instanced_buildings.test.ts` pins that against the shipped GLBs and the catalogue, so a type added to
 * the catalogue stays a clone until someone puts it here on purpose.
 *
 *   - its standing and wreck GLBs have every mesh at the root's own frame (`instanceableTemplate`): an instance is the
 *     root matrix alone, so a part off that frame would shear its lighting under the non-uniform fit;
 *   - it has no `construction` mesh (a part-built work is cut by a per-clone clip plane) and no `gate` block (a gate's
 *     two leaves swing on their own clone, `GateArtLayer`);
 *   - it is not `per_tile` (those are already instanced by `ThreeRenderer.perTileInstanced`).
 *
 * What an instance cannot carry is a PER-OBJECT material hook: the roof cutaway's cut material (GH-1225) and a hole
 * cut into a wall (GH-1197 P4). A building that needs one is PROMOTED to a clone for as long as it needs it
 * (`ThreeRenderer.promoteToClone`): a hole is world state and keeps it for good, a cutaway is transient and drops
 * back to an instance when released (`demoteToInstance`).
 *
 * Presentation only: nothing here reads or writes sim state.
 */

/** The standing types drawn instanced. Pinned against the catalogue and the GLBs by `tools/src/instanced_buildings.test.ts`. */
export const INSTANCED_BUILDING_TYPES: ReadonlySet<string> = new Set([
  'shanty',
  'house',
  'warehouse',
  'apartment',
  'clinic',
  'concrete',
  'hall',
  'camp',
  'relay',
  'pump_house',
]);

/** Is `typeId` one of the clone-drawn types that draws instanced (when its template can)? */
export function isInstancedBuildingType(typeId: string): boolean {
  return INSTANCED_BUILDING_TYPES.has(typeId);
}
