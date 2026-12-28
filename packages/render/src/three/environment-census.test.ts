/**
 * GH-3301: every lit object the battlefield builds has an environment class, or a named reason it takes none. The sky is handed
 * out one material at a time (`environment.ts`), so a producer nobody wires is silently flat beside its neighbours: the garrison
 * flags, the tunnel pieces and a half-built field work were.
 *
 * The list is by PRODUCER: every file under `three/` that constructs a lit material (`made`) or loads a GLB (`loaded`), with the
 * count of places it does. A new one fails the count until it is listed here. A row that takes a receiving class also names the
 * line of `ThreeRenderer.ts` that hands its materials over; `ThreeRenderer.environment-fittings.test.ts` builds the ones GH-3301
 * added and reads the sky back off them. Node twins (`*.node.ts`) copy their legacy material and are not producers.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ENV_CLASSES, type EnvClass } from './environment-classes';

type Kind = 'made' | 'loaded';
/** `by`: the lines that hand the class's materials to the registry (empty for a class that receives nothing). */
type Row = { file: string; kind: Kind; count: number } & ({ take: EnvClass; by: readonly string[] } | { none: string });

const REBUILD = 'this.environment?.adopt(Array.isArray(mat) ? mat : [mat], envClassOfDecorMesh(o.name))';
const TEMPLATE = "this.adoptEnvironment(meshTemplateEnvMaterials(t), 'unitDielectric')";

const LIST: readonly Row[] = [
  // Flags, tunnel pieces, garrison floor slabs.
  { file: 'units/garrison-banner.ts', kind: 'made', count: 1, take: 'unitDielectric', by: ["this.adoptEnvironment([this.garrisonBanners.mesh.material as THREE.Material], 'unitDielectric')"] },
  { file: 'tunnel-props.ts', kind: 'made', count: 1, take: 'prop', by: ["this.adoptEnvironment(this.tunnelProps.envMaterials(), 'prop')"] },
  { file: 'ThreeRenderer.ts', kind: 'made', count: 1, take: 'building', by: ["this.adoptEnvironment([material], 'building')"] },

  // Units, vehicles, swarms, aircraft.
  { file: 'units/mesh-unit.ts', kind: 'loaded', count: 1, take: 'unitDielectric', by: [TEMPLATE] },
  { file: 'units/role-merge.ts', kind: 'made', count: 1, take: 'unitDielectric', by: [TEMPLATE] },
  { file: 'units/mesh-vehicle.ts', kind: 'loaded', count: 1, take: 'unitDielectric', by: ["this.adoptEnvironment(template.materials, 'unitDielectric')"] },
  { file: 'units/swarm-batch.ts', kind: 'made', count: 2, take: 'unitDielectric', by: ["this.adoptEnvironment(batch.envMaterials(), 'unitDielectric')"] },
  { file: 'units/support-aircraft.ts', kind: 'loaded', count: 1, take: 'unitDielectric', by: ["this.adoptEnvironment(this.supportAircraft.materials(), 'unitDielectric')"] },
  { file: 'units/support-aircraft.ts', kind: 'made', count: 1, none: 'the bomb in flight: an effect, gone in under a second' },

  // Buildings and field works: standing, far art, half built (the template and each site's clipped clones), wrecked.
  {
    file: 'units/mesh-building.ts',
    kind: 'loaded',
    count: 1,
    take: 'building',
    by: [
      "this.adoptEnvironment(idleTemplate.materials, 'building')",
      "this.adoptEnvironment(cloneLod1.materials, 'building')",
      "this.adoptEnvironment(template.materials, 'building')",
      "this.adoptEnvironment(clip.materials, 'building')",
      "this.adoptEnvironment(wreckTemplate.materials, 'building')",
    ],
  },

  // Scenery, rebuilt with the terrain.
  { file: 'ThreeRenderer.ts', kind: 'loaded', count: 2, take: 'prop', by: [REBUILD] },
  { file: 'terrain/prop-mesh.ts', kind: 'made', count: 1, take: 'prop', by: [REBUILD] },

  // The classes that receive nothing (GH-943): the ground, the backdrop, effects.
  { file: 'terrain/mesh.ts', kind: 'made', count: 1, take: 'ground', by: [] },
  { file: 'terrain/skirt.ts', kind: 'made', count: 1, take: 'ground', by: [] },
  { file: 'terrain/backdrop.ts', kind: 'made', count: 4, take: 'backdrop', by: [] },
  { file: 'ThreeRenderer.ts', kind: 'loaded', count: 1, take: 'backdrop', by: [] },
  { file: 'units/debris-pool.ts', kind: 'made', count: 1, take: 'fx', by: [] },
  { file: 'units/muzzle-flash.ts', kind: 'loaded', count: 1, take: 'fx', by: [] },
  { file: 'units/explosion-burst.ts', kind: 'loaded', count: 1, take: 'fx', by: [] },
  { file: 'units/smoke-plume.ts', kind: 'loaded', count: 1, take: 'smoke', by: [] },

  // No class, and why.
  { file: 'units/breach-stone-batch.ts', kind: 'made', count: 1, none: "the debris pool's own stones at rest: a heap and a thrown piece are lit alike, and effects take none" },
  { file: 'units/gun-out.ts', kind: 'made', count: 1, none: "a char shell over a knocked-out barrel, one material for every renderer on the page: it cannot hold one renderer's sky" },
  { file: 'units/proxy-box.ts', kind: 'made', count: 1, none: 'the placeholder for a model that failed to load, drawn beside a console.error' },
  { file: 'gate-mesh.ts', kind: 'made', count: 1, none: 'the placeholder leaves for a gate whose model is missing, drawn beside a console.error' },
  { file: 'world-materials.ts', kind: 'made', count: 3, none: "factories: the mesh that wears one is its producer's row" },
  { file: 'chunk-census.ts', kind: 'made', count: 2, none: 'a counting instrument: never drawn' },
];

/** Not the battlefield's scene. */
const ELSEWHERE: Readonly<Record<string, string>> = {
  'garage/': "the garage view has its own scene and lights",
  'campaign/': 'the campaign board has its own scene and lights',
  'spike/': 'a spike, never booted by a mission',
};

const PATTERNS: Readonly<Record<Kind, RegExp>> = {
  made: /new\s+(?:THREE\.|W\.)?Mesh(?:Standard|Physical|Lambert|Phong|Toon)(?:Node)?Material\s*\(/g,
  loaded: /(?:gltfLoader|coldGltfLoader)\(\)\)?\s*\.loadAsync\(/g,
};

const ROOT = fileURLToPath(new URL('.', import.meta.url));

/** Comments name these calls in prose; only code counts. */
function code(file: string): string {
  return readFileSync(`${ROOT}${file}`, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function sources(): string[] {
  return (readdirSync(ROOT, { recursive: true }) as string[])
    .map((f) => f.replace(/\\/g, '/'))
    .filter((f) => f.endsWith('.ts') && !/\.(test|node|d)\.ts$/.test(f) && !/(fixture|test-support|test-kit)/.test(f))
    .filter((f) => !Object.keys(ELSEWHERE).some((dir) => f.startsWith(dir)))
    .sort();
}

describe('GH-3301: the list of lit producers', () => {
  it('names every file that constructs a lit material or loads a GLB, with the count of places it does', () => {
    const found: Record<string, number> = {};
    for (const file of sources()) {
      const text = code(file);
      for (const kind of ['made', 'loaded'] as const) {
        const n = text.match(PATTERNS[kind])?.length ?? 0;
        if (n > 0) found[`${file} ${kind}`] = n;
      }
    }
    const listed: Record<string, number> = {};
    for (const row of LIST) listed[`${row.file} ${row.kind}`] = (listed[`${row.file} ${row.kind}`] ?? 0) + row.count;
    expect(found).toEqual(listed);
  });

  it('every row with a class that sees the sky names the lines that hand it over, and ThreeRenderer has them', () => {
    const renderer = code('ThreeRenderer.ts');
    for (const row of LIST) {
      if (!('take' in row)) {
        expect(row.none.length, row.file).toBeGreaterThan(20);
        continue;
      }
      if (!ENV_CLASSES[row.take].receives) {
        expect(row.by, `${row.file}: ${row.take} receives nothing`).toEqual([]);
        continue;
      }
      expect(row.by.length, row.file).toBeGreaterThan(0);
      for (const line of row.by) expect(renderer.includes(line), `${row.file}: ThreeRenderer.ts has no \`${line}\``).toBe(true);
    }
  });
});
