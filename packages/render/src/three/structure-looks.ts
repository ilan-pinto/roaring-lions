/**
 * GH-3002: how a structure TYPE looks where it is not a building. `data/structure-looks.json`
 * (`structure_looks.schema.json`), presentation only: the sim never reads it, so it is outside the sim epoch.
 * A type with no entry keeps the building's collapse. Set by the type, never by a map.
 */
import table from '../../../../data/structure-looks.json';

const TYPES: Readonly<Record<string, { readonly collapse: string } | undefined>> = table.types;

/** `collapse: "none"`: cut, not blown. No chunks, dust, flash, light, shake, hit-stop or rubble mark. */
export function collapsesWithoutDebris(typeId: string): boolean {
  return TYPES[typeId]?.collapse === 'none';
}
