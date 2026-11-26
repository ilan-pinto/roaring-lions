// The stale-agent check (code factory design §9.5 and ruling Q11).
//
// An agent definition in `.claude/agents/*.md` gives confident instructions to every session that loads it, so a stale
// one is worse than none. On 24 Nov 2026 four of twelve described the retired sprite and PixiJS pipeline and a
// `validate:assets` script that no longer existed. `problemsOfAgent` reads one file and names, one line each:
//   - a frontmatter that is missing a field, names the wrong agent, or picks an unknown model;
//   - a `pnpm <script>` that is in neither the root nor the tools package.json;
//   - a backticked repository path that does not exist (a path git ignores counts as existing: it is local-only; a
//     retired path on a line that says it is retired, or forbids it, is meant to be absent);
//   - a line that names a retired thing (PixiJS, the sprite sheets, `assets/sprites`, `validate:assets`,
//     `?renderer=three`) without saying it is retired, or forbidding it;
//   - a domain skill named on its "Domain skills:" line that is not in `.claude/skills/`, or named at all by an agent
//     without the Skill tool (it could never open it).
// The module is pure: the caller passes what exists. tools/src/factory/agent-files.test.ts runs it on every agent.

export const MODELS = ['haiku', 'sonnet', 'opus', 'fable', 'inherit'];

/** pnpm's own commands, which are not package scripts. */
const PNPM_BUILTINS = new Set(['install', 'i', 'add', 'remove', 'exec', 'dlx', 'run', 'why', 'list', 'ls', 'update', 'outdated']);

const PATH_ROOTS = /^(?:tools|packages|data|docs|art|assets|\.github|\.claude)\//;

/** Retired things (CLAUDE.md, "One renderer: three.js"; WP-A3.3). */
const RETIRED = [/\bpixi(?:js)?\b/i, /validate:assets/, /assets\/sprites/, /\bsprite sheets?\b/i, /\?renderer=three/];
/** A line that names a retired thing must say so, or forbid it. */
const RETIRED_OK = /retire|never|re-create|reintroduce|refuse/i;

/**
 * @param {string} fileName e.g. "render-vfx.md"
 * @param {string} text the file's contents
 * @param {{ scripts: ReadonlySet<string>, pathExists: (p: string) => boolean, skills: ReadonlySet<string> }} ctx what exists in the repository
 * @returns {string[]}
 */
export function problemsOfAgent(fileName, text, ctx) {
  const problems = [];
  const fm = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!fm) {
    problems.push(`${fileName}: no frontmatter`);
  } else {
    const field = (key) => new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(fm[1])?.[1].trim() ?? '';
    const name = field('name');
    if (name !== fileName.replace(/\.md$/, '')) problems.push(`${fileName}: frontmatter name "${name}" does not match the file name`);
    if (field('description').replace(/^"|"$/g, '').length < 40) problems.push(`${fileName}: frontmatter description is missing or too short to route by`);
    if (!field('tools')) problems.push(`${fileName}: frontmatter has no tools`);
    const model = field('model');
    if (!MODELS.includes(model)) problems.push(`${fileName}: frontmatter model "${model}" is not one of ${MODELS.join(', ')}`);
    const hasSkillTool = /\bSkill\b/.test(field('tools'));
    const named = [...ctx.skills].filter((skill) => text.includes(`\`${skill}\``));
    if (named.length > 0 && !hasSkillTool) problems.push(`${fileName}: names the skills ${named.join(', ')} but has no Skill tool`);
  }
  const domainLine = /^Domain skills:.*$/m.exec(text)?.[0];
  if (domainLine) {
    for (const m of domainLine.matchAll(/`([a-z][a-z0-9-]*)`/g)) {
      if (!ctx.skills.has(m[1])) problems.push(`${fileName}: the domain skill \`${m[1]}\` is not in .claude/skills/`);
    }
  }

  const lines = text.split('\n');
  lines.forEach((line, i) => {
    const at = `${fileName}:${i + 1}`;
    for (const m of line.matchAll(/\bpnpm (?:run )?([a-z][a-z0-9:_-]*)/g)) {
      const script = m[1];
      if (!PNPM_BUILTINS.has(script) && !ctx.scripts.has(script)) problems.push(`${at}: \`pnpm ${script}\` is not a script in package.json or tools/package.json`);
    }
    for (const m of line.matchAll(/`([^`\s]+)`/g)) {
      let p = m[1];
      if (!PATH_ROOTS.test(p) || /[*<>{}]|\.\.\./.test(p)) continue;
      p = p.replace(/[),.;]+$/, '').split(/[:#]/)[0];
      // A retired path named on a line that says it is retired, or forbids re-creating it, is meant to be absent.
      const retiredMention = RETIRED.some((re) => re.test(p)) && RETIRED_OK.test(line);
      if (!retiredMention && !ctx.pathExists(p)) problems.push(`${at}: \`${p}\` does not exist`);
    }
    if (RETIRED.some((re) => re.test(line)) && !RETIRED_OK.test(line)) {
      problems.push(`${at}: names a retired thing without saying it is retired: "${line.trim().slice(0, 100)}"`);
    }
  });
  return problems;
}
