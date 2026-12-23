/**
 * GH-3002: how a structure TYPE looks where it is not a building. `data/structure-looks.json`
 * (`structure_looks.schema.json`), presentation only: the sim never reads it, so it is outside the sim epoch.
 * A type with no entry keeps the building's collapse. Set by the type, never by a map.
 */
import table from '../../../../data/structure-looks.json';

const TYPES: Readonly<Record<string, { readonly collapse?: string; readonly burns?: boolean } | undefined>> = table.types;

/** `collapse: "none"`: cut, not blown. No chunks, dust, flash, light, shake, hit-stop or rubble mark, and no grow-in:
 *  with no dust to hide behind, the wreck stands at full size at once, so it is loaded with the standing mesh. */
export function collapsesWithoutDebris(typeId: string): boolean {
  return TYPES[typeId]?.collapse === 'none';
}

/** Whether a worn-down structure of this type catches fire (`burns: false` for steel wire). */
export function structureBurns(typeId: string): boolean {
  return TYPES[typeId]?.burns !== false;
}
