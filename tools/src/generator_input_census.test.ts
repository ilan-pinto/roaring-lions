/**
 * GH-2366: the generator input census, fed LITERAL script texts and literal git facts. Nothing here runs git or
 * reads the tree: the oracles are the literals.
 *
 * Not pinned here, on purpose: the review's M20 and M21 stay untested by the coordinator's decision of 15 Dec. The
 * main block's `census failed:` line is not a pure function; it was checked by running the tool with git off PATH.
 */
import { describe, expect, it } from 'vitest';
import {
  blendOrAbsolute,
  census,
  classifyDetail,
  classifyInput,
  flowOutputs,
  formatCensus,
  headerOutputs,
  ignoreQueries,
  inputRefs,
  pathMentions,
  writesArtMeshes,
  type Census,
  type GitFacts,
  type ScriptText,
} from './generator_input_census';

/** A minimal generator: a header that says what it writes, a code line that writes it, and the given input lines. */
const generator = (out: string, ...inputs: string[]): string =>
  ['"""Fixture generator.', '', `Writes \`${out}\`.`, '"""', 'import bpy', ...inputs, `OUT = "${out}"`, 'bpy.ops.export_scene.gltf(filepath=OUT)', ''].join(
    '\n',
  );

const entry = (c: Census, script: string) => c.entries.find((e) => e.script === script);
const classOf = (c: Census, script: string, path: string) => entry(c, script)?.inputs.find((i) => i.path === path)?.cls;

describe('classes, from literal git facts', () => {
  it('a script naming art/blend/x.glb, with art/blend/ ignored, reads ignored', () => {
    const scripts: ScriptText[] = [{ path: 'tools/fx_blend.py', text: generator('art/meshes/props/fx.glb', 'SRC = "art/blend/x.glb"') }];
    const facts: GitFacts = { tracked: ['art/meshes/props/fx.glb'], ignored: ['art/blend/'] };
    const c = census(scripts, facts);
    expect(classOf(c, 'tools/fx_blend.py', 'art/blend/x.glb')).toBe('ignored');
    expect(entry(c, 'tools/fx_blend.py')?.verdict).toBe('non-tracked');
  });

  it('a script naming a tracked art/src/a.blend reads tracked, and the script is clean', () => {
    const scripts: ScriptText[] = [{ path: 'tools/fx_src.py', text: generator('art/meshes/props/fx.glb', 'SRC = os.path.join(REPO, "art", "src", "a.blend")') }];
    const c = census(scripts, { tracked: ['art/src/a.blend', 'art/meshes/props/fx.glb'], ignored: [] });
    expect(entry(c, 'tools/fx_src.py')?.inputs).toEqual([{ path: 'art/src/a.blend', kind: 'art/src', shape: 'file', cls: 'tracked' }]);
    expect(entry(c, 'tools/fx_src.py')?.verdict).toBe('tracked');
    expect(c.nonTrackedGlbs).toEqual([]);
  });

  it('an absolute or home path reads outside, even when it points into an art/ tree', () => {
    const text = generator(
      'art/meshes/props/fx.glb',
      'A = "/Users/someone/dev/roaring-lions/art/blend/enemy/enemy building 1"',
      'B = os.path.join(os.path.expanduser("~"), "dev", "rl", "art", "blend")',
      'C = Path.home() / "art-backup" / "x.blend"',
      'D = "~/dev/scratch/y.blend"',
    );
    const c = census([{ path: 'tools/fx_abs.py', text }], { tracked: ['art/meshes/props/fx.glb'], ignored: ['art/blend/'] });
    const inputs = entry(c, 'tools/fx_abs.py')?.inputs ?? [];
    expect(inputs.map((i) => [i.path, i.kind, i.cls])).toEqual([
      ['/Users/someone/dev/roaring-lions/art/blend/enemy/enemy building 1', 'absolute', 'outside'],
      ['~/art-backup/x.blend', 'home', 'outside'],
      ['~/dev/rl/art/blend', 'home', 'outside'],
      ['~/dev/scratch/y.blend', 'home', 'outside'],
    ]);
  });

  it('a path that is neither tracked nor ignored reads untracked-absent', () => {
    const c = census([{ path: 'tools/fx_gone.py', text: generator('art/meshes/props/fx.glb', 'SRC = "art/meshy/gone-01/model.glb"') }], {
      tracked: ['art/meshes/props/fx.glb', 'art/meshy/other-02/task.json'],
      ignored: ['art/blend/', 'art/meshy/other-02/model.glb'],
    });
    expect(classOf(c, 'tools/fx_gone.py', 'art/meshy/gone-01/model.glb')).toBe('untracked-absent');
    expect(entry(c, 'tools/fx_gone.py')?.verdict).toBe('non-tracked');
  });

  it('classifyInput: tracked beats ignored, and only an ancestor DIRECTORY entry covers a path', () => {
    const tracked = ['art/src/a.blend'];
    const ignored = new Set(['art/src/a.blend', 'art/blend/', 'art/blendx']);
    expect(classifyInput({ path: 'art/src/a.blend', kind: 'art/src', shape: 'file' }, tracked, ignored)).toBe('tracked');
    expect(classifyInput({ path: 'art/blend/deep/er/x.blend', kind: 'art/blend', shape: 'file' }, tracked, ignored)).toBe('ignored');
    expect(classifyInput({ path: 'art/blendx/y.blend', kind: 'art/blend', shape: 'file' }, tracked, ignored)).toBe('untracked-absent');
  });

  it('a directory with one tracked file under it reads tracked, and the script is tracked-by-dir, not tracked', () => {
    const text = generator('art/meshes/props/fx.glb', 'MESHY = os.path.join(REPO, "art", "meshy")', 'path = os.path.join(MESHY, slug, "model.glb")');
    const c = census([{ path: 'tools/fx_dir.py', text }], { tracked: ['art/meshy/fx-01/task.json', 'art/meshes/props/fx.glb'], ignored: ['art/meshy/fx-01/model.glb'] });
    expect(entry(c, 'tools/fx_dir.py')?.inputs).toEqual([
      { path: 'art/meshy', kind: 'art/meshy', shape: 'dir', cls: 'tracked', instances: { tracked: 1, ignored: 0 } },
    ]);
    expect(entry(c, 'tools/fx_dir.py')?.verdict).toBe('tracked-by-dir');
  });

  it('a template is instantiated against tracked folders, so a per-folder ignore line is seen', () => {
    const ref = { path: 'art/meshy/fx-*-01ab/model.glb', kind: 'art/meshy' as const, shape: 'template' as const };
    const tracked = ['art/meshy/fx-20261001-01ab/task.json', 'art/meshy/other-20261001-01ab/task.json'];
    expect(ignoreQueries(ref, tracked)).toEqual(['art/meshy/fx-x-01ab/model.glb', 'art/meshy/fx-20261001-01ab/model.glb']);
    expect(classifyInput(ref, tracked, new Set(['art/meshy/fx-20261001-01ab/model.glb']))).toBe('ignored');
    expect(classifyInput(ref, tracked, new Set())).toBe('untracked-absent');
    expect(classifyInput(ref, [...tracked, 'art/meshy/fx-20261001-01ab/model.glb'], new Set())).toBe('tracked');
  });

  it('a directory is asked of check-ignore with a trailing slash, with or without one in the text', () => {
    expect(ignoreQueries({ path: 'art/blend/enemy', kind: 'art/blend', shape: 'dir' }, [])).toEqual(['art/blend/enemy/']);
    expect(ignoreQueries({ path: 'art/blend/enemy/', kind: 'art/blend', shape: 'dir' }, [])).toEqual(['art/blend/enemy/']);
  });

  it('a template with both tracked and ignored instances is mixed, counts as non-tracked, and prints both counts', () => {
    const ref = { path: 'art/meshy/<slug>-<id8>/model.glb', kind: 'art/meshy' as const, shape: 'template' as const };
    const tracked = ['art/meshy/drone-01aa/model.glb', 'art/meshy/drone-01aa/task.json', 'art/meshy/drone-01bb/task.json', 'art/meshy/dog-01cc/task.json'];
    const ignored = ['art/meshy/drone-01bb/model.glb', 'art/meshy/dog-01cc/model.glb'];
    expect(classifyDetail(ref, tracked, new Set(ignored))).toEqual({ cls: 'mixed', instances: { tracked: 1, ignored: 2 } });
    const text = generator('art/meshes/vehicles/drone.glb', 'SRC = "art/meshy/<slug>-<id8>/model.glb"');
    const c = census([{ path: 'tools/fx_mixed.py', text }], { tracked: [...tracked, 'art/meshes/vehicles/drone.glb'], ignored });
    expect(entry(c, 'tools/fx_mixed.py')?.verdict).toBe('non-tracked');
    expect(c.nonTrackedGlbs).toEqual(['art/meshes/vehicles/drone.glb']);
    expect(formatCensus(c)).toContain('mixed            art/meshy template art/meshy/<slug>-<id8>/model.glb  (tracked 1, ignored 2)');
  });
});

describe('who is listed', () => {
  it('a script that writes no art/meshes path is not listed', () => {
    const scripts: ScriptText[] = [
      // writes art/parts, and its prose names art/meshes for another reason
      { path: 'tools/fx_part.py', text: generator('art/parts/fx.glb', 'SRC = "art/blend/x.blend"', '# the gate globs art/meshes/**/*.glb, so a part written there fails') },
      // reads art/meshes and writes a PNG: no cue on the art/meshes line
      { path: 'tools/fx_render.py', text: 'GLB = os.path.join(REPO, "art", "meshes", "vehicles", "x.glb")\nwith open(png, "wb") as f:\n    f.write(data)\n' },
      // names an art/meshes output, but has no write primitive anywhere
      { path: 'tools/fx_nowrite.py', text: 'OUT = "art/meshes/props/fx.glb"\nprint(OUT)\n' },
      // a test file and a non-tools file are never candidates
      { path: 'tools/src/fx.test.ts', text: generator('art/meshes/props/fx.glb', 'SRC = "art/blend/x.blend"') },
      { path: 'packages/fx.py', text: generator('art/meshes/props/fx.glb', 'SRC = "art/blend/x.blend"') },
    ];
    expect(census(scripts, { tracked: ['art/meshes/props/fx.glb'], ignored: ['art/blend/'] }).entries).toEqual([]);
  });

  it('header prose cues count, prose about another file does not, and import_scene is not a write', () => {
    const header = '"""Builds fx.\n\nWrites `art/meshes/props/fx.glb`, sized against\n`art/meshes/vehicles/tank.glb` (exported at 6 m).\n"""\nopen(p, "w").write(s)\n';
    expect(writesArtMeshes('tools/fx.py', header)).toEqual(['art/meshes/props/fx.glb', 'art/meshes/vehicles/tank.glb']);
    const scale = '"""Builds fx.\n\nScale check: compared with `art/meshes/vehicles/tank.glb`, exported at 6 m.\n"""\nopen(p, "w").write(s)\n';
    expect(writesArtMeshes('tools/fx.py', scale)).toEqual([]);
    // A real write primitive is present (the PNG), so the only thing keeping this out is that `filepath=` is no cue.
    const reader = 'bpy.ops.import_scene.gltf(filepath=os.path.join(REPO, "art", "meshes", "vehicles", f"{v}.glb"))\nwith open(png, "wb") as fh:\n    fh.write(pixels)\n';
    expect(writesArtMeshes('tools/fx.py', reader)).toEqual([]);
  });

  it('a prose cue below the header does not count', () => {
    const text = '"""Renders sheets."""\nimport os\n\n# Writes art/meshes/vehicles/tank.glb? No: the old exporter did; this one only reads it.\nopen(png, "wb").write(b)\n';
    expect(writesArtMeshes('tools/fx.py', text)).toEqual([]);
  });

  it('a code cue on the line before counts: an assignment split over two lines', () => {
    const text = 'OUT_DIR = os.path.join(\n    REPO, "art", "meshes", "props")\nopen(report, "w").write(s)\n';
    expect(writesArtMeshes('tools/fx.py', text)).toEqual(['art/meshes/props']);
  });

  it('flow: an in-place pass whose art/meshes const reaches io.write through a default parameter is a writer', () => {
    const text = [
      "const VEHICLES = path.join(REPO, 'art', 'meshes', 'vehicles');",
      'export async function runPass(ids: readonly string[], dir: string = VEHICLES): Promise<void> {',
      '  for (const id of ids) {',
      '    const file = path.join(dir, `${id}.glb`);',
      '    const doc = await io.read(file);',
      '    await io.write(file, doc);',
      '  }',
      '}',
      '',
    ].join('\n');
    expect(flowOutputs('tools/src/meshes/fx-pass.ts', text)).toEqual(['art/meshes/vehicles']);
    const c = census([{ path: 'tools/src/meshes/fx-pass.ts', text }], { tracked: ['art/meshes/vehicles/tank.glb'], ignored: [] });
    expect(entry(c, 'tools/src/meshes/fx-pass.ts')?.outputs).toEqual(['art/meshes/vehicles']);
  });

  it('flow: a call passes the taint into a parameter, and a same-named parameter fed from elsewhere is clean', () => {
    const writer = [
      'export function graftFile(file: string): void {',
      '  writeFileSync(file, bytes);',
      '}',
      "const file = path.join(repo, 'art', 'meshes', `${id}.glb`);",
      'graftFile(file);',
      '',
    ].join('\n');
    expect(flowOutputs('tools/src/fx.ts', writer)).toEqual(['art/meshes']);
    const reader = [
      'function report(file: string): void {',
      "  writeFileSync(file, 'x');",
      '}',
      "const file = path.join(REPO, 'art', 'meshes', 'a.glb');",
      'const doc = read(file);',
      "report(path.join(OUT, 'r.json'));",
      '',
    ].join('\n');
    expect(flowOutputs('tools/src/fx.ts', reader)).toEqual([]);
  });

  it('flow: reading an art/meshes GLB and exporting elsewhere, or naming it in a copyright string, writes nothing there', () => {
    const text = [
      'SRC = os.path.join(REPO, "art", "meshes", "buildings", "house.glb")',
      'OUT = os.path.join(REPO, "art", "parts", "x.glb")',
      'CREDIT = "derived from art/meshes/buildings/house.glb"',
      'bpy.ops.import_scene.gltf(filepath=SRC)',
      'bpy.ops.export_scene.gltf(filepath=OUT, export_copyright=CREDIT)',
      '',
    ].join('\n');
    expect(flowOutputs('tools/fx.py', text)).toEqual([]);
  });

  it('header: a making verb on the first line, or a usage line of this script with an in-place verb', () => {
    const build = '"""Build `art/meshes/rpg_team.glb` from the supplied set.\n\n    blender -b --python tools/units/fx.py -- OUT.glb\n"""\n';
    expect(headerOutputs('tools/units/fx.py', build)).toEqual(['art/meshes/rpg_team.glb']);
    const patch = '"""Paint the metal patch into a shipped GLB.\n\n    python3 tools/vehicles/fx.py art/meshes/vehicles/ifv.glb\n"""\n';
    expect(headerOutputs('tools/vehicles/fx.py', patch)).toEqual(['art/meshes/vehicles/ifv.glb']);
    const look = '"""Render a turntable of a shipped GLB.\n\n    python3 tools/vehicles/fx.py art/meshes/vehicles/ifv.glb out.png\n"""\n';
    expect(headerOutputs('tools/vehicles/fx.py', look)).toEqual([]);
  });
});

describe('path mentions', () => {
  it('joins literal runs, keeps a spaced folder, and stops a spaced run at a flag or a file name', () => {
    const text = [
      'SRC = os.path.join(BLEND_ROOT, "art", "blend", "enemy", "enemy building 1")',
      '    blender -b art/src/backdrop/kit.blend -P tools/backdrop/export_kit.py -- \\',
      '# see art/src/decor/a.blend and art/meshes/decor/a.glb',
      'ROOT = "/Users/someone/dev/rl"',
    ].join('\n');
    expect([...new Set(pathMentions(text).map((m) => m.path))].sort()).toEqual([
      '/Users/someone/dev/rl',
      'art/blend/enemy/enemy building 1',
      'art/meshes/decor/a.glb',
      'art/src/backdrop/kit.blend',
      'art/src/decor/a.blend',
    ]);
  });

  it('art/meshes mentions are outputs, never inputs', () => {
    expect(inputRefs(pathMentions('A = "art/meshes/x.glb"\nB = "art/parts/p.glb"\n')).map((r) => r.path)).toEqual(['art/parts/p.glb']);
  });
});

describe('the GLB total', () => {
  const tracked = ['art/meshes/props/a.glb', 'art/meshes/props/b.glb', 'art/meshes/props/c.glb', 'art/meshes/vehicles/tank.glb'];
  const scripts: ScriptText[] = [
    { path: 'tools/fx_one.py', text: generator('art/meshes/props/a.glb', 'SRC = "art/blend/one.blend"') },
    // a directory writer whose template claims a and b by their quoted stems
    {
      path: 'tools/fx_two.py',
      text: '"""Writes `art/meshes/props/<kind>.glb`."""\nSRC = "/tmp/two.blend"\nKINDS = ("a", "b")\nOUT_DIR = os.path.join(REPO, "art", "meshes", "props")\nwriteFileSync(p)\n',
    },
    // a clean script: its GLB is not in the total
    { path: 'tools/fx_clean.py', text: generator('art/meshes/props/c.glb', 'SRC = "art/src/c.blend"') },
  ];
  const facts: GitFacts = { tracked: [...tracked, 'art/src/c.blend'], ignored: ['art/blend/'] };

  it('a GLB under two non-tracked scripts is counted once, and listed as a double claim', () => {
    const c = census(scripts, facts);
    expect(entry(c, 'tools/fx_one.py')?.glbs).toEqual([{ glb: 'art/meshes/props/a.glb', tier: 'path' }]);
    expect(entry(c, 'tools/fx_two.py')?.glbs).toEqual([
      { glb: 'art/meshes/props/a.glb', tier: 'template' },
      { glb: 'art/meshes/props/b.glb', tier: 'template' },
    ]);
    expect(c.nonTrackedGlbs).toEqual(['art/meshes/props/a.glb', 'art/meshes/props/b.glb']);
    expect(c.doubleClaimed).toEqual(['art/meshes/props/a.glb']);
    expect(formatCensus(c)).toContain(
      'GLBs behind non-tracked scripts: 2 distinct tracked GLBs, a FLOOR: paths built from variables are invisible (3 per-script claims; 1 claimed by two or more: props/a.glb)',
    );
  });

  it('a directory output claims a GLB the text names by file name (the name tier)', () => {
    const text = '"""Fixture."""\nOUT_DIR = os.path.join(REPO, "art", "meshes", "props")\nSRC = "art/blend/c.blend"\nNAME = "c.glb"\nopen(report, "w").write(s)\n';
    const c = census([{ path: 'tools/fx_dirout.py', text }], facts);
    expect(entry(c, 'tools/fx_dirout.py')?.glbs).toEqual([{ glb: 'art/meshes/props/c.glb', tier: 'name' }]);
  });

  it('the rough-grep subset counts art/blend and absolute inputs only', () => {
    const c = census(scripts, facts);
    expect(blendOrAbsolute(c)).toEqual({ scripts: ['tools/fx_one.py', 'tools/fx_two.py'], glbs: ['art/meshes/props/a.glb', 'art/meshes/props/b.glb'] });
  });

  it('a file output claims only itself: its folder claims none of the other GLBs the text names', () => {
    const text = generator('art/meshes/props/a.glb', 'SRC = "art/blend/one.blend"', 'OUT_DIR = os.path.join(REPO, "art", "meshes", "props")', '# sized against b.glb');
    const c = census([{ path: 'tools/fx_one.py', text }], facts);
    expect(entry(c, 'tools/fx_one.py')?.glbs.map((g) => g.glb)).toEqual(['art/meshes/props/a.glb']);
  });
});
