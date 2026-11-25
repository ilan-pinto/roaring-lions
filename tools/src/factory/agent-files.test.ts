// The stale-agent check (code factory design §9.5, ruling Q11): every agent definition names only scripts and paths
// that exist, and names a retired thing only to say it is retired.
//
// The fixtures are literals; the expected problems are written out. The last block runs the check on every file in
// .claude/agents/ against the real package.json scripts and the real tree, where a path git ignores counts as present.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { problemsOfAgent } from '../../factory/agent-files.mjs';

const GOOD_HEAD = '---\nname: demo\ndescription: "A demo agent with a description long enough to route a task by."\ntools: Read\nmodel: sonnet\n---\n';
const ctx = {
  scripts: new Set(['validate:meshes', 'lint']),
  pathExists: (p: string) => ['tools/validate_mesh_assets.py', 'data/schemas/'].includes(p),
  skills: new Set(['levant-terrain', 'rts-art-direction']),
};

describe('problemsOfAgent', () => {
  it('passes a current file', () => {
    const text = `${GOOD_HEAD}Run \`pnpm validate:meshes\` and \`pnpm install\`; see \`tools/validate_mesh_assets.py\` and \`data/schemas/\`.\nThe PixiJS backend was retired.\n`;
    expect(problemsOfAgent('demo.md', text, ctx)).toEqual([]);
  });

  it('names a missing script, a missing path and an unretired mention', () => {
    const text = `${GOOD_HEAD}pnpm validate:assets # the sprite gate\nSee \`tools/validate_assets.py\`.\nPixiJS is the reference.\n`;
    expect(problemsOfAgent('demo.md', text, ctx)).toEqual([
      'demo.md:7: `pnpm validate:assets` is not a script in package.json or tools/package.json',
      'demo.md:7: names a retired thing without saying it is retired: "pnpm validate:assets # the sprite gate"',
      'demo.md:8: `tools/validate_assets.py` does not exist',
      'demo.md:9: names a retired thing without saying it is retired: "PixiJS is the reference."',
    ]);
  });

  it('accepts a retired path only on a line that says it is retired or forbids it', () => {
    const text = `${GOOD_HEAD}Never re-create \`assets/sprites/\`.\nWrite frames to \`assets/sprites/\`.\n`;
    expect(problemsOfAgent('demo.md', text, ctx)).toEqual([
      'demo.md:8: `assets/sprites/` does not exist',
      'demo.md:8: names a retired thing without saying it is retired: "Write frames to `assets/sprites/`."',
    ]);
  });

  it('skips placeholders and globs, and strips a line number', () => {
    const text = `${GOOD_HEAD}\`art/meshes/<id>.glb\`, \`art/src/*.blend\`, \`tools/validate_mesh_assets.py:35\`.\n`;
    expect(problemsOfAgent('demo.md', text, ctx)).toEqual([]);
  });

  it('names a domain skill that does not exist, and one named without the Skill tool', () => {
    const missing = `${GOOD_HEAD.replace('tools: Read', 'tools: Read, Skill')}Domain skills: open \`levant-terrain\` and \`naval-warfare\`.\n`;
    expect(problemsOfAgent('demo.md', missing, ctx)).toEqual(['demo.md: the domain skill `naval-warfare` is not in .claude/skills/']);
    const noTool = `${GOOD_HEAD}Domain skills: open \`levant-terrain\`.\n`;
    expect(problemsOfAgent('demo.md', noTool, ctx)).toEqual(['demo.md: names the skills levant-terrain but has no Skill tool']);
  });

  it('checks the frontmatter', () => {
    const text = '---\nname: other\ndescription: "short"\nmodel: gpt\n---\nbody\n';
    expect(problemsOfAgent('demo.md', text, ctx)).toEqual([
      'demo.md: frontmatter name "other" does not match the file name',
      'demo.md: frontmatter description is missing or too short to route by',
      'demo.md: frontmatter has no tools',
      'demo.md: frontmatter model "gpt" is not one of haiku, sonnet, opus, fable, inherit',
    ]);
    expect(problemsOfAgent('demo.md', 'no frontmatter\n', ctx)).toEqual(['demo.md: no frontmatter']);
  });
});

describe('the shipped agent definitions', () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const scriptsOf = (rel: string) => Object.keys((JSON.parse(readFileSync(root + rel, 'utf8')) as { scripts: Record<string, string> }).scripts);
  const scripts = new Set([...scriptsOf('package.json'), ...scriptsOf('tools/package.json')]);
  const ignored = (p: string) => {
    try {
      execFileSync('git', ['check-ignore', '-q', p], { cwd: root, stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  };
  const pathExists = (p: string) => existsSync(root + p) || ignored(p);
  const files = readdirSync(root + '.claude/agents').filter((f) => f.endsWith('.md')).sort();
  const skills = new Set(readdirSync(root + '.claude/skills', { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name));
  const textOf = (f: string) => readFileSync(root + '.claude/agents/' + f, 'utf8');

  it('finds the agent files (an empty directory would pass vacuously)', () => {
    expect(files.length).toBeGreaterThanOrEqual(15);
    for (const name of ['backend-engineer.md', 'release-manager.md', 'tech-artist.md', 'render-vfx.md', 'blender-art.md']) {
      expect(files).toContain(name);
    }
  });

  it('every agent names only scripts and paths that exist, and nothing retired as current', () => {
    const problems = files.flatMap((f) => problemsOfAgent(f, textOf(f), { scripts, pathExists, skills }));
    expect(problems).toEqual([]);
  });

  it('every project skill is reached by at least one agent (a skill nobody opens is dead weight)', () => {
    expect(skills.size).toBeGreaterThanOrEqual(5);
    const orphans = [...skills].filter((skill) => !files.some((f) => textOf(f).includes(`\`${skill}\``)));
    expect(orphans).toEqual([]);
  });

  it('blender-art ties each of the five domain skills to a job, not only to its header line', () => {
    const body = textOf('blender-art.md').replace(/^Domain skills:.*$/m, '');
    for (const skill of ['rts-art-direction', 'levant-terrain', 'infantry-movement', 'vehicle-movement', 'explosion-physics']) {
      expect(body.includes(`| \`${skill}\` |`), `${skill} has no row in blender-art's skill table`).toBe(true);
    }
  });
});
