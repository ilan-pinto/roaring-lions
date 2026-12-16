// GH-2278 (part of GH-2208; PR 2214's review, F2): sim-epoch.ts's HISTORY is append-only.
//
//   pnpm --filter @lions/tools exec tsx src/ci/epoch-history-check.ts --base=<ref>   # against merge-base(<ref>, HEAD)
//   pnpm --filter @lions/tools exec tsx src/ci/epoch-history-check.ts --base=        # no base (a push to dev): skipped, and says so
//
// `packages/sim/src/sim-epoch.ts` keeps one `// ...` comment line after another, from `// History.` down to the `SIM_EPOCH_RECORD`
// export: why each epoch and fingerprint moved. `tools/src/sim_epoch.test.ts` already requires the LAST `Epoch N, fingerprint F`
// there to be the record, so a pull request that moves the record must write a line. Nothing stopped it from REWRITING an old one
// instead (editing the number in the last line to match, say), which loses the record of why the previous value was what it was.
// This check compares the history with the pull request's base: every line the base has must be in the pull request, unchanged
// and in the same place; new lines may only follow them. Append a new `//` line; do not extend the last one: the history is wrapped, and
// adding words to its last line changes that line, which fails exactly as rewriting it does.
//
// The base is `git merge-base <ref> HEAD`, as in twin-check.ts: on CI's merge commit that is the base tip; on a pull request's own
// head (twin-check's GH-1939 fallback checks that out) it is where the branch left the base, so a line the base appended since is
// not charged to the branch. The pull request's side is the WORKING TREE file. It fails CLOSED: a file whose history markers cannot
// be found, on either side, or a base that cannot be read, is exit 2, never a pass.
//
// Exit codes: 0 the history only grew (or no base: skipped, with a notice), 1 an existing line was changed or removed, 2 unreadable.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const EPOCH_FILE = 'packages/sim/src/sim-epoch.ts';
const START = /^\/\/ History\./;
const END = /^export const SIM_EPOCH_RECORD\b/;

/** The history's lines, from the `// History.` line to the last line before the record's export; null when either marker is missing,
 *  out of order, or a line between them is not a `//` comment (the block is then not the one this check knows how to read). */
export function historyLines(src: string): string[] | null {
  const lines = src.split('\n');
  const a = lines.findIndex((l) => START.test(l));
  const b = lines.findIndex((l) => END.test(l));
  if (a < 0 || b <= a) return null;
  const block = lines.slice(a, b);
  return block.every((l) => l.startsWith('//')) ? block : null;
}

export interface HistoryVerdict {
  /** Lines the base had that the pull request changed or dropped: empty means the history only grew. */
  readonly problems: string[];
  /** Lines the pull request appended. */
  readonly appended: number;
}

const clip = (s: string): string => (s.length > 100 ? `${s.slice(0, 97)}...` : s);

/** Compares two sim-epoch.ts texts; null when either has no history block to read. */
export function historyVerdict(base: string, head: string): HistoryVerdict | null {
  const b = historyLines(base);
  const h = historyLines(head);
  if (b === null || h === null) return null;
  const problems: string[] = [];
  for (let i = 0; i < b.length; i++) {
    const was = b[i] ?? '';
    const now = h[i];
    if (now === undefined) problems.push(`history line ${i + 1} was removed: "${clip(was)}"`);
    else if (now !== was) problems.push(`history line ${i + 1} was changed:\n    base: "${clip(was)}"\n    now:  "${clip(now)}"`);
  }
  return { problems, appended: problems.length === 0 ? h.length - b.length : 0 };
}

export interface EpochHistoryIo {
  readonly root: string;
  readonly log: (line: string) => void;
  readonly err: (line: string) => void;
  /** `git merge-base <ref> HEAD`; throws when there is none. */
  readonly mergeBase: (ref: string, root: string) => string;
  /** The file's text at `rev`; throws when it cannot be read. */
  readonly show: (rev: string, file: string, root: string) => string;
  /** The working tree's text of the file. */
  readonly read: (file: string, root: string) => string;
}

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export const realIo: EpochHistoryIo = {
  root: REPO_ROOT,
  log: (l) => console.log(l),
  err: (l) => console.error(l),
  mergeBase: (ref, root) => execFileSync('git', ['merge-base', ref, 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  show: (rev, file, root) => execFileSync('git', ['show', `${rev}:${file}`], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }),
  read: (file, root) => readFileSync(path.join(root, file), 'utf8'),
};

export function runEpochHistoryCheck(argv: readonly string[], io: EpochHistoryIo = realIo): number {
  const ref = argv.find((a) => a.startsWith('--base='))?.slice('--base='.length);
  if (ref === undefined) {
    io.err('[epoch-history] pass --base=<ref> (an empty value means there is no base: the check then skips and says so)');
    return 2;
  }
  if (ref === '') {
    // A push (to dev, to main) has no pull request base to compare with. Skipped out loud: the annotation shows on the run.
    io.log(`::notice::epoch history check skipped: no pull request base (a push has none), so ${EPOCH_FILE}'s history is not compared`);
    io.log('[epoch-history] SKIPPED: no base');
    return 0;
  }
  let base: string;
  let head: string;
  try {
    const mb = io.mergeBase(ref, io.root);
    base = io.show(mb, EPOCH_FILE, io.root);
    head = io.read(EPOCH_FILE, io.root);
  } catch (e) {
    io.err(`[epoch-history] cannot read ${EPOCH_FILE} at the merge-base with "${ref}", or in the working tree: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }
  const v = historyVerdict(base, head);
  if (v === null) {
    io.err(`[epoch-history] cannot find the history block (from "// History." to "export const SIM_EPOCH_RECORD") in ${EPOCH_FILE}, at the base or in the working tree: refused rather than passed`);
    return 2;
  }
  for (const p of v.problems) io.err(`[epoch-history] VIOLATION: ${p}`);
  if (v.problems.length > 0) {
    io.err(`[epoch-history] FAIL: ${EPOCH_FILE}'s history is append-only. Put the old line back as it was, and append a new // line after the last one; do not extend the last one.`);
    return 1;
  }
  io.log(`[epoch-history] PASS: the base's history is unchanged; ${v.appended} line(s) appended`);
  return 0;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runEpochHistoryCheck(process.argv.slice(2));
}
