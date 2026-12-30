// `pnpm factory:verify` (code factory design §3.1 S5, ruling Q11, build step 9): map the branch's changed paths to the
// gates they require, through ONE table (gate-matrix.json), and run them cheapest first, stopping at the first red.
//
// Everything that decides something is a pure function over strings, tested in tools/src/factory/verify.test.ts;
// `main` only reads git, spawns, and prints. The lead's rule: the gates CI owns (ui:routes, ui:shots, golden-baseline)
// are never run from here, and a matrix row that names one is refused before anything is planned.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { isMain } from '../is-main.mjs';
import { changedIndex, isCode, loadRepo, readersOf as indexReadersOf } from './file-readers.mjs';

export const MATRIX_PATH = new URL('./gate-matrix.json', import.meta.url);
export const FORBIDDEN_IN_CMD = ['ui:routes', 'ui:shots', 'golden-baseline'];

const PLAYER_FACING = ['data/units/**', 'data/missions/**', 'data/maps/**', 'packages/app/src/**', 'packages/sim/**', 'packages/render/**', 'packages/app/src/i18n/en.json'];
const NEXT_JSON = 'data/release-notes/next.json';
const NOTE_RE = /^Release-notes: none \((docs|tests|ci|tooling|flagged-off|never-shipped regression)\)/;

/** `**` crosses directories, `*` stays inside one, everything else is literal. */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      if (glob[i + 2] === '/') { re += '(?:.*/)?'; i += 2; } else { re += '.*'; i += 1; }
    } else if (c === '*') re += '[^/]*';
    else re += c.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}
export function globMatch(glob, path) {
  return globToRegExp(glob).test(path);
}

function porcelainEntries(porcelain) {
  const out = [];
  for (const line of porcelain.split('\n')) {
    if (line.length < 4) continue;
    let p = line.slice(3);
    const arrow = p.indexOf(' -> ');
    if (arrow >= 0) p = p.slice(arrow + 4);
    if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1);
    out.push({ status: line.slice(0, 2), path: p });
  }
  return out;
}
const lines = (s) => s.split('\n').map((l) => l.trim()).filter((l) => l !== '');

/** `git diff --name-only <base>...HEAD` plus `git status --porcelain -uall`: a diff cannot see a new file. */
export function changedPaths(diffNameOnly, porcelain) {
  const set = new Set(lines(diffNameOnly));
  for (const e of porcelainEntries(porcelain)) set.add(e.path);
  return [...set].sort();
}
/** Paths the branch adds: `git diff --name-only --diff-filter=A <base>...HEAD`, plus untracked or staged-new files. */
export function addedPaths(diffAdded, porcelain) {
  const set = new Set(lines(diffAdded));
  for (const e of porcelainEntries(porcelain)) if (e.status === '??' || e.status[0] === 'A') set.add(e.path);
  return [...set].sort();
}

/** Single-quote for display (and for anyone who pastes it): `'` becomes `'\\''`. Plain safe paths stay bare. */
export function shellQuote(s) {
  return /^[A-Za-z0-9_@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`;
}

function colocatedTest(path) {
  if (path.endsWith('.test.ts')) return path;
  const m = /^(.*)\.(?:ts|mjs)$/.exec(path);
  return m ? `${m[1]}.test.ts` : null;
}

/**
 * The ordered (cost ascending, then first appearance), de-duplicated gate list, each with the paths that triggered it.
 * `readersOf` gives the tests that read a path by path (file-readers.mjs, GH-2747); a `readers` gate runs them for a
 * changed path that is not code, and plans nothing for a path no test reads. The default reads none: `main` passes the
 * real index, and a test passes literals.
 * @param {readonly string[]} paths
 * @param {(path: string) => readonly string[]} [readersOf]
 */
export function planGates(paths, matrix, exists = existsSync, readersOf = () => []) {
  const byId = new Map();
  const tests = new Set();
  const readerTests = new Set();
  for (const path of paths) {
    for (const row of matrix.rows) {
      if (!globMatch(row.glob, path)) continue;
      for (const id of row.gates) {
        const def = matrix.gates[id];
        if (def.colocated) {
          const t = colocatedTest(path);
          if (!t || !exists(t)) continue;
          tests.add(t);
        }
        if (def.readers) {
          const rs = isCode(path) ? [] : readersOf(path);
          if (rs.length === 0) continue;
          for (const t of rs) readerTests.add(t);
        }
        let g = byId.get(id);
        if (!g) {
          g = { id, cmd: def.cmd, cost: def.cost, where: def.where, paths: [] };
          if (def.needs) g.needs = def.needs;
          byId.set(id, g);
        }
        if (!g.paths.includes(path)) g.paths.push(path);
      }
    }
  }
  const colo = byId.get('tests:colocated');
  if (colo) {
    // `argv` is what runs (no shell, so a path is one literal argument); `cmd` is only the line printed for the reader.
    const sorted = [...tests].sort();
    colo.argv = [...colo.cmd.split(/\s+/).filter((t) => t !== ''), ...sorted];
    colo.cmd = `${colo.cmd} ${sorted.map(shellQuote).join(' ')}`;
  }
  const readersGate = [...byId.values()].find((g) => matrix.gates[g.id].readers);
  if (readersGate) {
    // A test the colocated gate already runs is not run twice; if that leaves none, the gate goes.
    const sorted = [...readerTests].filter((t) => !tests.has(t)).sort();
    if (sorted.length === 0) byId.delete(readersGate.id);
    else {
      readersGate.argv = [...readersGate.cmd.split(/\s+/).filter((t) => t !== ''), ...sorted];
      readersGate.cmd = `${readersGate.cmd} ${sorted.map(shellQuote).join(' ')}`;
    }
  }
  return [...byId.values()].sort((a, b) => a.cost - b.cost);
}

/**
 * The readers the plan leaves out on purpose: the changed CODE paths that some test reads by path, and those tests
 * (GH-2747 skips them: a code path runs lint, typecheck and its colocated test, and main.ts alone has dozens of
 * source-pin readers). Printed, so the skip is said rather than silent; CI runs them all.
 * @param {readonly string[]} paths
 * @param {(path: string) => readonly string[]} readersOf
 */
export function skippedCodeReaders(paths, readersOf) {
  const code = paths.filter((p) => isCode(p) && readersOf(p).length > 0);
  return { paths: code, tests: [...new Set(code.flatMap((p) => readersOf(p)))].sort() };
}

/**
 * The domain skills (.claude/skills/) the changed paths call for, each with its paths, sorted by name. Advisory: whether
 * a skill was USED cannot be checked mechanically, so factory:verify names them and the reviewer checks the citations
 * (code factory design §9.8).
 */
export function skillsFor(paths, matrix) {
  const out = new Map();
  for (const row of matrix.skills ?? []) {
    for (const path of paths) {
      if (!globMatch(row.glob, path)) continue;
      for (const skill of row.skills) {
        if (!out.has(skill)) out.set(skill, []);
        if (!out.get(skill).includes(path)) out.get(skill).push(path);
      }
    }
  }
  return [...out.entries()].map(([skill, ps]) => ({ skill, paths: ps })).sort((a, b) => a.skill.localeCompare(b.skill));
}

/**
 * The reviewers (.claude/agents/) the changed paths call for, each with its paths, sorted by name. Advisory, like the
 * skills: the steward asks each named reviewer beside the usual one, and nothing here gates a merge (the physics review
 * design, ruled by the lead on 30 Nov: P1 advise, P3 on any art-related work).
 */
export function reviewsFor(paths, matrix) {
  const out = new Map();
  for (const row of matrix.reviews ?? []) {
    for (const path of paths) {
      if (!globMatch(row.glob, path)) continue;
      for (const reviewer of row.reviewers) {
        if (!out.has(reviewer)) out.set(reviewer, []);
        if (!out.get(reviewer).includes(path)) out.get(reviewer).push(path);
      }
    }
  }
  return [...out.entries()].map(([reviewer, ps]) => ({ reviewer, paths: ps })).sort((a, b) => a.reviewer.localeCompare(b.reviewer));
}

/** Every refusal and every dangling reference in the matrix, one line each. */
export function matrixProblems(matrix, io) {
  const out = [];
  for (const [id, def] of Object.entries(matrix.gates)) {
    for (const bad of FORBIDDEN_IN_CMD) {
      if (def.cmd.includes(bad)) out.push(`gate ${id} names ${bad}: CI runs it, never factory:verify`);
    }
    for (const m of def.cmd.matchAll(/\bpnpm ([^\s&|;]+)/g)) {
      if (!io.rootScripts.includes(m[1]) && !io.toolsScripts.includes(m[1])) out.push(`gate ${id}: pnpm ${m[1]} is in neither package.json`);
    }
    for (const tok of def.cmd.split(/\s+/)) {
      if (tok.includes('/') && /\.[a-z]+$|^packages\/|^tools\//.test(tok) && !io.exists(tok)) out.push(`gate ${id}: path ${tok} does not exist`);
    }
  }
  for (const row of matrix.rows) {
    for (const id of row.gates) if (!matrix.gates[id]) out.push(`row ${row.glob} names unknown gate ${id}`);
  }
  for (const row of matrix.skills ?? []) {
    for (const skill of row.skills) {
      if (!io.exists(`.claude/skills/${skill}/SKILL.md`)) out.push(`skills row ${row.glob} names unknown skill ${skill}`);
    }
  }
  for (const row of matrix.reviews ?? []) {
    for (const reviewer of row.reviewers) {
      if (!io.exists(`.claude/agents/${reviewer}.md`)) out.push(`reviews row ${row.glob} names unknown reviewer ${reviewer}`);
    }
  }
  return out;
}

const hasLine = (messages, re) => messages.some((m) => m.split('\n').some((l) => re.test(l)));

// Q8: a PR may write its own fragment instead of touching the hot next.json.
const FRAGMENT_RE = /^data\/release-notes\/next\.d\/GH-\d+\.json$/;

export function releaseNoteProblem(paths, commitMessages, nextJsonChanged) {
  if (nextJsonChanged || paths.includes(NEXT_JSON) || paths.some((p) => FRAGMENT_RE.test(p))) return null;
  const hit = paths.find((p) => PLAYER_FACING.some((g) => globMatch(g, p)));
  if (!hit) return null;
  if (hasLine(commitMessages, NOTE_RE)) return null;
  return `player-facing change (${hit}) but neither ${NEXT_JSON} nor a data/release-notes/next.d/GH-<issue>.json fragment is changed and no commit has a "Release-notes: none (docs|tests|ci|tooling|flagged-off|never-shipped regression)" line`;
}

export function falsificationProblem(added, commitMessages) {
  const hit = added.find((p) => p.endsWith('.test.ts') || p.startsWith('tools/src/ci/') || p.startsWith('tools/factory/'));
  if (!hit) return null;
  if (hasLine(commitMessages, /^falsified/i)) return null;
  return `the branch adds ${hit} but no commit message has a line starting "Falsified"`;
}

/**
 * A bad base must stop the run: `git diff` on an unresolvable ref prints nothing and the old code read that as "no changes", a pass.
 * @param {string} base
 * @param {(args: string[]) => { status: number | null }} runGit
 * @returns {string | null} a message, or null when the base is a commit
 */
export function baseProblem(base, runGit) {
  const r = runGit(['rev-parse', '--verify', '--quiet', `${base}^{commit}`]);
  return r.status === 0 ? null : `base "${base}" does not resolve to a commit (git rev-parse --verify failed); fetch it or pass --base=<ref>`;
}

/** Zero changed paths is a vacuous pass (usually a wrong base or a clean tree); refuse it unless the caller asked for it. */
export function emptyProblem(paths, allowEmpty) {
  if (paths.length > 0 || allowEmpty) return null;
  return 'no changed paths against the base, so nothing would be checked (a vacuous pass); check --base, or pass --allow-empty to accept it';
}

/** Run one planned gate. A gate with `argv` runs with no shell, so nothing in a path is interpreted. */
export function runGate(g, spawn = spawnSync) {
  return g.argv ? spawn(g.argv[0], g.argv.slice(1), { shell: false, stdio: 'inherit' }) : spawn(g.cmd, { shell: true, stdio: 'inherit' });
}

// ---- the thin shell ----
const git = (args) => {
  const r = spawnSync('git', args, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed (exit ${r.status}): ${(r.stderr ?? '').trim()}`);
  return r.stdout ?? '';
};
const scriptsOf = (file) => Object.keys(JSON.parse(readFileSync(file, 'utf8')).scripts ?? {});
const hasBlender = () => !spawnSync(process.env.BLENDER_BIN || 'blender', ['--version'], { stdio: 'ignore' }).error;

export function main(argv) {
  const baseArg = argv.find((a) => a.startsWith('--base='));
  const base = baseArg ? baseArg.slice(7) : 'origin/dev';
  const matrix = JSON.parse(readFileSync(MATRIX_PATH, 'utf8'));
  const mp = matrixProblems(matrix, { rootScripts: scriptsOf('package.json'), toolsScripts: scriptsOf('tools/package.json'), exists: existsSync });
  if (mp.length > 0) {
    for (const p of mp) console.error(`factory:verify: refusing: ${p}`);
    return 1;
  }
  const bp = baseProblem(base, (args) => spawnSync('git', args, { encoding: 'utf8' }));
  if (bp) {
    console.error(`factory:verify: ${bp}`);
    return 1;
  }
  try {
    return verifyBranch(argv, base, matrix);
  } catch (err) {
    console.error(`factory:verify: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  }
}

function verifyBranch(argv, base, matrix) {
  const porcelain = git(['status', '--porcelain', '-uall']);
  const paths = changedPaths(git(['diff', '--name-only', `${base}...HEAD`]), porcelain);
  const added = addedPaths(git(['diff', '--name-only', '--diff-filter=A', `${base}...HEAD`]), porcelain);
  const messages = git(['log', '--format=%B%x00', `${base}..HEAD`]).split('\0').map((m) => m.trim()).filter((m) => m !== '');
  const ep = emptyProblem(paths, argv.includes('--allow-empty'));
  if (ep) {
    console.error(`factory:verify: ${ep}`);
    return 1;
  }
  const repo = loadRepo();
  const index = changedIndex(repo.tests, repo.tracked, paths);
  const readersOf = (p) => indexReadersOf(p, index);
  const plan = planGates(paths, matrix, existsSync, readersOf);
  const skipped = skippedCodeReaders(paths, readersOf);
  const problems = [
    ['release-notes', releaseNoteProblem(paths, messages, paths.includes(NEXT_JSON))],
    ['falsification', falsificationProblem(added, messages)],
  ];
  console.log(`factory:verify: base ${base}, ${paths.length} changed paths, ${plan.length} gates`);
  for (const g of plan) console.log(`  [${String(g.cost).padStart(3)}] ${g.id} (${g.where}): ${g.cmd}  <- ${g.paths.length} path(s), e.g. ${g.paths[0]}`);
  if (skipped.paths.length > 0) {
    console.log(`  not run here: ${skipped.tests.length} test(s) that read ${skipped.paths.length} changed code path(s) by path (code runs its colocated test; CI runs these); list them with node tools/factory/file-readers.mjs ${skipped.paths.map(shellQuote).join(' ')}`);
  }
  const skills = skillsFor(paths, matrix);
  console.log(`  domain skills to open first: ${skills.length === 0 ? 'none' : skills.map((k) => `${k.skill} (${k.paths.length} path${k.paths.length === 1 ? '' : 's'})`).join(', ')}`);
  const reviews = reviewsFor(paths, matrix);
  if (reviews.length > 0) {
    console.log(`  reviews advised: ${reviews.map((r) => `${r.reviewer} (${r.paths.length} path${r.paths.length === 1 ? '' : 's'})`).join(', ')}`);
  }
  for (const [name, p] of problems) console.log(`  ${name}: ${p ?? 'ok'}`);
  const problemCount = problems.filter(([, p]) => p).length;
  if (argv.includes('--plan')) return problemCount > 0 ? 1 : 0;

  const start = Date.now();
  const results = [];
  let failed = problemCount > 0;
  if (!failed) {
    for (const g of plan) {
      if (g.where === 'mac' && process.platform !== 'darwin') {
        console.log(`not run here (needs the Mac): ${g.id}`);
        results.push({ id: g.id, status: 'not-run' });
        continue;
      }
      if (g.needs === 'blender' && !hasBlender()) {
        console.error(`factory:verify: ${g.id} needs Blender on PATH (or BLENDER_BIN); it is not there, so this gate is NOT passed.`);
        results.push({ id: g.id, status: 'fail' });
        failed = true;
        break;
      }
      console.log(`\n== ${g.id}: ${g.cmd}`);
      const t = Date.now();
      const r = runGate(g);
      const ok = r.status === 0;
      results.push({ id: g.id, status: ok ? 'pass' : 'fail', s: Math.round((Date.now() - t) / 1000) });
      if (!ok) { failed = true; break; }
    }
  }
  const head = git(['rev-parse', 'HEAD']).trim();
  console.log('\n### Gates run locally (factory:verify)');
  for (const [name, p] of problems) results.push({ id: name, status: p ? 'fail' : 'pass' });
  for (const r of results) console.log(`- ${r.id}: ${r.status}${r.s === undefined ? '' : ` (${r.s}s)`}`);
  const incomplete = results.some((r) => r.status === 'not-run');
  console.log(`- result: ${failed ? 'FAILED' : incomplete ? 'INCOMPLETE (a gate was not run)' : 'all passed'}; ${Math.round((Date.now() - start) / 1000)}s; HEAD ${head}`);
  return failed ? 1 : 0;
}

if (isMain(import.meta.url, process.argv[1])) {
  process.exit(main(process.argv.slice(2)));
}
