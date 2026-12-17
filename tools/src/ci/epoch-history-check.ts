// GH-2278 (part of GH-2208; PR 2214's review, F2): sim-epoch.ts's HISTORY is append-only.
//
//   pnpm --filter @lions/tools exec tsx src/ci/epoch-history-check.ts --base=<ref>   # against merge-base(<ref>, HEAD)
//   pnpm --filter @lions/tools exec tsx src/ci/epoch-history-check.ts --base=        # no base (a push to dev): skipped, and says so
//
// `packages/sim/src/sim-epoch.ts` keeps one `// ...` comment line after another, from `// History.` down to the `SIM_EPOCH_RECORD`
// export: why each epoch and fingerprint moved. `tools/src/sim_epoch.test.ts` already requires the LAST `Epoch N, fingerprint F`
// there to be the record, so a pull request that moves the record must write a line. Nothing stopped it from REWRITING an old one
// instead (editing the number in the last line to match, say), which loses the record of why the previous value was what it was.
// This check compares the history with the pull request's base, by its WORDS (GH-2570): the base's words must all be in the pull
// request, unchanged and in the same order, and new words may only follow the last of them. Where the lines break is not compared: a
// pull request that re-wraps the history (dev reflowing it, or a branch re-wrapping its last paragraph around a new entry) changes no
// record, so it passes, and a line-by-line comparison would have failed it and every branch that merged it. A word is what lies
// between spaces once each line's leading `//` is taken off, so a changed number, a dropped or inserted word, or two words glued
// together all fail; a trailing space does not. A re-wrap should still keep each `Epoch N, fingerprint F` on one line:
// tools/src/sim_epoch.test.ts reads the last such mention line by line, and goes red on one split across two.
//
// The base is `git merge-base <ref> HEAD`, as in twin-check.ts: on CI's merge commit that is the base tip; on a pull request's own
// head (twin-check's GH-1939 fallback checks that out) it is where the branch left the base, so a line the base appended since is
// not charged to the branch. The pull request's side is the WORKING TREE file. It fails CLOSED: a file whose history markers cannot
// be found, on either side, or a base that cannot be read, is exit 2, never a pass.
//
// Exit codes: 0 the history only grew (or no base: skipped, with a notice), 1 a word the base has was changed, moved or removed, 2 unreadable.
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
  /** Where the pull request's history stops matching the base's, word for word: empty means the history only grew. At most one entry:
   *  everything after the first divergence is shifted, so naming it would only repeat the same change. */
  readonly problems: string[];
  /** Words the pull request added after the base's last word. */
  readonly appendedWords: number;
}

interface Word { readonly text: string; readonly line: number }

/** The history's words in order, each with the 1-based history line it sits on. */
function historyWords(lines: readonly string[]): Word[] {
  const out: Word[] = [];
  lines.forEach((l, i) => {
    for (const text of l.replace(/^\/\/ ?/, '').split(/\s+/)) if (text !== '') out.push({ text, line: i + 1 });
  });
  return out;
}

const around = (ws: readonly Word[], i: number): string => {
  const s = ws.slice(Math.max(0, i - 4), i + 5).map((w) => w.text).join(' ');
  return s.length > 100 ? `${s.slice(0, 97)}...` : s;
};

/** Compares two sim-epoch.ts texts; null when either has no history block to read. */
export function historyVerdict(base: string, head: string): HistoryVerdict | null {
  const bl = historyLines(base);
  const hl = historyLines(head);
  if (bl === null || hl === null) return null;
  const b = historyWords(bl);
  const h = historyWords(hl);
  for (let i = 0; i < b.length; i++) {
    const was = b[i];
    const now = h[i];
    if (was === undefined) break;
    if (now === undefined) {
      return { problems: [`the history was cut short: it ends at word ${i} of the base's ${b.length}, dropping "${around(b, i)}" (base history line ${was.line})`], appendedWords: 0 };
    }
    if (now.text !== was.text) {
      return {
        problems: [`the history changed at word ${i + 1} (base history line ${was.line}):\n    base: "${around(b, i)}"\n    now:  "${around(h, i)}"`],
        appendedWords: 0,
      };
    }
  }
  return { problems: [], appendedWords: h.length - b.length };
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
    io.err(`[epoch-history] FAIL: ${EPOCH_FILE}'s history is append-only: put the base's words back as they were, in order, and add new text after the last of them (re-wrapping the lines is fine).`);
    return 1;
  }
  io.log(`[epoch-history] PASS: the base's history is unchanged, word for word; ${v.appendedWords} word(s) appended`);
  return 0;
}

/** Is this file the script node was started with? Spelled here, not imported from tools/is-main.mjs: CI runs the BASE's copy of
 *  this file inside the pull request's tree, so it imports nothing from that tree, or a pull request could turn the check into a
 *  no-op (GH-2570). Real paths on both sides, as isMain does, so a symlinked folder still runs it (GH-2591). */
function invokedAsScript(): boolean {
  const argv1 = process.argv[1];
  if (argv1 === undefined) return false;
  const real = (p: string): string => { try { return realpathSync(p); } catch { return p; } };
  return real(fileURLToPath(import.meta.url)) === real(path.resolve(argv1));
}

if (invokedAsScript()) {
  process.exitCode = runEpochHistoryCheck(process.argv.slice(2));
}
