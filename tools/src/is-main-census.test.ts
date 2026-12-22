// GH-2591 (follow-up to GH-2576): every tools script decides whether it is main through the one shared `isMain` (tools/is-main.mjs),
// never by hand. A hand-built guard compares import.meta.url (a percent-encoded URL of the REAL file: node realpaths the module) with
// process.argv[1] (the path as typed, through any symlink), and under a space, a hash, a percent sign, a non-ASCII letter or a symlinked
// folder it reads "not main": the script exits 0 having done nothing, which for a gate is a silent green. The same census covers the two
// other hand-built shapes the PR 2593 read found: a path taken from a URL's `.pathname` (percent-encoded, so wrong under a space) and a
// `file://` URL built by string concatenation (unencoded, so wrong under a hash). Plain text: no script is imported or run.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const TOOLS = fileURLToPath(new URL('..', import.meta.url));
/** The one guard allowed: this call, verbatim. */
const SHARED = 'isMain(import.meta.url, process.argv[1])';
const SCRIPT = /\.(?:ts|mts|cts|mjs|cjs|js)$/;
/** Not source: installed packages, build and capture output, virtual environments. */
const NOT_SOURCE = (name: string): boolean => name === 'node_modules' || name.startsWith('dist') || name.startsWith('.') || name === '__pycache__';

/** Every way of reading the script path (argv[1]) that the census has seen or can foresee. */
const ARGV1_READS = [/process\.argv\[1\]/, /process\.argv\.at\(\s*1\s*\)/, /process\.argv\.slice\(\s*1\s*\)/, /\[\s*,[^\]]*\]\s*=\s*process\.argv\b/];

/** Every hand-built entry or path shape in `source`, as `line: what`. Comment lines are skipped, so a doc comment may name a shape. */
export function handBuilt(source: string): string[] {
  const found: string[] = [];
  source.split('\n').forEach((text, i) => {
    const line = text.trim();
    if (line.startsWith('//') || line.startsWith('*') || line.startsWith('/*')) return;
    const at = `${i + 1}`;
    // The argv checks read the line with every '...' and "..." literal blanked, so a string that only spells the shape (a
    // `node -e` fixture) is not code. The file:// check reads the raw line: its second shape IS a quoted literal.
    const code = text.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"/g, "''").replaceAll(SHARED, '');
    if (ARGV1_READS.some((r) => r.test(code))) found.push(`${at}: the script path read by hand`);
    if (/\bfunction\s+(?:isMain|isEntry\w*|invokedDirectly)\b/.test(text)) found.push(`${at}: an entry helper of its own`);
    if (/import\.meta\.url\)\.pathname\b/.test(text)) found.push(`${at}: a path from a URL's .pathname`);
    if (/`file:\/\/\/?\$\{/.test(text) || /['"]file:\/\/['"]\s*\+/.test(text)) found.push(`${at}: a file:// URL built by hand`);
  });
  return found;
}

function scripts(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!NOT_SOURCE(e.name)) scripts(join(dir, e.name), out);
    } else if (SCRIPT.test(e.name) && !e.name.endsWith('.d.mts') && !e.name.endsWith('.d.ts')) out.push(join(dir, e.name));
  }
  return out;
}

// Fixtures are spelled in pieces, so this file never holds the shapes it bans.
const ARGV1 = 'process.argv' + '[1]';
const META = 'import.meta' + '.url';

describe('handBuilt reads each hand-built shape, and only those (GH-2591)', () => {
  it.each([
    [`if (${ARGV1} && fileURLToPath(${META}) === ${ARGV1}) main();`, 'the script path read by hand'],

    [`const entry = ${ARGV1} ? path.resolve(${ARGV1}) : '';`, 'the script path read by hand'],
    [`if (${ARGV1}?.endsWith('bot.ts')) {`, 'the script path read by hand'],
    ["if (resolve(process.argv.at(1) ?? '') === here) main();", 'the script path read by hand'],
    ['const [entry] = process.argv.slice(1);', 'the script path read by hand'],
    ['const [, entry] = process.argv;', 'the script path read by hand'],
    ["await page.goto(`file:///${sheetHtml}`);", 'a file:// URL built by hand'],
    ['function isEntry(moduleUrl, argv1) {', 'an entry helper of its own'],
    [`const SCRIPT = new URL('../x.mjs', ${META}).pathname;`, "a path from a URL's .pathname"],
    ["await page.goto(`file://${sheetHtml}`);", 'a file:// URL built by hand'],
    ["const u = 'file://' + dir;", 'a file:// URL built by hand'],
  ])('%s', (src, what) => {
    expect(handBuilt(src)).toEqual([`1: ${what}`]);
  });

  it('reads both shapes on one line, the hand compare and the hand-built URL', () => {
    expect(handBuilt(`if (${META} === \`file://\${${ARGV1}}\`) {`)).toEqual(['1: the script path read by hand', '1: a file:// URL built by hand']);
  });

  it('passes the shared call, a doc comment naming a shape, and argv beyond the script path', () => {
    expect(handBuilt(`if (isMain(${META}, ${ARGV1})) process.exitCode = main(process.argv.slice(2));`)).toEqual([]);
    expect(handBuilt(` * the old \`file://\${argv[1]}\` compare read a space as "not main"`)).toEqual([]);
    expect(handBuilt(`// ${ARGV1} is the path as typed`)).toEqual([]);
    expect(handBuilt('const [first] = process.argv.slice(2);')).toEqual([]);
    expect(handBuilt(`spawnSync('node', ['-e', 'process.stdout.write(${ARGV1})', x]);`)).toEqual([]); // a string that spells it is not code
    expect(handBuilt(`spawnSync('node', ["-e", "console.log(${ARGV1})"]);`)).toEqual([]);
    expect(handBuilt(`const href = pathToFileURL(file).href;`)).toEqual([]);
  });
});

/** Named exemptions, each with the count of hits it may hold. When a file holds fewer, the census fails: delete the entry. */
const EXEMPT: Record<string, { hits: number; reason: string }> = {
  'ci/bless-scoped.mjs': { hits: 3, reason: "visual-baseline-bless.yml copies this ONE file to a temp folder and runs it there (HEAD moves to dev meanwhile), so it may import nothing relative; its own guard already realpaths both sides, the symlink-safe compare isMain makes" },
  'src/ci/epoch-history-check.ts': { hits: 1, reason: "CI runs the BASE's copy of this file inside the pull request's tree, so it imports only node: modules (epoch-history-check.test.ts pins that): importing the helper from the tree would let a pull request make the check a no-op; its own guard realpaths both sides" },
  'src/perf/webgpu-page.ts': { hits: 1, reason: "runs in the BROWSER and builds a Vite `/@fs` URL path from its own module URL: the percent-encoded pathname is right there, because it goes back into a URL, never to the file system" },
};

describe('no tools script builds an entry guard or a file path by hand (GH-2591)', () => {
  // Two files are not scanned: the shared helper itself, and this census, whose fixtures must spell the shapes it bans.
  const self = fileURLToPath(import.meta.url);
  const files = scripts(TOOLS).filter((f) => !f.endsWith(`${'is-main'}.mjs`) && f !== self);
  const hitsOf = (f: string): string[] => handBuilt(readFileSync(f, 'utf8')).map((h) => `${relative(TOOLS, f)}:${h}`);

  it('reads the tools tree (not an empty walk): the known gates are in it', () => {
    const names = files.map((f) => relative(TOOLS, f));
    expect(names).toEqual(expect.arrayContaining(['validate_ui_palette.mjs', 'validate_i18n.mjs', 'ci/gates-aggregate.mjs', 'src/net/bot.ts']));
    expect(files.length).toBeGreaterThan(400);
  });

  it('finds none outside the named exemptions', () => {
    const hits = files.filter((f) => EXEMPT[relative(TOOLS, f)] === undefined).flatMap(hitsOf);
    expect(hits).toEqual([]);
  });

  it('each exemption still holds exactly the hits it names (a fixed file loses its exemption)', () => {
    for (const [name, { hits }] of Object.entries(EXEMPT)) {
      expect(hitsOf(join(TOOLS, name)), name).toHaveLength(hits);
    }
  });
});
