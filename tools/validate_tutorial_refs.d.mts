// Types for validate_tutorial_refs.mjs, so tools/src/validate_tutorial_refs.test.ts typechecks.
export declare function tutorialPredicateRefFailures(
  tutorial: unknown,
  mission: unknown,
  unitIds: ReadonlySet<string>,
  file: string,
  zoneNames?: ReadonlySet<string>,
): string[];
