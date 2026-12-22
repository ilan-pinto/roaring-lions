// Types for validate_devices.mjs, so tools/src/validate_devices.test.ts typechecks.
export declare const MAX_DEVICES: number;
export declare const DEFUSE_REACH_TILES: number;
export declare const TICKS_PER_SECOND: number;
export declare const DEFUSE_MARGIN_TILES: number;
export declare const DEVICE_CLEARANCE_TILES: number;
export declare function garrisonDoors(mission: unknown, map: unknown, structureTypes: unknown): Set<string>;
export declare function deviceTypeFailures(
  catalogue: unknown,
  units: Iterable<unknown>,
  munitionClasses: ReadonlySet<string>,
  file: string
): string[];
export declare function deviceFailures(
  mission: unknown,
  map: unknown,
  structureTypes: unknown,
  deviceTypes: unknown,
  unitsById: ReadonlyMap<string, unknown>,
  file: string
): string[];
