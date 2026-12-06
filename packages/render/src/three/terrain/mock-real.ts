/**
 * mock/gh2049-real -- THROWAWAY, NEVER MERGE (GH-2049 look 1 round 1, spec PR 2095 section 6).
 *
 * Sandbox-only flags that swap chosen decor and prop GLBs for local Meshy-made files and draw them
 * through the textured-decor path (`decor-textured-mesh.ts`, one InstancedMesh per key), bypassing the
 * palette ramp and the prop batch:
 *
 *   &realdecor=<family or family_variant>:<url>,...   e.g. rock:/@fs/Users/me/r1/rock.glb,cedar_0:/@fs/...
 *   &realprops=<prop kind>:<url>,...                   e.g. jersey_barrier:/@fs/Users/me/r1/jersey.glb
 *
 * A bare family replaces every variant of it (the LOD1 twin is left alone). The shooter routes by theme:
 * the green maps get the basalt files, the others the limestone ones. Nothing here is read outside
 * the sandbox (`?sandbox=` or its `/free-play/<map>` path), so a mission boots exactly as on dev. Never commit Meshy output.
 */

export interface MockReal {
  readonly decor: ReadonlyMap<string, string>;
  readonly props: ReadonlyMap<string, string>;
}

function parseList(raw: string | null): Map<string, string> {
  const out = new Map<string, string>();
  if (raw === null || raw === '') return out;
  for (const entry of raw.split(',')) {
    const cut = entry.indexOf(':');
    if (cut <= 0) continue;
    out.set(entry.slice(0, cut), entry.slice(cut + 1));
  }
  return out;
}

let cached: MockReal | null = null;

export function mockReal(): MockReal {
  if (cached !== null) return cached;
  const empty: MockReal = { decor: new Map(), props: new Map() };
  if (typeof window === 'undefined' || typeof window.location === 'undefined') return empty;
  const q = new URLSearchParams(window.location.search);
  // `?sandbox=<map>` is redirected onto `/free-play/<map>` (flags kept), so either form counts.
  if (!q.has('sandbox') && !window.location.pathname.startsWith('/free-play/')) return empty;
  cached = { decor: parseList(q.get('realdecor')), props: parseList(q.get('realprops')) };
  if (cached.decor.size + cached.props.size > 0) {
    console.info(`mock/gh2049-real: realdecor ${[...cached.decor.keys()].join(',')} realprops ${[...cached.props.keys()].join(',')}`);
  }
  return cached;
}

/** Keys (`<family>_<variant>`, or `<prop kind>_0`) the mock has made textured. Read by `isTexturedDecorKey`. */
export const MOCK_REAL_KEYS = new Set<string>();

/** The override URL for one decor GLB key, or null. */
export function realDecorUrl(key: string, family: string): string | null {
  if (key.endsWith('_lod1')) return null;
  const m = mockReal();
  return m.decor.get(key) ?? m.decor.get(family) ?? null;
}
