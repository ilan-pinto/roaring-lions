// Types for validate_structure_size.mjs, so tools/src/validate_structure_size.test.ts typechecks.
export declare const DEFAULT_STRUCTURE_SIZE: readonly [number, number];
export declare function structureSize(placed: { size?: readonly number[] }): readonly number[];
export declare function placedSymbolAt(
  tile: readonly number[],
  mission: unknown,
  catalogue: { types: Record<string, { symbol: string } | undefined> }
): string | undefined;
export declare function standableTiles(
  rect: readonly number[],
  mission: unknown,
  map: unknown,
  structureSymbols: { has(symbol: string): boolean }
): number;
