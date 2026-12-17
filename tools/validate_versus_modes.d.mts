// Types for validate_versus_modes.mjs, so tools/src/validate_versus_modes.test.ts typechecks.
export declare const WIN_MODES: string[];
export declare const MODE_CAMP_REACH: number;
export declare const OFFERED_MAPS: string[];
export declare function versusModeFailures(
  files: { file: string; doc: unknown }[],
  mapsById: Map<string, unknown>,
): string[];
export declare const SETUP_KIT: Record<string, number>;
export declare const SETUP_SECONDS: number;
export declare const SETUP_BAND_TILES_48: number;
export declare const SETUP_BAND_TILES_LARGE: number;
export declare const FOOT_OPEN: Set<string>;
export declare function wheeledBarrierSymbols(types: Record<string, { symbol: string; barrier?: { blocks?: string } }>): string[];
export declare function setupRegion(
  map: { width: number; height: number },
  anchors: { friendly: readonly number[]; hostile: readonly number[] },
  band: number,
): number[];
export declare function footPathTo(
  map: { width: number; height: number; rows: string[] },
  from: readonly number[],
  rect: readonly number[],
): number;
export declare const FLAG_SIZE: number;
export declare const FLAG_EDGE_TILES: number;
export declare const FLAG_OWN_PATH_MIN: number;
export declare const FLAG_OWN_PATH_MAX: number;
export declare const FLAG_ENEMY_PATH_MIN_48: number;
export declare const FLAG_ENEMY_PATH_MIN_LARGE: number;
export declare const FLAG_ENEMY_REGION_TILES: number;
export declare const FLAG_APRON_TILES: number;
