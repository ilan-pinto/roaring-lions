// GH-1927: the bless writes ONLY the scenarios it blessed onto dev's tip.
//
// `visual-baseline-bless.yml` builds its review branch (or its direct commit) on dev's current tip, but used to copy the dispatched ref's WHOLE
// `tools/golden-baselines/` directory over it. A bless dispatched on a branch that predates another bless on dev then put every picture that
// other bless changed back to the old one (PR 1878's `rubble`, PR 1903's `vehicle`, `kitted`, `graded` and `fogged`, 30 Nov 2026). This module is the
// narrow copy: given the capture (the directory the three runs left, parked outside the work tree) and the paths `git status` reported changed
// against the dispatched ref, it works out the blessed set and writes into the target (dev's work tree) only
//
//   1. the blessed PNGs, byte for byte from the capture;
//   2. in each environment directory the capture touched, a merge into DEV'S manifest: the header (commit, blessedAt, reason, and the rest of the
//      capture's non-scenario fields) from the capture, and the capture's entry for each blessed scenario. Every other scenario entry is dev's own.
//
// Every other file in the target is left exactly as dev has it. The blessed set is the PNGs the capture CHANGED against the dispatched ref, plus the
// `scenario` ids the dispatcher named (an unchanged picture the dispatcher asked for is still re-blessed from the capture). An environment directory
// that dev does not have at all (no directory: the first bless on a new runner) is copied whole: nothing there is dev's to protect.
//
// The old way's silent failure is also reported, on stdout as workflow commands: any capture file OUTSIDE the blessed set whose bytes differ from dev's is
// a baseline the dispatched ref is behind dev on; it is left as dev has it, and a `::warning::` names it (the issue's option 3, as a notice and not a
// refusal: the file is safe either way, so refusing would only add a round trip whenever dev moves).
//
// Node built-ins only, so the workflow step needs no `pnpm install` for it. Tested by tools/src/ci/bless-scoped.test.ts, and by running the real step
// in tools/src/ci/bless-commit-step.test.ts.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The `git status --porcelain --untracked-files=all -- tools/golden-baselines` lines, as paths relative to `tools/golden-baselines/`. */
export function changedPaths(porcelain, root = 'tools/golden-baselines/') {
  const out = [];
  for (const line of String(porcelain).split('\n')) {
    if (line.trim() === '') continue;
    let p = line.slice(3).trim();
    const arrow = p.indexOf(' -> ');
    if (arrow >= 0) p = p.slice(arrow + 4);
    p = p.replace(/^"|"$/g, '');
    if (p.startsWith(root)) out.push(p.slice(root.length));
  }
  return out;
}

const envOf = (rel) => rel.split('/')[0];
const isPng = (rel) => rel.endsWith('.png') && rel.split('/').length === 2;

/** Every file under `dir`, as paths relative to it, sorted. */
function walk(dir, prefix = '') {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const rel = prefix === '' ? name : `${prefix}/${name}`;
    if (statSync(full).isDirectory()) out.push(...walk(full, rel));
    else out.push(rel);
  }
  return out;
}

/**
 * The blessed set. `changed` are the paths (relative to the baselines root) the capture changed against the dispatched ref; `scenario` is the
 * dispatcher's comma-separated ids (or blank); `stashFiles` lists the capture. Returns the blessed PNGs (`env/id.png`), the environments the capture
 * touched, and any named scenario the capture holds no PNG for.
 */
export function blessedSet({ changed, scenario, stashFiles }) {
  const envs = [...new Set(changed.map(envOf))].sort();
  const pngs = new Set(changed.filter(isPng));
  const ids = String(scenario ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '');
  const missing = [];
  for (const id of ids) {
    let found = false;
    for (const env of envs) {
      const rel = `${env}/${id}.png`;
      if (stashFiles.includes(rel)) {
        pngs.add(rel);
        found = true;
      }
    }
    if (!found) missing.push(id);
  }
  return { pngs: [...pngs].sort(), envs, missing };
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const writeJson = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n');

/**
 * Writes the blessed set from `stash` onto `target` (both baselines roots). Returns what it did, and the warnings and notices to print.
 * @param {{ stash: string, target: string, changed: string[], scenario?: string }} o
 */
export function applyScopedBless({ stash, target, changed, scenario }) {
  const stashFiles = walk(stash);
  const { pngs, envs, missing } = blessedSet({ changed, scenario, stashFiles });
  const warnings = [];
  const notices = [];
  for (const id of missing) warnings.push(`the scenario "${id}" was named but the capture holds no ${id}.png in ${envs.join(', ') || 'any environment'}; nothing was written for it`);

  const wroteWhole = [];
  const manifestOf = (env) => `${env}/manifest.json`;
  for (const env of envs) {
    // An environment dev does not have: copy it whole (the first bless on a runner), there is nothing of dev's to keep.
    if (!existsSync(path.join(target, env))) {
      for (const rel of stashFiles.filter((f) => f.startsWith(`${env}/`))) {
        mkdirSync(path.dirname(path.join(target, rel)), { recursive: true });
        copyFileSync(path.join(stash, rel), path.join(target, rel));
      }
      wroteWhole.push(env);
    }
  }

  const written = [];
  for (const rel of pngs) {
    if (wroteWhole.includes(envOf(rel))) continue;
    if (!existsSync(path.join(stash, rel))) {
      warnings.push(`${rel} is in the changed set but not in the capture; left as dev has it`);
      continue;
    }
    mkdirSync(path.dirname(path.join(target, rel)), { recursive: true });
    copyFileSync(path.join(stash, rel), path.join(target, rel));
    written.push(rel);
  }

  const manifests = [];
  for (const env of envs) {
    if (wroteWhole.includes(env)) continue;
    const capturePath = path.join(stash, manifestOf(env));
    if (!existsSync(capturePath)) {
      warnings.push(`${manifestOf(env)} is not in the capture; dev's manifest is untouched`);
      continue;
    }
    const capture = readJson(capturePath);
    const devPath = path.join(target, manifestOf(env));
    // An environment dir dev holds without a manifest (not a state dev is ever in): start from an empty scenario map and take the capture's header.
    const dev = existsSync(devPath) ? readJson(devPath) : { scenarios: {} };
    const ids = pngs.filter((p) => envOf(p) === env).map((p) => path.basename(p, '.png'));
    // Header: the capture's, in the capture's key order. Scenarios: dev's, with the blessed ids replaced (or appended).
    const merged = {};
    for (const [k, v] of Object.entries(capture)) if (k !== 'scenarios') merged[k] = v;
    const scenarios = { ...dev.scenarios };
    for (const id of ids) {
      if (capture.scenarios && Object.hasOwn(capture.scenarios, id)) scenarios[id] = capture.scenarios[id];
      else warnings.push(`${manifestOf(env)}: the capture has no entry for the blessed scenario "${id}"; dev's entry is kept`);
    }
    merged.scenarios = scenarios;
    writeJson(path.join(target, manifestOf(env)), merged);
    manifests.push(manifestOf(env));
  }

  // Option 3 of GH-1927, as a notice: a capture file outside the blessed set that differs from dev's is a baseline the dispatched ref is behind dev on.
  const blessed = new Set([...pngs, ...envs.map(manifestOf)]);
  const behind = [];
  for (const rel of stashFiles) {
    if (blessed.has(rel) || wroteWhole.includes(envOf(rel))) continue;
    const devFile = path.join(target, rel);
    if (!existsSync(devFile)) continue;
    if (!readFileSync(path.join(stash, rel)).equals(readFileSync(devFile))) behind.push(rel);
  }
  if (behind.length > 0) {
    warnings.push(`the dispatched ref's baselines differ from dev's for ${behind.join(', ')}, outside what this bless names: they are left exactly as dev has them (merge dev into the branch to bring its own copy level)`);
  }
  if (wroteWhole.length > 0) notices.push(`environment ${wroteWhole.join(', ')} is new to dev: written whole`);
  return { written, manifests, wroteWhole, behind, warnings, notices, blessed: pngs };
}

function parseArgs(argv) {
  const out = {};
  for (const a of argv) {
    const m = /^--([a-z-]+)=(.*)$/s.exec(a);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

/** CLI: `node bless-scoped.mjs --stash=<dir> --target=<dir> --changes-file=<file> [--named=<csv>]`. Prints workflow commands; exit 1 on a usage error. */
export function main(argv, io = { log: (l) => console.log(l), err: (l) => console.error(l) }) {
  const a = parseArgs(argv);
  if (!a.stash || !a.target || !a['changes-file']) {
    io.err('usage: bless-scoped.mjs --stash=<dir> --target=<dir> --changes-file=<file> [--named=<csv>]');
    return 1;
  }
  const changed = changedPaths(readFileSync(a['changes-file'], 'utf8'));
  if (changed.length === 0) {
    io.err('bless-scoped: the changes file names no path under tools/golden-baselines: a bless with nothing changed is refused here, never silently widened to the whole directory');
    return 1;
  }
  const r = applyScopedBless({ stash: a.stash, target: a.target, changed, scenario: a.named });
  for (const w of r.warnings) io.log(`::warning title=Bless scoped::${w}`);
  for (const n of r.notices) io.log(`::notice title=Bless scoped::${n}`);
  // The capture changed paths, yet nothing was written (no picture, no manifest, no whole environment): the changed set matched no environment directory. A bless
  // that wrote nothing must not read as success, or the step would go on to say "unchanged" about a capture it never applied.
  if (r.written.length === 0 && r.manifests.length === 0 && r.wroteWhole.length === 0) {
    io.err(`bless-scoped: the changes file names ${changed.length} path(s) (${changed.slice(0, 5).join(', ')}) but the scoped write wrote nothing: none of them is a picture or a manifest in an environment directory`);
    return 1;
  }
  io.log(`bless-scoped: wrote ${r.written.length} picture(s) (${r.written.join(', ') || 'none'}) and ${r.manifests.length} manifest(s) onto dev's tip; every other baseline file is dev's own`);
  return 0;
}

/** True when this file is the process's entry point. `realpathSync` on both sides: Node resolves symlinks for `import.meta.url` but `argv[1]` keeps the path it was given, so on macOS (/var -> /private/var) a plain comparison was never equal and `main` never ran. */
function isEntryPoint() {
  if (process.argv[1] === undefined) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(path.resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  process.exitCode = main(process.argv.slice(2));
}
