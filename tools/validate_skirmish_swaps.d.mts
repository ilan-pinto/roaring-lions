// Types for validate_skirmish_swaps.mjs, so its test typechecks (GH-3349).
export declare function isStoreSpecial(u: unknown): boolean;
export declare function skirmishSwapFailures(
  swaps: { file: string; doc: unknown },
  unitsById: Map<string, { faction?: string; unlock?: Record<string, unknown> }>,
  placedKdf: string[] | null | undefined,
): string[];
