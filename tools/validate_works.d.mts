// Types for validate_works.mjs, so tools/src/validate_works.test.ts typechecks.
export declare function buildableOwnerFailures(catalogue: unknown, file: string): string[];
export declare function fieldWorksKeyFailures(mission: unknown, catalogue: unknown, file: string): string[];
export declare function fieldWorksCarrierReport(
  mission: unknown,
  unitsById: Map<string, { abilities?: string[] }>,
  file: string
): { failures: string[]; warnings: string[] };
export declare function bladeWorksCarrierReport(
  mission: unknown,
  catalogue: unknown,
  unitsById: Map<string, { abilities?: string[]; demolition_method?: string }>,
  file: string
): { failures: string[]; warnings: string[] };
export declare function tunnelSensorFailures(mission: unknown, catalogue: unknown, file: string): string[];
export declare function worksSymbolFailures(
  catalogue: unknown,
  maps: { file: string; rows: string[] }[],
  terrainSymbols: Set<string>
): string[];
export declare function productionTypeFailures(catalogue: unknown, kdfRoles: ReadonlySet<string>, file: string): string[];
export declare function productionPlacementFailures(mission: unknown, catalogue: unknown, file: string): string[];
export declare function productionWorksCount(mission: unknown, catalogue: unknown): number;
// GH-73 (B3): barriers as works.
export declare const MAX_RUN_TILE_ALLOWANCE: number;
export declare const MAX_WORK_ALLOWANCE: number;
export declare const MISSION_STRUCTURE_BUDGET: number;
export declare const MAP_STRUCTURE_CEILING: number;
export declare const MAP_STRUCTURE_CEILING_EXEMPT: Readonly<Record<string, number>>;
export declare const FOOTHOLD_ONLY_WORKS: readonly string[];
export declare function authoredStructureCount(map: unknown, catalogue: unknown): number;
export declare function fieldWorksAllowanceFailures(mission: unknown, catalogue: unknown, file: string): string[];
export declare function structureBudgetFailures(mission: unknown, map: unknown, catalogue: unknown, file: string): string[];
export declare function mapStructureCeilingFailures(
  map: unknown,
  catalogue: unknown,
  file: string,
  exempt?: Readonly<Record<string, number>>
): string[];
export declare function footholdOnlyFailures(mission: unknown, file: string): string[];
