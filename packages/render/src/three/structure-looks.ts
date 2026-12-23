/**
 * GH-3002: how a structure TYPE looks where it is not a building. `data/structure-looks.json`
 * (`structure_looks.schema.json`), presentation only: the sim never reads it, so it is outside the sim epoch.
 * A type with no entry keeps the building's collapse, fire and hit. Set by the type, never by a map.
 */
import table from '../../../../data/structure-looks.json';

export type BarrierDust = 'pale' | 'soil' | 'soil_and_pale';

/** What a heavy direct hit that does not kill it throws. */
export interface BarrierHit {
  readonly lumps: number;
  readonly clods: number;
  readonly far_share: number;
  readonly dust: BarrierDust;
}

/** What flies when it is broken. */
export interface BarrierFall {
  readonly lumps: number;
  readonly clods: number;
  readonly throw_tiles: number;
  readonly apex_tiles: number;
  readonly dust: BarrierDust;
  readonly billows: number;
}

interface StructureLook {
  readonly collapse?: string;
  readonly burns?: boolean;
  readonly hit?: 'none' | BarrierHit;
  readonly fall?: BarrierFall;
}

const TYPES = table.types as unknown as Readonly<Record<string, StructureLook | undefined>>;

/** `collapse: "none"`: cut, not blown. No chunks, dust, flash, light, shake, hit-stop or rubble mark. */
export function collapsesWithoutDebris(typeId: string): boolean {
  return TYPES[typeId]?.collapse === 'none';
}

/** `collapse: "break"`: what flies instead of the building's collapse, or undefined. */
export function barrierFall(typeId: string): BarrierFall | undefined {
  const look = TYPES[typeId];
  return look?.collapse === 'break' ? look.fall : undefined;
}

/** A cut or broken type raises no shroud for its wreck to grow out of: the wreck stands at full size at once, so it
 *  is loaded with the standing mesh. */
export function wreckStandsAtOnce(typeId: string): boolean {
  return collapsesWithoutDebris(typeId) || barrierFall(typeId) !== undefined;
}

/** What a hit on this type draws where it is not a building's: 'none', the barrier's own, or undefined (a building's). */
export function structureHitLook(typeId: string): 'none' | BarrierHit | undefined {
  return TYPES[typeId]?.hit;
}

/** Whether a worn-down structure of this type catches fire (`burns: false` for a barrier). */
export function structureBurns(typeId: string): boolean {
  return TYPES[typeId]?.burns !== false;
}
