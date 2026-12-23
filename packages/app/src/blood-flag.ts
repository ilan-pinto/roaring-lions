/**
 * `&blood=1|2` -- GH-3103 MOCK (never merges): blood and injuries on fallen and wounded soldiers of both sides, never civilians
 * (`RendererOptions.blood`, `three/units/blood.ts`). 1 is strong, 2 stronger. Absent, `0`, `off` and anything else is NONE: nothing is
 * installed, drawn or stamped. Sandbox-only like `&tod=`; presentation only, so no score or outcome can depend on it.
 */
export type BloodFlag = 0 | 1 | 2;

export function bloodOf(params: URLSearchParams): BloodFlag {
  const raw = params.get('blood');
  if (raw === '1' || raw === 'on' || raw === 'true' || raw === '') return 1;
  if (raw === '2') return 2;
  return 0;
}
