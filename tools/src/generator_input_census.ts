/**
 * GH-2366: the generator input census. REPORT ONLY: it always exits 0, edits nothing, runs no generator.
 *
 * Run it: `cd tools && npx tsx src/generator_input_census.ts` (tsx is installed under `tools/`), or from the root
 * `pnpm --filter @lions/tools exec tsx src/generator_input_census.ts`.
 *
 * The question: which tracked scripts under `tools/` write into `art/meshes/`, which input paths does each one's TEXT
 * name, and which of those inputs a fresh clone does not have. Everything below reads text; nothing executes a
 * script, opens a GLB or looks at the disk to decide a class. It is standalone: it shares nothing with
 * `glb_source_census.ts` (PR 2360).
 *
 * ## What the main block reads, once
 * - `git ls-files` (the whole tree): the tracked scripts under `tools/`, the tracked `art/meshes/**.glb`, and the
 *   tracked-file facts for classifying inputs;
 * - the text of each tracked script (the working-tree copy of a tracked file);
 * - one `git check-ignore --stdin` call over every repo-relative input the scripts name (`ignoreQueries`). Never with
 *   `-v`: `-v` also prints the paths whose LAST matching pattern is a negation (`!art/src/buildings/*.blend`), and
 *   every printed path is read here as ignored.
 * Everything after that is the PURE `census(scripts, facts)`, which the test feeds literal arrays. A git error or an
 * unreadable script prints one stdout line, `census failed: <reason>`, and still exits 0, so a failed run is never
 * mistaken for an empty census.
 *
 * ## Path mentions (`pathMentions`)
 * The text is scanned three ways and the results pooled:
 * 1. raw text: `art/(meshes|blend|meshy|src|parts)` not preceded by a word character, `.`, `-` or `/` (so the
 *    `art/blend` inside `/Users/.../art/blend/...` belongs to that absolute path), then `/segment` pieces. A segment
 *    may hold single spaces (`enemy building 1`) only when a `/`, a closing quote or the end follows it, none of its words
 *    starts with `-`, only its last word holds a `.`, and its last word is not `art`.
 * 2. runs of quoted literals joined by `,`, `/` or `+` (`os.path.join(REPO, "art", "meshes", "vfx")`,
 *    `REPO / "art" / "blend"`, `path.join(ROOT, 'art', 'meshy')`): from the first part that is `art`, starts `art/`
 *    or is absolute, the parts are joined with `/` (`+` with nothing) and scanned as in 1. The run stops at the first
 *    non-literal, so `join(MESHY, slug, "model.glb")` contributes nothing and `join(REPO, "art", "meshy", slug)` reads
 *    `art/meshy`. A run that follows a home token is read as that home path's tail (3), not as a repo path.
 * 3. absolute and home paths. Absolute: `/Users/`, `/home/`, `/tmp/`, `/private/`, `/var/folders/`, `/Volumes/`,
 *    `C:\`; NOT `/usr/`, `/opt/` or `/Applications/` (tool binaries such as Blender, not art). Home: `~/...`,
 *    `Path.home()`, `os.path.expanduser("~")`, `os.homedir()`, `$HOME`, `${HOME}`, `process.env.HOME`,
 *    `os.environ["HOME"]`, each followed, where the text shows it, by a run of literals (`Path.home() / "dev" / "x"`
 *    reads `~/dev/x`); a bare home token reads `~`.
 * Mentions are not folded: `art/meshy` (a directory) and `art/meshy/ledger.jsonl` (a file) are two refs, because
 * the directory is the evidence that the script opens something under it the text does not name.
 * Shapes (`shapeOf`): a path holding `<`, `>`, `{`, `}`, `*`, `$`, `%` or `...` is a TEMPLATE; one ending in `/`, or
 * whose last segment has no `.`, a DIRECTORY; anything else a FILE.
 *
 * ## "Writes into art/meshes" (`writesArtMeshes`)
 * Each line is CODE or PROSE (`proseLines`: a comment, or inside a docstring or block comment). The HEADER is the
 * prose at the top of the file (the module docstring or leading comment). A script is listed when its text holds a
 * WRITE PRIMITIVE (`WRITE_PRIMITIVE`: `export_scene.gltf`, `open(…, "w…")`, `.write(`, `write_bytes`/`write_text`,
 * `shutil.copy`/`move`, `os.replace`/`rename`, `writeFile(Sync)`, `copyFile(Sync)`, `renameSync`, `writeBinary`, a
 * shell `cp`/`mv`/`>`) and at least one `art/meshes` mention is CUED:
 * - on a code line, the line or the code line before it carries `CODE_CUE` (`OUT_DIR`, `out_path`, `outDir`, `--out`,
 *   `output`, `dest`, `dst`, `write…`, `save…`, `export_scene`; not `filepath=`, which `import_scene` uses too); or
 * - on a header line, the line or the one before it carries `PROSE_CUE` (`Writes`, `wrote`, `writing`, `written to`,
 *   `output(s)`, `regenerates`, `overwrites`, `replaces`, `exports`, `saves`, `in place`, a usage line's `--out`).
 *   Not `export`, `exported`, `written` or `out`, which prose uses about other files ("a GLB exported at 6.32 m",
 *   "turned out"); and only in the header, because a comment further down is about something else as often as not.
 * Two more routes find outputs that sit on no cued line:
 * - FLOW (`flowOutputs`): an identifier bound from an `art/meshes` mention, or from an expression holding such an
 *   identifier, that reaches the DESTINATION of a write call (`writeDestinations`). This is what finds the in-place
 *   passes: `const VEHICLES = path.join(REPO, 'art', 'meshes', 'vehicles')`, `dir = VEHICLES`,
 *   `file = path.join(dir, …)`, `io.write(file, doc)`. Reading an `art/meshes` GLB and writing something else does
 *   not count, because only the destination argument is followed.
 * - HEADER (`headerOutputs`): the header's first line opens with a making verb and names the path (Build
 *   `art/meshes/rpg_team.glb` from …), or a header usage line runs this very script with an `art/meshes` argument
 *   and the header holds an in-place verb (`rewrites`, `patches`, `paints … into`).
 * The union is the script's OUTPUTS. Test files (`*.test.*`, `*.spec.*`, `test_*.py`, `*_test.py`) and this census
 * are never listed.
 *
 * ## Which GLBs a listed script claims (`claimGlbs`)
 * Only TRACKED `art/meshes/**.glb` (from `git ls-files`), by the first tier that holds:
 * - `path`: an output is that exact file;
 * - `name`: an output is the GLB's folder (a directory output, or the literal folder of a template output) AND the
 *   text holds `<stem>.glb` as a token;
 * - `template`: a template in that folder matches the GLB's file name AND either the template's literal prefix is 3+
 *   characters (`cedar_{0,1,2}.glb`) or the first placeholder's value is a quoted literal in the text (`"grass"` for
 *   `grass_2.glb` under `<family>_<variant>.glb`). The templates are the template outputs (`art/meshes/vfx/<id>.glb`)
 *   and, for each DIRECTORY output, every templated GLB name the text builds (`f"{figure}.glb"`, `${id}.glb`).
 * A folder that holds a FILE output claims nothing beyond its file outputs: `OUT_DIR = …/vehicles` beside
 * `…/vehicles/paramotor.glb` does not claim the `mbt_lavi.glb` the header names for scale.
 * The TOTAL is the union of GLBs claimed by `non-tracked` scripts: a GLB two scripts claim counts once, and the
 * double claims are printed.
 *
 * ## Classes (`classifyInput`, pure)
 * - `outside`: an absolute or home-relative path, wherever it points (a hard-coded `/Users/…/roaring-lions/art/blend`
 *   is another checkout; a clone does not have it).
 * - `tracked`: a FILE in `git ls-files`; a DIRECTORY with at least one tracked file under it; a TEMPLATE whose
 *   pattern (`<…>`, `{…}`, `${…}`, `$x`, `*`, `%s` read as `[^/]*`, `**` as `.*`) matches a tracked file (a directory
 *   template: a tracked file under a match).
 * - `ignored`: not tracked, and the `git check-ignore` facts cover one of its queries (`ignoreQueries`): the query
 *   itself, or an ancestor directory given with a trailing `/`. A directory is queried with a trailing `/`; a template
 *   with each placeholder as `x`, and once per tracked directory its folder part matches (a per-folder ignore line
 *   such as `art/meshy/inf-squad-20261005-01a10ddb/model.glb` is only seen that way).
 * - `mixed`: a directory or template with BOTH tracked instances (tracked files it matches) and ignored instances (its
 *   ignore queries git ignores, tracked ones left out): `art/meshy/<slug>-<yyyymmdd>-<id8>/model.glb` matches 40
 *   tracked remesh sources and 57 ignored downloads, so which one the script opens cannot be told from its text. It
 *   counts as NOT tracked for the verdict, and both counts are printed.
 * - `untracked-absent`: neither.
 * A directory or template that reads `tracked` only says SOME file under it is: a directory's ignored instances
 * cannot be listed without the disk (only the directory itself is asked), so the file the script opens may be an
 * ignored `model.glb` beside a tracked `task.json`. A script whose inputs are all tracked but include such a ref gets
 * the verdict `tracked-by-dir`, kept apart from `tracked` so it is not read as clean.
 *
 * ## Blind spots
 * - Paths built from VARIABLES (a slug, a ledger lookup, argv, an env var with no literal default) are invisible past
 *   the last literal: `join(MESHY_DIR, slug, "model.glb")` reads as the directory `art/meshy`.
 * - A writer is missed when its `art/meshes` path sits on no cued line, reaches no write destination by a name the
 *   flow can follow (through a method, a return value, a class field, a loop variable, or `argv` alone), and its
 *   header states it in neither form above; a driver that writes only by calling another script is missed. The cue
 *   window is two lines.
 * - The flow follows NAMES, not scopes (bar parameters): a name bound from `art/meshes` in one function and rebound
 *   from nothing in another is cleared in file order, but a global read inside a function is assumed to be the one
 *   bound last.
 * - Prose counts for INPUTS anywhere in the file: a comment naming where a backup lives (`~/dev/…-art-backup`) reads
 *   as an input, and so does a path a comment names only to say it is no longer read.
 * - GLB claims are text matches: a header that says it replaces another script's GLB claims it, and a GLB whose name
 *   is assembled from parts with no literal (`f"{family}_{i}.glb"` with family from a list) can be missed.
 * - Directory and template refs classify generously (hence `tracked-by-dir`), so the GLB total is a FLOOR.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isMain } from '../is-main.mjs';

export type InputKind = 'art/blend' | 'art/meshy' | 'art/src' | 'art/parts' | 'absolute' | 'home';
export type Shape = 'file' | 'dir' | 'template';
export type InputClass = 'tracked' | 'mixed' | 'ignored' | 'untracked-absent' | 'outside';
export type Verdict = 'non-tracked' | 'tracked-by-dir' | 'tracked' | 'no-inputs';
export type ClaimTier = 'path' | 'name' | 'template';

export interface Mention {
  path: string;
  /** 0-based line of the mention (for a joined run, the line of its first literal). */
  line: number;
}
export interface InputRef {
  path: string;
  kind: InputKind;
  shape: Shape;
}
export interface ClassifiedInput extends InputRef {
  cls: InputClass;
  /** For a directory or template: how many tracked files it matches and how many of its ignore queries git ignores. */
  instances?: { tracked: number; ignored: number };
}
export interface ScriptText {
  path: string;
  text: string;
}
export interface GitFacts {
  /** `git ls-files`, repo-relative. */
  tracked: readonly string[];
  /** What `git check-ignore` reported ignored. An entry ending in `/` covers everything under it. */
  ignored: readonly string[];
}
export interface ScriptEntry {
  script: string;
  /** The `art/meshes` paths the script names as outputs (cued mentions). */
  outputs: string[];
  glbs: { glb: string; tier: ClaimTier }[];
  inputs: ClassifiedInput[];
  verdict: Verdict;
}
export interface Census {
  entries: ScriptEntry[];
  /** The union of tracked GLBs claimed by `non-tracked` scripts, each once. */
  nonTrackedGlbs: string[];
  /** GLBs claimed by two or more `non-tracked` scripts. */
  doubleClaimed: string[];
  classCounts: Record<InputClass, number>;
  verdictCounts: Record<Verdict, number>;
}

/** This census and its test describe `art/meshes` paths with write words, so they are excluded by name. */
export const SELF = ['tools/src/generator_input_census.ts', 'tools/src/generator_input_census.test.ts'];
export const SCRIPT_EXT = /\.(py|ts|mts|cts|mjs|cjs|js|sh)$/;
const TEST_FILE = /(\.test\.|\.spec\.|(^|\/)test_[^/]*\.py$|_test\.py$)/;

// ---------------------------------------------------------------------------------------------------------------
// Path mentions
// ---------------------------------------------------------------------------------------------------------------

const ART_ROOT = /(?<![\w.\-/])art\/(?:meshes|blend|meshy|src|parts)(?![\w.-])/g;
const ABS_ROOT = /(?<![\w.:/~\\-])\/(?:Users|home|tmp|private|var\/folders|Volumes)\/|(?<![\w])[A-Za-z]:\\\\?(?=[\w ])/g;
const HOME_ROOT =
  /(?<![\w/.])~\/|(?<![\w/.])~(?=["'`])|\bPath\.home\(\)|\bos\.path\.expanduser\(\s*["']~["']\s*\)|\bos\.homedir\(\)|\$\{HOME\}|\$HOME\b|\bprocess\.env\.HOME\b|\bos\.environ(?:\.get\(\s*|\[\s*)["']HOME["']\s*[\])]?/g;
const HOME_BEFORE = /(?:expanduser\(\s*["']~["']\s*\)|Path\.home\(\)|os\.homedir\(\)|\$\{?HOME\}?|process\.env\.HOME)\s*[,/+]?\s*$/;
/** One path segment: stops at whitespace, quotes, a backtick, `,;()[]|/`; a `{a,b}` group is kept whole. */
const SEG = String.raw`(?:\{[^}\s/]*\}|[^\s"'\x60,;()\[\]|\/{}])+`;
const SEG_SPACED = new RegExp(String.raw`^\/(${SEG}(?: ${SEG})+ ?)(?=[\/"'\x60]|$)`);
const SEG_PLAIN = new RegExp(String.raw`^\/(${SEG})`);
const WIN_SEG = /^[^\s"'`,;()[\]|]+/;
const LITERAL_RUN = /(["'])([^"'\n]*)\1(?:\s*(,|\/|\+)\s*(["'])([^"'\n]*)\4)+/g;
const ONE_LITERAL = /(["'])([^"'\n]*)\1|(,|\/|\+)/g;

function spacedOk(seg: string): boolean {
  const words = seg.trimEnd().split(' ');
  return words.every((w, k) => !w.startsWith('-') && (k === words.length - 1 || !w.includes('.'))) && words[words.length - 1] !== 'art';
}

/** Consume `/segment` pieces of `s` from index `i`; returns the end index. */
function consumeSegments(s: string, i: number): number {
  let j = i;
  for (;;) {
    const rest = s.slice(j);
    const spaced = SEG_SPACED.exec(rest);
    if (spaced && spacedOk(spaced[1] ?? '')) {
      j += spaced[0].length;
      continue;
    }
    const plain = SEG_PLAIN.exec(rest);
    if (plain) {
      j += plain[0].length;
      continue;
    }
    if (rest.startsWith('/')) j += 1; // a trailing slash: a directory
    return j;
  }
}

/** Drop sentence punctuation a path picked up (`art/blend/.` -> `art/blend/`) and an unopened `>`. */
function tidy(p: string): string {
  let q = p.replace(/\/{2,}/g, '/').replace(/[.:?!]+$/, '');
  const last = q.slice(q.lastIndexOf('/') + 1);
  if (q.endsWith('>') && !last.includes('<')) q = q.slice(0, -1);
  return q;
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let k = 0; k < text.length; k++) if (text.charCodeAt(k) === 10) starts.push(k + 1);
  return starts;
}

function lineOf(starts: readonly number[], offset: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((starts[mid] ?? 0) <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Art-root and absolute paths in `s`, each with its offset in `s`. */
function scanRoots(s: string): { path: string; at: number }[] {
  const out: { path: string; at: number }[] = [];
  for (const re of [ART_ROOT, ABS_ROOT]) {
    re.lastIndex = 0;
    for (let m = re.exec(s); m; m = re.exec(s)) {
      let end: number;
      if (m[0].includes('\\')) {
        const w = WIN_SEG.exec(s.slice(m.index + m[0].length));
        end = m.index + m[0].length + (w ? w[0].length : 0);
      } else {
        end = consumeSegments(s, m.index + m[0].length - (m[0].endsWith('/') ? 1 : 0));
      }
      const path = tidy(s.slice(m.index, end));
      if (path.length > 1) out.push({ path, at: m.index });
    }
  }
  return out;
}

/** The quoted literals of a run and the separators between them, in order. */
function runParts(run: string): { parts: string[]; seps: string[] } {
  const parts: string[] = [];
  const seps: string[] = [];
  ONE_LITERAL.lastIndex = 0;
  for (let m = ONE_LITERAL.exec(run); m; m = ONE_LITERAL.exec(run)) {
    if (m[3] !== undefined) seps.push(m[3]);
    else parts.push(m[2] ?? '');
  }
  return { parts, seps };
}

function joinParts(parts: readonly string[], seps: readonly string[], from: number): string {
  let s = parts[from] ?? '';
  for (let k = from + 1; k < parts.length; k++) s += (seps[k - 1] === '+' ? '' : '/') + parts[k];
  return s;
}

/** A run of literals at the start of `s` (after an optional separator), joined; or ''. */
function leadingRun(s: string): string {
  const lead = /^\s*(?:,|\/|\+)?\s*/.exec(s);
  const rest = s.slice(lead ? lead[0].length : 0);
  const r = /^(["'])([^"'\n]*)\1(?:\s*(,|\/|\+)\s*(["'])([^"'\n]*)\4)*/.exec(rest);
  if (!r) return '';
  const { parts, seps } = runParts(r[0]);
  return joinParts(parts, seps, 0);
}

/** Every `art/{meshes,blend,meshy,src,parts}`, absolute and home path the text names. Pure. */
export function pathMentions(text: string): Mention[] {
  const starts = lineStarts(text);
  const raw: Mention[] = scanRoots(text).map((r) => ({ path: r.path, line: lineOf(starts, r.at) }));
  LITERAL_RUN.lastIndex = 0;
  for (let m = LITERAL_RUN.exec(text); m; m = LITERAL_RUN.exec(text)) {
    const { parts, seps } = runParts(m[0]);
    const from = parts.findIndex((p) => p === 'art' || p.startsWith('art/') || /^(\/|[A-Za-z]:\\)/.test(p));
    // A run that continues a home token (`expanduser("~"), "dev", "art"`) is that home path's tail, read below.
    if (from < 0 || HOME_BEFORE.test(text.slice(Math.max(0, m.index - 64), m.index))) continue;
    const line = lineOf(starts, m.index);
    for (const r of scanRoots(joinParts(parts, seps, from))) raw.push({ path: r.path, line });
  }
  HOME_ROOT.lastIndex = 0;
  for (let m = HOME_ROOT.exec(text); m; m = HOME_ROOT.exec(text)) {
    const line = lineOf(starts, m.index);
    if (m[0] === '~/') {
      raw.push({ path: tidy(text.slice(m.index, consumeSegments(text, m.index + 1))), line });
      continue;
    }
    const tail = leadingRun(text.slice(m.index + m[0].length)).replace(/^~/, '').replace(/^\/+/, '');
    raw.push({ path: tail ? `~/${tail}` : '~', line });
  }
  return raw.map((r) => ({ path: r.path === '~/' ? '~' : r.path, line: r.line }));
}

export function shapeOf(path: string): Shape {
  if (/[<>{}*$%]|\.\.\./.test(path)) return 'template';
  if (path.endsWith('/')) return 'dir';
  const last = path.split(/[/\\]/).pop() ?? '';
  return last.includes('.') ? 'file' : 'dir';
}

export function kindOf(path: string): InputKind | 'art/meshes' | null {
  if (path === '~' || path.startsWith('~/')) return 'home';
  if (path.startsWith('/') || /^[A-Za-z]:\\/.test(path)) return 'absolute';
  const m = /^art\/(meshes|blend|meshy|src|parts)(\/|$)/.exec(path);
  return m ? (`art/${m[1]}` as InputKind | 'art/meshes') : null;
}

/** The input refs among a script's mentions: everything that is not an `art/meshes` path, de-duplicated. Pure. */
export function inputRefs(mentions: readonly Mention[]): InputRef[] {
  const seen = new Map<string, InputRef>();
  for (const m of mentions) {
    const kind = kindOf(m.path);
    if (kind === null || kind === 'art/meshes') continue;
    if (!seen.has(m.path)) seen.set(m.path, { path: m.path, kind, shape: shapeOf(m.path) });
  }
  return [...seen.values()].sort((a, b) => (a.path < b.path ? -1 : 1));
}

// ---------------------------------------------------------------------------------------------------------------
// Classification
// ---------------------------------------------------------------------------------------------------------------

const PLACEHOLDER = /<[^>/]*>|\$\{[^}/]*\}|\{[^}/]*\}|\$\w+|\*\*|\*|%\w|\.\.\./g;

function templateRegex(path: string, dirLike: boolean): RegExp {
  const p = path.replace(/\/$/, '');
  let src = '';
  let last = 0;
  PLACEHOLDER.lastIndex = 0;
  for (let m = PLACEHOLDER.exec(p); m; m = PLACEHOLDER.exec(p)) {
    src += p.slice(last, m.index).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (m[0] === '**' ? '.*' : '[^/]*');
    last = m.index + m[0].length;
  }
  src += p.slice(last).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${src}${dirLike ? '(/.*)?' : ''}$`);
}

const dirLikeTemplate = (path: string): boolean => path.endsWith('/') || !(path.split('/').pop() ?? '').includes('.');

/**
 * What `git check-ignore` is asked for a ref. A file: itself. A directory: itself with a trailing `/`. A template:
 * each placeholder as `x`, PLUS one query per tracked directory its folder part matches, with the file part kept (or
 * `x` per placeholder in it): `art/meshy/inf-squad-*-01a10ddb/model.glb` asks for
 * `art/meshy/inf-squad-20261005-01a10ddb/model.glb` when that folder holds a tracked `task.json`, so a per-folder
 * ignore line is seen. Pure: `tracked` is data.
 */
export function ignoreQueries(ref: InputRef, tracked: readonly string[]): string[] {
  if (ref.shape === 'file') return [ref.path];
  if (ref.shape === 'dir') return [ref.path.endsWith('/') ? ref.path : `${ref.path}/`];
  const dirLike = dirLikeTemplate(ref.path);
  const probe = ref.path.replace(PLACEHOLDER, 'x');
  const out = new Set<string>([dirLike && !probe.endsWith('/') ? `${probe}/` : probe]);
  const bare = ref.path.replace(/\/$/, '');
  const cut = bare.lastIndexOf('/');
  const folder = dirLike ? bare : bare.slice(0, cut);
  const file = dirLike ? '' : bare.slice(cut + 1).replace(PLACEHOLDER, 'x');
  if (shapeOf(`${folder}/`) === 'template') {
    const re = templateRegex(folder, false);
    const dirs = new Set<string>();
    for (const t of tracked) for (let k = t.indexOf('/'); k > 0; k = t.indexOf('/', k + 1)) dirs.add(t.slice(0, k));
    for (const d of [...dirs].sort()) if (re.test(d)) out.add(file ? `${d}/${file}` : `${d}/`);
  }
  return [...out];
}

function isIgnored(query: string, ignored: ReadonlySet<string>): boolean {
  if (ignored.has(query)) return true;
  const segs = query.replace(/\/$/, '').split('/');
  for (let k = 1; k <= segs.length; k++) if (ignored.has(`${segs.slice(0, k).join('/')}/`)) return true;
  return false;
}

/**
 * Class one input from git facts alone, with the instance counts of a directory or template. PURE: `tracked` and
 * `ignored` are data, never the disk.
 */
export function classifyDetail(
  ref: InputRef,
  tracked: readonly string[],
  ignored: ReadonlySet<string>,
): { cls: InputClass; instances?: { tracked: number; ignored: number } } {
  if (ref.kind === 'absolute' || ref.kind === 'home') return { cls: 'outside' };
  if (ref.shape === 'file') {
    if (tracked.includes(ref.path)) return { cls: 'tracked' };
    return { cls: ignoreQueries(ref, tracked).some((q) => isIgnored(q, ignored)) ? 'ignored' : 'untracked-absent' };
  }
  let nTracked: number;
  if (ref.shape === 'dir') {
    const prefix = `${ref.path.replace(/\/$/, '')}/`;
    nTracked = tracked.filter((t) => t.startsWith(prefix)).length;
  } else {
    const re = templateRegex(ref.path, dirLikeTemplate(ref.path));
    nTracked = tracked.filter((t) => re.test(t)).length;
  }
  const trackedSet = new Set(tracked);
  const nIgnored = ignoreQueries(ref, tracked).filter((q) => !trackedSet.has(q) && isIgnored(q, ignored)).length;
  const cls: InputClass = nTracked > 0 && nIgnored > 0 ? 'mixed' : nTracked > 0 ? 'tracked' : nIgnored > 0 ? 'ignored' : 'untracked-absent';
  return { cls, instances: { tracked: nTracked, ignored: nIgnored } };
}

export function classifyInput(ref: InputRef, tracked: readonly string[], ignored: ReadonlySet<string>): InputClass {
  return classifyDetail(ref, tracked, ignored).cls;
}

// ---------------------------------------------------------------------------------------------------------------
// Writers and their GLBs
// ---------------------------------------------------------------------------------------------------------------

/** Output cue on a CODE line: an output identifier, a write call or `export_scene` (not `filepath=`: imports use it). */
export const CODE_CUE =
  /\bOUT(?:_\w*)?\b|\b\w+_OUT\b|\bout(?:_\w*)?\b|\bout[A-Z]\w*|\b[a-z]\w*Out\b|--out|\b[Oo]utput\w*|\bOUTPUT\w*|\bdest\w*|\bDEST\w*|\bdst\b|\b[Ww]rite\w*|\bWRITE\w*|\b[Ss]ave\w*|export_scene/;
/**
 * Output cue on a HEADER prose line: a verb saying the script itself writes the path. Deliberately not `export`,
 * `exported`, `written` or `out`, which prose uses about other files ("a GLB exported at 6.32 m", "turned out").
 */
export const PROSE_CUE =
  /\b(?:[Ww]rites|[Ww]rote|[Ww]riting|[Ww]ritten to|[Oo]utputs?|[Rr]egenerates?|[Oo]verwrites?|[Rr]eplac(?:es|ing)|[Ee]xports|[Ss]aves)\b|\bin[- ]place\b|--out(?:put)?\b/;
/** A write primitive somewhere in the text. */
export const WRITE_PRIMITIVE =
  /export_scene\.gltf|\bopen\([^)\n]*,\s*["'](?:w|wb|a)["']|\.write\(|\.write_bytes\(|\.write_text\(|\bshutil\.(?:copy\w*|move)\(|\bos\.(?:replace|rename)\(|\bwriteFile(?:Sync)?\(|\bcopyFile(?:Sync)?\(|\brenameSync\(|\bwriteBinary\(|(?:^|\n)\s*(?:cp|mv)\s|[^>=-]>\s*["'$]?[\w./]/;

/** Strip the TypeScript `export` keyword so `export const DIR = 'art/meshes'` is not a cue. */
const cueText = (line: string): string =>
  line.replace(/^\s*export\s+(?=(?:const|let|var|function|async|default|type|interface|class|enum)\b|\{|\*)/, '');

export function isCandidateScript(path: string): boolean {
  return path.startsWith('tools/') && SCRIPT_EXT.test(path) && !TEST_FILE.test(path) && !SELF.includes(path);
}

/**
 * Per line, is it PROSE (a comment, or inside a docstring or block comment); and the end of the HEADER, the first
 * line that is neither prose, blank, a shebang nor a coding line. Line-level: a code line with a trailing comment is
 * code. Pure.
 */
export function proseLines(path: string, text: string): { prose: boolean[]; headerEnd: number } {
  const lines = text.split('\n');
  const prose: boolean[] = [];
  const py = path.endsWith('.py');
  const sh = path.endsWith('.sh');
  let triple: string | null = null;
  let block = false;
  for (const line of lines) {
    const t = line.trim();
    if (py) {
      prose.push(triple !== null || t.startsWith('#') || /^[rRbBuUfF]{0,2}("""|''')/.test(t));
      const re = /"""|'''/g;
      for (let m = re.exec(line); m; m = re.exec(line)) {
        if (triple === null) triple = m[0];
        else if (triple === m[0]) triple = null;
      }
    } else if (sh) {
      prose.push(t.startsWith('#') && !t.startsWith('#!'));
    } else {
      prose.push(block || t.startsWith('//') || t.startsWith('/*') || t.startsWith('*'));
      if (!block && t.includes('/*') && !t.slice(t.indexOf('/*') + 2).includes('*/')) block = true;
      else if (block && t.includes('*/')) block = false;
    }
  }
  let headerEnd = 0;
  for (; headerEnd < lines.length; headerEnd++) {
    const t = (lines[headerEnd] ?? '').trim();
    if (!(prose[headerEnd] || t === '' || t.startsWith('#!') || /^#.*coding[:=]/.test(t))) break;
  }
  return { prose, headerEnd };
}

/** Blank out quoted literals on one line (keeping length), so brackets inside strings do not count. */
const blankStrings = (line: string): string => line.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, (m) => ' '.repeat(m.length));

interface Statement {
  text: string;
  from: number;
  to: number;
}

/**
 * CODE lines grouped into statements: a line joins the next while a `(` or `[` is open or it ends in `\\`. Braces do
 * not join, so a function body is many statements, not one.
 */
function statements(lines: readonly string[], prose: readonly boolean[], hashComments: boolean): Statement[] {
  const out: Statement[] = [];
  let cur: Statement | null = null;
  let depth = 0;
  for (let n = 0; n < lines.length; n++) {
    if (prose[n] && cur === null) continue;
    const line = lines[n] ?? '';
    if (cur === null) cur = { text: line, from: n, to: n };
    else {
      cur.text += `\n${line}`;
      cur.to = n;
    }
    // Strings blanked, then a trailing comment cut, so `x = f(a)  # see (b` does not hold the statement open.
    const blanked = blankStrings(line);
    const cut = blanked.search(hashComments ? /#/ : /\/\//);
    const bare = cut >= 0 ? blanked.slice(0, cut) : blanked;
    for (const ch of bare) {
      if (ch === '(' || ch === '[') depth++;
      else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    }
    if (depth === 0 && !line.trimEnd().endsWith('\\')) {
      out.push(cur);
      cur = null;
    }
  }
  if (cur) out.push(cur);
  return out;
}

/** The top-level arguments of the call whose `(` is at `open` in `s`. */
function callArgs(s: string, open: number): string[] {
  const args: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = open + 1;
  for (let k = open + 1; k < s.length; k++) {
    const ch = s[k] ?? '';
    if (quote) {
      if (ch === '\\') k++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') quote = ch;
    else if (ch === '(' || ch === '[' || ch === '{') depth++;
    else if (ch === ')' || ch === ']' || ch === '}') {
      if (depth === 0) {
        args.push(s.slice(start, k));
        return args;
      }
      depth--;
    } else if (ch === ',' && depth === 0) {
      args.push(s.slice(start, k));
      start = k + 1;
    }
  }
  args.push(s.slice(start));
  return args;
}

/**
 * The DESTINATION expressions of the write calls in a statement: `writeFile(Sync)(D, …)`, `x.write(D, doc)` (two or
 * more arguments, gltf-transform's `io.write`; a one-argument `fh.write(bytes)` writes to a handle), `copyFile(Sync)`,
 * `renameSync`, `cpSync`, `shutil.copy*`, `shutil.move`, `os.replace`, `os.rename` (second argument),
 * `open(D, "w…")`, `D.write_bytes(`/`D.write_text(`, and `export_scene.gltf(filepath=D, …)` (or the first argument of a
 * `**kwargs(D, …)` spread; never `export_copyright=CREDIT`, whose text may name the GLB it was derived from).
 */
export function writeDestinations(stmt: string): string[] {
  const out: string[] = [];
  const calls: [RegExp, (a: string[]) => string[]][] = [
    [/\b(?:writeFileSync|writeFile|appendFileSync)\s*\(/g, (a) => a.slice(0, 1)],
    [/(?<![\w.])\w+\.write\s*\(/g, (a) => (a.length >= 2 ? a.slice(0, 1) : [])],
    [/\b(?:copyFileSync|copyFile|renameSync|cpSync|shutil\.copy\w*|shutil\.move|os\.replace|os\.rename)\s*\(/g, (a) => a.slice(1, 2)],
    [/(?<![\w.])open\s*\(/g, (a) => (/^\s*(?:mode\s*=\s*)?["'][^"']*[wax]/.test(a[1] ?? '') ? a.slice(0, 1) : [])],
    [
      /export_scene\.gltf\s*\(/g,
      (a) => {
        const fp = a.find((x) => /^\s*filepath\s*=/.test(x));
        if (fp) return [fp];
        const spread = a.find((x) => /^\s*\*\*/.test(x)); // `**gltf_kwargs(out_path, CREDIT)`: its first argument
        const open = spread?.indexOf('(') ?? -1;
        return spread && open >= 0 ? callArgs(spread, open).slice(0, 1) : a.slice(0, 1);
      },
    ],
  ];
  for (const [re, pick] of calls) {
    re.lastIndex = 0;
    for (let m = re.exec(stmt); m; m = re.exec(stmt)) out.push(...pick(callArgs(stmt, m.index + m[0].length - 1)));
  }
  const recv = /([A-Za-z_]\w*)\.write_(?:bytes|text)\s*\(/g;
  for (let m = recv.exec(stmt); m; m = recv.exec(stmt)) out.push(m[1] ?? '');
  return out;
}

/** A function definition: Python `def f(`, TS `function f(`, `const f = (async) (`. */
const DEF = /^\s*(?:async\s+)?def\s+(\w+)\s*\(|^\s*(?:export\s+)?(?:async\s+)?function\*?\s+(\w+)\s*\(|^\s*(?:export\s+)?(?:const|let)\s+(\w+)\s*(?::[^=]+)?=\s*(?:async\s*)?\(/;
const ASSIGN = /(?<![\w.=!<>:])([A-Za-z_]\w*)\s*(?::\s*[\w.[\]|<>' ]+?)?\s*=(?![=>])|(?<![\w.])([A-Za-z_]\w*)\s*:\s*(?=[\w.]+\()/g;
const wordsIn = (s: string): string[] => [...blankStrings(s).matchAll(/(?<![\w.])[A-Za-z_]\w*/g)].map((m) => m[0]);

/**
 * `art/meshes` outputs found by FLOW: an identifier assigned from an `art/meshes` mention (`const VEHICLES =
 * path.join(REPO, 'art', 'meshes', 'vehicles')`), or from an expression holding such an identifier (`dir = VEHICLES`,
 * `file = path.join(dir, …)`, `{ file: path.join(VEHICLES, …) }`), that reaches a write call's DESTINATION
 * (`writeDestinations`). Names, not scopes, with one concession to scope: a function's PARAMETERS are bound at its
 * definition from their defaults (`dir = VEHICLES`) and from every call that passes a tainted value in that position
 * (`graftFile(file, …)`), else cleared, so a parameter that merely shares a name with an `art/meshes` variable
 * elsewhere is not tainted. Two passes over the code statements in file order, so a call below a definition feeds it.
 * A rebinding from an expression with no source clears the name (an object property `file: …` does not). A keyword
 * argument's name (`filepath=`) is never a value. Pure.
 */
export function flowOutputs(path: string, text: string): string[] {
  const lines = text.split('\n');
  const { prose } = proseLines(path, text);
  const stmts = statements(lines, prose, /\.(py|sh)$/.test(path));
  const meshesIn = (s: string): string[] => pathMentions(s).filter((m) => kindOf(m.path) === 'art/meshes').map((m) => m.path);
  const taint = new Map<string, Set<string>>();
  const sourcesOf = (expr: string, except = ''): Set<string> => {
    const src = new Set<string>(meshesIn(expr));
    for (const w of wordsIn(expr)) if (w !== except) for (const p of taint.get(w) ?? []) src.add(p);
    return src;
  };
  // Function definitions, so a tainted ARGUMENT taints its parameter (`graftFile(file, …)` → `graftFile(file: string)`).
  const defs = new Map<number, { fn: string; params: { name: string; dflt: string }[] }>();
  stmts.forEach((st, k) => {
    const d = DEF.exec(st.text);
    if (!d) return;
    const fn = d[1] ?? d[2] ?? d[3] ?? '';
    const params = callArgs(st.text, d.index + d[0].length - 1).map((a) => {
      const name = /^\s*(?:\*{0,2})([A-Za-z_]\w*)/.exec(a)?.[1] ?? '';
      const eq = blankStrings(a).search(/=(?![=>])/);
      return { name, dflt: eq >= 0 ? a.slice(eq + 1) : '' };
    });
    defs.set(k, { fn, params });
  });
  const fnNames = new Set([...defs.values()].map((d) => d.fn));
  const paramTaint = new Map<string, Map<number, Set<string>>>();
  const out = new Set<string>();
  for (let pass = 0; pass < 2; pass++) {
    stmts.forEach((st, k) => {
      const def = defs.get(k);
      if (def) {
        // A parameter is bound from its default and from every call that passes it a tainted value; else cleared.
        def.params.forEach((p, i) => {
          if (!p.name) return;
          const src = sourcesOf(p.dflt);
          for (const x of paramTaint.get(def.fn)?.get(i) ?? []) src.add(x);
          if (src.size > 0) taint.set(p.name, src);
          else taint.delete(p.name);
        });
        return;
      }
      for (const dest of writeDestinations(st.text)) {
        // A keyword argument's NAME is not a value: `export_scene.gltf(filepath=out)` writes `out`.
        for (const p of sourcesOf(dest.replace(/^\s*\*{0,2}[A-Za-z_]\w*\s*=(?!=)/, ''))) out.add(p);
      }
      const call = /(?<![\w.])([A-Za-z_]\w*)\s*\(/g;
      for (let c = call.exec(st.text); c; c = call.exec(st.text)) {
        const fn = c[1] ?? '';
        if (!fnNames.has(fn)) continue;
        const params = [...defs.values()].find((d) => d.fn === fn)?.params ?? [];
        callArgs(st.text, c.index + c[0].length - 1).forEach((a, i) => {
          const kw = /^\s*([A-Za-z_]\w*)\s*=(?!=)/.exec(a);
          const idx = kw ? params.findIndex((p) => p.name === kw[1]) : i;
          const src = sourcesOf(kw ? a.slice(kw[0].length) : a);
          if (idx < 0 || src.size === 0) return;
          const per = paramTaint.get(fn) ?? new Map<number, Set<string>>();
          per.set(idx, new Set([...(per.get(idx) ?? []), ...src]));
          paramTaint.set(fn, per);
        });
      }
      ASSIGN.lastIndex = 0;
      const bare = blankStrings(st.text);
      for (let m = ASSIGN.exec(bare); m; m = ASSIGN.exec(bare)) {
        const target = m[1] ?? m[2] ?? '';
        const src = sourcesOf(st.text.slice(m.index + m[0].length), target);
        if (src.size > 0) taint.set(target, new Set([...(taint.get(target) ?? []), ...src]));
        else if (m[1] !== undefined) taint.delete(target); // a rebinding clears; an object property (`file: …`) does not
      }
    });
  }
  return [...out].sort();
}

/** In the header, an in-place verb: the script rewrites the file its usage line hands it. */
const IN_PLACE_VERB = /\bin[- ]place\b|\b[Rr]ewrites?\b|\b[Oo]verwrites?\b|\b[Pp]atch(?:es)?\b|\b[Pp]aints?\b[^\n]*\binto\b/;
/** The verbs that make a header's FIRST line a statement of what the script writes. */
const SUMMARY_VERB = /^[\s#/*"'`rRbBuUfF]*(?:Build|Builds|Make|Makes|Create|Creates|Generate|Generates|Produce|Produces|Export|Exports|Write|Writes|Bake|Bakes|Import|Imports)\b/;

/**
 * `art/meshes` outputs the HEADER states: (a) the first prose line opens with a making verb (`Build `art/meshes/x.glb`
 * from …`) and names the path; (b) a usage line runs this very script (its own repo path) with an `art/meshes`
 * argument, and the header holds an in-place verb (`rewrites`, `overwrites`, `patches`, `paints … into`,
 * `in place`). Pure.
 */
export function headerOutputs(path: string, text: string, mentions: readonly Mention[] = pathMentions(text)): string[] {
  const lines = text.split('\n');
  const { prose, headerEnd } = proseLines(path, text);
  const first = prose.findIndex((p, n) => p && n < headerEnd && /\w/.test(lines[n] ?? ''));
  const header = lines.slice(0, headerEnd).join('\n');
  const out = new Set<string>();
  for (const m of mentions) {
    if (kindOf(m.path) !== 'art/meshes' || m.line < 0 || m.line >= headerEnd) continue;
    const line = lines[m.line] ?? '';
    if (m.line === first && SUMMARY_VERB.test(line)) out.add(m.path);
    const self = line.indexOf(path);
    if (self >= 0 && line.indexOf(m.path, self + path.length) > self && IN_PLACE_VERB.test(header)) out.add(m.path);
  }
  return [...out].sort();
}

/**
 * The `art/meshes` paths a script writes; [] when it is not a writer (see the header). The union of the cued
 * mentions, `flowOutputs` and `headerOutputs`, only for a text with a write primitive. Pure.
 */
export function writesArtMeshes(path: string, text: string, mentions: readonly Mention[] = pathMentions(text)): string[] {
  if (!WRITE_PRIMITIVE.test(text)) return [];
  const lines = text.split('\n');
  const { prose, headerEnd } = proseLines(path, text);
  const cued = (n: number): boolean => {
    const here = cueText(lines[n] ?? '');
    const before = n > 0 ? cueText(lines[n - 1] ?? '') : '';
    if (!prose[n]) return CODE_CUE.test(here) || (n > 0 && !prose[n - 1] && CODE_CUE.test(before));
    return n < headerEnd && (PROSE_CUE.test(here) || PROSE_CUE.test(before));
  };
  const out = new Set<string>([...flowOutputs(path, text), ...headerOutputs(path, text, mentions)]);
  for (const m of mentions) if (kindOf(m.path) === 'art/meshes' && cued(m.line)) out.add(m.path);
  return [...out].sort();
}

/** A GLB file name built from a template: `{x}.glb`, `${x}.glb`, `<x>.glb`, with any literal around the placeholders. */
const TEMPLATED_GLB_NAME = /[\w-]*(?:(?:\$?\{[^}\s/]*\}|<[^>\s/]*>)[\w-]*)+\.glb\b/g;
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const folderOf = (p: string): string => p.slice(0, p.lastIndexOf('/'));

/** The tracked GLBs a writer's outputs claim, by tier (see the header). Pure. */
export function claimGlbs(text: string, outputs: readonly string[], trackedGlbs: readonly string[]): { glb: string; tier: ClaimTier }[] {
  const files = new Set<string>();
  const folders = new Set<string>();
  const templates: { folder: string; name: string }[] = [];
  for (const o of outputs) {
    const shape = shapeOf(o);
    if (shape === 'file') files.add(o);
    else if (shape === 'dir') folders.add(o.replace(/\/$/, ''));
    else {
      const folder = folderOf(o);
      if (shapeOf(`${folder}/`) === 'template') continue; // a templated folder (`art/meshes/**/x.glb`) names no folder
      folders.add(folder);
      templates.push({ folder, name: o.slice(folder.length + 1) });
    }
  }
  // A folder that holds a FILE output is that file's folder, nothing more: no name or template claims in it.
  const fileFolders = new Set([...files].map(folderOf));
  // A templated GLB name the text builds (`f"{figure}.glb"`, `${id}.glb`, `<id>.glb`) stands for a template in every
  // DIRECTORY output's folder.
  const implicit = [...new Set([...text.matchAll(TEMPLATED_GLB_NAME)].map((m) => m[0]))];
  for (const o of outputs) if (shapeOf(o) === 'dir') for (const name of implicit) templates.push({ folder: o.replace(/\/$/, ''), name });
  const claims: { glb: string; tier: ClaimTier }[] = [];
  for (const g of trackedGlbs) {
    if (files.has(g)) {
      claims.push({ glb: g, tier: 'path' });
      continue;
    }
    const folder = folderOf(g);
    if (!folders.has(folder) || fileFolders.has(folder)) continue;
    const name = g.slice(folder.length + 1);
    if (new RegExp(`(?<![\\w-])${esc(name)}(?![\\w-])`).test(text)) {
      claims.push({ glb: g, tier: 'name' });
      continue;
    }
    if (templates.some((t) => t.folder === folder && templateClaims(t.name, name, text))) claims.push({ glb: g, tier: 'template' });
  }
  return claims;
}

/**
 * Does the file-name template `tname` claim the GLB file name `name`? It must match, and either the template's
 * literal prefix is 3+ characters or its first placeholder's value is a quoted literal in the text.
 */
export function templateClaims(tname: string, name: string, text: string): boolean {
  PLACEHOLDER.lastIndex = 0;
  const first = PLACEHOLDER.exec(tname);
  if (!first) return false;
  const prefix = tname.slice(0, first.index);
  let src = '';
  let last = 0;
  PLACEHOLDER.lastIndex = 0;
  for (let m = PLACEHOLDER.exec(tname); m; m = PLACEHOLDER.exec(tname)) {
    src += `${esc(tname.slice(last, m.index))}([^/]*)`;
    last = m.index + m[0].length;
  }
  const hit = new RegExp(`^${src}${esc(tname.slice(last))}$`).exec(name);
  if (!hit) return false;
  return prefix.length >= 3 || new RegExp(`["'\\x60]${esc(hit[1] ?? '')}["'\\x60]`).test(text);
}

const NON_TRACKED: ReadonlySet<InputClass> = new Set(['mixed', 'ignored', 'untracked-absent', 'outside']);

export function verdictOf(inputs: readonly ClassifiedInput[]): Verdict {
  if (inputs.length === 0) return 'no-inputs';
  if (inputs.some((i) => NON_TRACKED.has(i.cls))) return 'non-tracked';
  if (inputs.some((i) => i.shape !== 'file')) return 'tracked-by-dir';
  return 'tracked';
}

/** The whole census over script texts and git facts. PURE. */
export function census(scripts: readonly ScriptText[], facts: GitFacts): Census {
  const ignored = new Set(facts.ignored);
  const trackedGlbs = facts.tracked.filter((t) => t.startsWith('art/meshes/') && t.endsWith('.glb')).sort();
  const entries: ScriptEntry[] = [];
  for (const s of [...scripts].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    if (!isCandidateScript(s.path)) continue;
    const mentions = pathMentions(s.text);
    const outputs = writesArtMeshes(s.path, s.text, mentions);
    if (outputs.length === 0) continue;
    const inputs: ClassifiedInput[] = inputRefs(mentions).map((r) => ({ ...r, ...classifyDetail(r, facts.tracked, ignored) }));
    entries.push({ script: s.path, outputs, glbs: claimGlbs(s.text, outputs, trackedGlbs), inputs, verdict: verdictOf(inputs) });
  }
  const claimCount = new Map<string, number>();
  for (const e of entries) if (e.verdict === 'non-tracked') for (const g of e.glbs) claimCount.set(g.glb, (claimCount.get(g.glb) ?? 0) + 1);
  const classCounts: Record<InputClass, number> = { tracked: 0, mixed: 0, ignored: 0, 'untracked-absent': 0, outside: 0 };
  const verdictCounts: Record<Verdict, number> = { 'non-tracked': 0, 'tracked-by-dir': 0, tracked: 0, 'no-inputs': 0 };
  for (const e of entries) {
    verdictCounts[e.verdict]++;
    for (const i of e.inputs) classCounts[i.cls]++;
  }
  return {
    entries,
    nonTrackedGlbs: [...claimCount.keys()].sort(),
    doubleClaimed: [...claimCount].filter(([, n]) => n > 1).map(([g]) => g).sort(),
    classCounts,
    verdictCounts,
  };
}

/** PR 2360's rough-grep definition: listed scripts with an `art/blend` or absolute input, and the GLBs they claim. */
export function blendOrAbsolute(c: Census): { scripts: string[]; glbs: string[] } {
  const scripts = c.entries.filter((e) => e.inputs.some((i) => i.kind === 'art/blend' || i.kind === 'absolute'));
  const glbs = new Set<string>();
  for (const e of scripts) for (const g of e.glbs) glbs.add(g.glb);
  return { scripts: scripts.map((e) => e.script), glbs: [...glbs].sort() };
}

const short = (g: string): string => g.replace(/^art\/meshes\//, '');

export function formatCensus(c: Census): string {
  const out: string[] = [];
  out.push('Generator input census (GH-2366): tracked tools/ scripts that write art/meshes, and the inputs their text names.');
  out.push('Classes come from git ls-files and git check-ignore only. Report only; exit 0.');
  out.push('');
  for (const e of c.entries) {
    const tiers: Record<ClaimTier, number> = { path: 0, name: 0, template: 0 };
    for (const g of e.glbs) tiers[g.tier]++;
    out.push(`## ${e.script}  [${e.verdict}]`);
    out.push(`   writes: ${e.outputs.join(', ')}`);
    out.push(
      `   GLBs: ${e.glbs.length}` +
        (e.glbs.length ? ` (path ${tiers.path}, name ${tiers.name}, template ${tiers.template}): ${e.glbs.map((g) => short(g.glb)).join(' ')}` : ''),
    );
    if (e.inputs.length === 0) out.push('   inputs: none named');
    for (const i of e.inputs) {
      const n = i.instances ? `  (tracked ${i.instances.tracked}, ignored ${i.instances.ignored})` : '';
      out.push(`   ${i.cls.padEnd(16)} ${i.kind.padEnd(9)} ${i.shape.padEnd(8)} ${i.path}${n}`);
    }
    out.push('');
  }
  const nonTracked = c.entries.filter((e) => e.verdict === 'non-tracked');
  const byDirGlbs = new Set<string>();
  for (const e of c.entries) if (e.verdict === 'tracked-by-dir') for (const g of e.glbs) byDirGlbs.add(g.glb);
  const scriptsWith = (cls: InputClass) => c.entries.filter((e) => e.inputs.some((i) => i.cls === cls)).length;
  const rough = blendOrAbsolute(c);
  out.push('## Summary');
  out.push(`scripts listed: ${c.entries.length}`);
  out.push(
    `verdicts: non-tracked ${c.verdictCounts['non-tracked']}, tracked-by-dir ${c.verdictCounts['tracked-by-dir']}, ` +
      `tracked ${c.verdictCounts.tracked}, no-inputs ${c.verdictCounts['no-inputs']}`,
  );
  out.push(
    `input refs by class: tracked ${c.classCounts.tracked}, mixed ${c.classCounts.mixed}, ignored ${c.classCounts.ignored}, ` +
      `untracked-absent ${c.classCounts['untracked-absent']}, outside ${c.classCounts.outside}`,
  );
  out.push(
    `scripts with at least one input of the class: mixed ${scriptsWith('mixed')}, ignored ${scriptsWith('ignored')}, ` +
      `untracked-absent ${scriptsWith('untracked-absent')}, outside ${scriptsWith('outside')}`,
  );
  const perScript = nonTracked.reduce((n, e) => n + e.glbs.length, 0);
  out.push(
    `GLBs behind non-tracked scripts: ${c.nonTrackedGlbs.length} distinct tracked GLBs, a FLOOR: paths built from variables are invisible ` +
      `(${perScript} per-script claims; ` +
      `${c.doubleClaimed.length} claimed by two or more: ${c.doubleClaimed.map(short).join(' ') || 'none'})`,
  );
  out.push(`non-tracked scripts claiming no tracked GLB: ${nonTracked.filter((e) => e.glbs.length === 0).map((e) => e.script).join(' ') || 'none'}`);
  out.push(`GLBs behind tracked-by-dir scripts (a directory ref reads tracked; the file opened may be ignored): ${byDirGlbs.size}`);
  out.push(`like-for-like with PR 2360's rough grep (an art/blend or absolute input): ${rough.scripts.length} scripts, ${rough.glbs.length} GLBs`);
  return out.join('\n');
}

function git(root: string, args: string[], input?: string): string {
  const r = spawnSync('git', ['-C', root, ...args], { input, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  // check-ignore exits 1 when nothing is ignored: an answer, not an error.
  if (r.status !== 0 && !(args[0] === 'check-ignore' && r.status === 1)) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

if (isMain(import.meta.url, process.argv[1])) {
  try {
    const root = execFileSync('git', ['-C', import.meta.dirname, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
    const tracked = git(root, ['ls-files', '-z']).split('\0').filter(Boolean);
    const scripts: ScriptText[] = tracked.filter(isCandidateScript).map((p) => {
      try {
        return { path: p, text: readFileSync(join(root, p), 'utf8') };
      } catch (e) {
        throw new Error(`cannot read ${p}: ${(e as Error).message}`, { cause: e });
      }
    });
    const queries = new Set<string>();
    for (const s of scripts) for (const r of inputRefs(pathMentions(s.text))) if (r.kind !== 'absolute' && r.kind !== 'home') for (const q of ignoreQueries(r, tracked)) queries.add(q);
    const ignored = git(root, ['check-ignore', '--stdin', '-z'], `${[...queries].join('\0')}\0`).split('\0').filter(Boolean);
    console.log(formatCensus(census(scripts, { tracked, ignored })));
  } catch (e) {
    // On stdout, so a failed run can never be read as an empty census.
    console.log(`census failed: ${(e as Error).message.split('\n')[0]}`);
  }
  process.exitCode = 0;
}
