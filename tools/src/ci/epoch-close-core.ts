// GH-3008: the pure half of `pnpm epoch:close` (the command is `epoch-close.ts`). Everything here takes text and returns text or a
// refusal, so every refusal can be driven by a constructed input (`epoch-close.test.ts`) and nothing here touches the disk, git or a
// child process.
//
// WHY A TOOL. A batch of sim changes that move the snapshot schema or the shipped play ends with the same bookkeeping, in the same order,
// by hand: re-make the old-save pair, move the snapshot witness's bytes pin, move the runtime-digest literals, move the credit constants
// from a fresh playtest, and compute the epoch fingerprint LAST (it folds everything above it). The rehearsal of epoch 11 (GH-3008) did that
// five times over and got the order or a literal wrong once each time. The tool does the mechanical part and REFUSES the part that is not:
//   - a dirty tree (a re-run on top of half an edit would write over it);
//   - a determinism golden pin that is red, or differs from the base: a golden pin says "the behaviour changed deliberately" and a person
//     writes it, with the history line that says why (CLAUDE.md); a tool that wrote it would turn that sentence into a reflex;
//   - a playtest gate that moved (a mission that lost a seed, a star count, a credit ceiling): the tool writes the credit LADDER, which is
//     the honest total of what the missions pay, never the verdict of a gate.
// Each refusal is a `Refusal` with a stable `code`, and the command exits 3 on one, having written nothing.

/** Why the tool stopped. `code` is stable (the tests and the command's exit text name it); `message` is for a person. */
export class Refusal extends Error {
  constructor(
    readonly code: 'dirty-tree' | 'golden-pin-red' | 'golden-pin-moved' | 'witness-pin-other' | 'playtest-gate' | 'playtest-unreadable' | 'no-base' | 'site-stale' | 'digest-not-uniform' | 'unrecognised-failure',
    message: string,
  ) {
    super(message);
    this.name = 'Refusal';
  }
}

// ---- the clean tree ---------------------------------------------------------------------------------------------------------------

/** `git status --porcelain -uall` output: any line is a change (a new file included, which `git diff` cannot see). */
export function requireCleanTree(porcelain: string): void {
  const lines = porcelain.split('\n').filter((l) => l.trim() !== '');
  if (lines.length > 0) {
    throw new Refusal('dirty-tree', `the working tree is not clean (${lines.length} path${lines.length === 1 ? '' : 's'}: ${lines.slice(0, 5).map((l) => l.slice(3)).join(', ')}${lines.length > 5 ? ', ...' : ''}); commit or stash it first, the tool writes over files it owns`);
  }
}

// ---- integer constants ------------------------------------------------------------------------------------------------------------

/** An ANSI colour escape, built so the pattern holds no control character. */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The one `const NAME = <integer>;` (optionally `export`ed) in `src`; throws `site-stale` when there are none or several. */
export function readConstInt(src: string, name: string, file: string): number {
  const ms = [...src.matchAll(new RegExp(`^(?:export )?const ${escapeRe(name)} = (\\d+);`, 'gm'))];
  if (ms.length !== 1) throw new Refusal('site-stale', `${file}: expected exactly one "const ${name} = <integer>;" line, found ${ms.length}`);
  return Number(ms[0][1]);
}

/** `src` with that constant's value replaced; the same shape rules as `readConstInt`. */
export function setConstInt(src: string, name: string, value: number, file: string): string {
  readConstInt(src, name, file);
  return src.replace(new RegExp(`^((?:export )?const ${escapeRe(name)} = )\\d+;`, 'm'), `$1${value};`);
}

// ---- the golden pins --------------------------------------------------------------------------------------------------------------

/** Every named pin (`const X_PIN = 123;`) and every unnamed golden (`.hash()).toBe(123456789)`) in `determinism.test.ts`'s text, as sorted
 *  `name=value`. The same extraction `sim_epoch.test.ts` folds into the fingerprint (a change here without the same change there is a
 *  tool that disagrees with the gate: `epoch-close.test.ts` reads both and compares). */
export function goldenPins(source: string): string[] {
  const out: string[] = [];
  for (const m of source.matchAll(/^const ([A-Z][A-Z0-9_]*PIN[A-Z0-9_]*) = (\d+);/gm)) out.push(`${m[1]}=${m[2]}`);
  for (const m of source.matchAll(/\.hash\(\)\)\.toBe\((\d{8,})\)/g)) out.push(`hash=${m[1]}`);
  return [...new Set(out)].sort();
}

/** The pins that differ between `base` and `now` (a pin present on one side only counts), as `name: old -> new`. */
export function movedPins(base: readonly string[], now: readonly string[]): string[] {
  const b = new Map(base.map((p) => p.split('=') as [string, string]));
  const n = new Map(now.map((p) => p.split('=') as [string, string]));
  const out: string[] = [];
  for (const k of new Set([...b.keys(), ...n.keys()])) if (b.get(k) !== n.get(k)) out.push(`${k}: ${b.get(k) ?? '(absent)'} -> ${n.get(k) ?? '(absent)'}`);
  return out.sort();
}

/** A golden pin changed against the base is refused unless the caller names it (`--ack-golden=NAME`): it was moved by hand in this
 *  batch, which is a person's act the tool will not repeat, and which the tool will not silently carry either. */
export function refuseMovedGoldenPins(base: readonly string[] | null, now: readonly string[], acknowledged: readonly string[]): void {
  if (base === null) throw new Refusal('no-base', 'no base to compare the golden pins against (pass --base=<ref>, default origin/dev): the tool will not guess that none moved');
  const unacked = movedPins(base, now).filter((m) => !acknowledged.includes(m.split(':')[0]));
  if (unacked.length > 0) {
    throw new Refusal('golden-pin-moved', `a determinism golden pin differs from the base: ${unacked.join('; ')}. A golden pin is moved by a person, with the history line that says why; the tool never writes one. If this batch moved it on purpose and said so, pass --ack-golden=<NAME> for each.`);
  }
}

// ---- vitest failures --------------------------------------------------------------------------------------------------------------

/** One failed `toBe(<old>)` read off vitest's JSON report. */
export interface LiteralFailure { readonly file: string; readonly test: string; readonly actual: number; readonly old: number }
export interface OtherFailure { readonly file: string; readonly test: string; readonly message: string }

interface VitestJson { testResults?: { name: string; assertionResults?: { fullName: string; status: string; failureMessages?: string[] }[] }[] }

/** Split a vitest `--reporter=json` report into the numeric `expected A to be B` failures (the shape of a pin that moved) and every other
 *  failure. A failure whose message is not that shape is never "learned from": it is another reason to stop. */
export function readFailures(json: VitestJson): { literals: LiteralFailure[]; others: OtherFailure[] } {
  const literals: LiteralFailure[] = [];
  const others: OtherFailure[] = [];
  for (const f of json.testResults ?? []) {
    for (const t of f.assertionResults ?? []) {
      if (t.status !== 'failed') continue;
      const msg = (t.failureMessages ?? []).join('\n').replace(ANSI, '');
      const m = /expected \+?(\d+) to be \+?(\d+)(?: \/\/ Object\.is equality)?/.exec(msg);
      if (m !== null && /^AssertionError/.test(msg.trimStart())) literals.push({ file: f.name, test: t.fullName, actual: Number(m[1]), old: Number(m[2]) });
      else others.push({ file: f.name, test: t.fullName, message: msg.split('\n')[0].slice(0, 200) });
    }
  }
  return { literals, others };
}

/** The value every failure in `fails` agrees the literal should be, or null when none failed. Refuses when they disagree (a digest that
 *  is not one number for every mission is a runtime row gated per mission, which is a design fact a person reads, not a literal to move). */
export function uniformActual(fails: readonly LiteralFailure[], what: string): number | null {
  if (fails.length === 0) return null;
  const vals = [...new Set(fails.map((f) => f.actual))];
  if (vals.length > 1) throw new Refusal('digest-not-uniform', `${what}: the failing tests read ${vals.length} different values (${vals.slice(0, 4).join(', ')}${vals.length > 4 ? ', ...' : ''}); one literal cannot be right for all of them`);
  return vals[0];
}

// ---- the playtest -----------------------------------------------------------------------------------------------------------------

export interface Ladder { readonly total: number; readonly missions: number; readonly perMission: Readonly<Record<string, number>> }

/** `credit ladder: N over M missions` and the per-mission `<id>: credits N` lines (a `(passive control)` or `(no orders)` run is not a
 *  mission's pay and is skipped). Null when the log has no ladder line. */
export function parseLadder(log: string): Ladder | null {
  const text = log.replace(ANSI, '');
  const m = /^credit ladder: (\d+) over (\d+) missions/m.exec(text);
  if (m === null) return null;
  const perMission: Record<string, number> = {};
  for (const l of text.matchAll(/^([a-z0-9_]+): credits (\d+)$/gm)) perMission[l[1]] = Number(l[2]);
  return { total: Number(m[1]), missions: Number(m[2]), perMission };
}

/** The one gate line the playtest prints without the word FAILED. */
const MIN_WIN_FLOOR = /^min_win_seconds: \S+ floor \d+ s is above a quarter of the fastest win/;

export interface PlaytestVerdict { readonly derived: string[]; readonly gates: string[] }

/** Sort the playtest's `FAILED` lines. A line marked `report-only` is a recorded drift, not a gate. The three that merely restate the
 *  ladder against its constant (`credit ladder: FAILED`, `credits: FAILED - campaign N`) are DERIVED: they are what a stale constant
 *  looks like and exactly what the tool is here to rewrite, but only when the "got" is this log's own ladder total. Everything else is a
 *  gate that moved. */
export function classifyPlaytest(log: string, ladder: Ladder): PlaytestVerdict {
  const derived: string[] = [];
  const gates: string[] = [];
  for (const line of log.replace(ANSI, '').split('\n')) {
    // A gate that prints no FAILED: the min_win_seconds floor over a quarter of the fastest win (found on the GH-3008 extended sum,
    // where the log's exit was 1 and every FAILED line was the stale ladder).
    if (MIN_WIN_FLOOR.test(line)) {
      gates.push(line.trim());
      continue;
    }
    if (!/FAILED/.test(line) || /report-only/.test(line)) continue;
    const l = line.trim();
    const d = /^(?:credit ladder|credits): FAILED \S+ (?:campaign \d[^,]*expected \d+, got (\d+)|expected \d+, got (\d+))/.exec(l);
    const got = d === null ? null : Number(d[1] ?? d[2]);
    if (got !== null && got === ladder.total) derived.push(l);
    else gates.push(l);
  }
  return { derived, gates };
}

/** The exit status a finished playtest log stands for: its own trailing `exit N` line when it has one, else 1 when any FAILED line
 *  is not `report-only`, else 0. (A log read from a file carries no process status.) */
export function logExitStatus(log: string): number {
  const text = log.replace(ANSI, '');
  const last = /^exit (\d+)\s*$/m.exec(text.trimEnd().split('\n').slice(-1)[0]);
  if (last !== null) return Number(last[1]);
  return text.split('\n').some((l) => (/FAILED/.test(l) && !/report-only/.test(l)) || MIN_WIN_FLOOR.test(l)) ? 1 : 0;
}

/** The refusal: a playtest that did not exit 0 for a reason other than a stale ladder constant. */
export function refuseMovedGates(log: string, exitCode: number): Ladder {
  const ladder = parseLadder(log);
  if (ladder === null) throw new Refusal('playtest-unreadable', 'the playtest log has no "credit ladder: N over M missions" line (it crashed, or was cut short); the tool will not write credits from it');
  const { derived, gates } = classifyPlaytest(log, ladder);
  if (gates.length > 0) {
    throw new Refusal('playtest-gate', `a playtest gate moved, and a gate is never written by a tool (${gates.length}): ${gates.slice(0, 4).join(' | ')}${gates.length > 4 ? ' | ...' : ''}`);
  }
  if (exitCode !== 0 && derived.length === 0) throw new Refusal('playtest-gate', `the playtest exited ${exitCode} with no failure line the tool recognises as a stale ladder; read the log`);
  return ladder;
}

/** The missions whose pay differs between two ladders, `id: old -> new`, sorted. */
export function ladderMovers(base: Ladder | null, now: Ladder): string[] {
  if (base === null) return [];
  const out: string[] = [];
  for (const id of new Set([...Object.keys(base.perMission), ...Object.keys(now.perMission)])) {
    if (base.perMission[id] !== now.perMission[id]) out.push(`${id}: ${base.perMission[id] ?? '(absent)'} -> ${now.perMission[id] ?? '(absent)'}`);
  }
  return out.sort();
}

// ---- the credit sites tied to the constant ------------------------------------------------------------------------------------------

const comma = (n: number): string => n.toLocaleString('en-US');
const under = (n: number): string => comma(n).replace(/,/g, '_');
export const LADDER_MISSIONS = 48;
export const meanPay = (c: number): number => Math.round(c / LADDER_MISSIONS);

/** One place a number derived from `CAMPAIGN_CREDITS` is written as a literal. `from`/`to` are the OLD and NEW text of the literal as the
 *  file spells it; `count` is how many times it must appear (a pattern that matches a different number of times than expected is a
 *  stale registry and refuses, rather than quietly editing too little or too much). */
export interface CreditSite { readonly file: string; readonly from: string; readonly to: string; readonly count: number }

/** The derived literals, as of dev at 23 Dec 2026. `heldBackSum` is the fixed grant total the two migrate tests cap (24,000 and 23,250
 *  today); it is read from the files' own `capped` literal, so it needs no constant here. */
export function creditSites(oldC: number, newC: number, caps: { economyHeldBack: number; workerHeldBack: number }): CreditSite[] {
  const o2 = 2 * oldC;
  const n2 = 2 * newC;
  const E = 'packages/economy/src';
  const W = 'packages/worker/src/account';
  return [
    { file: `${E}/credit-migrate.ts`, from: `twice \`CAMPAIGN_CREDITS\`, ${comma(o2)})`, to: `twice \`CAMPAIGN_CREDITS\`, ${comma(n2)})`, count: 1 },
    { file: `${E}/credit-migrate.test.ts`, from: `MIGRATE_MAX, ${comma(o2)} (Q3)`, to: `MIGRATE_MAX, ${comma(n2)} (Q3)`, count: 1 },
    { file: `${E}/credit-migrate.test.ts`, from: `toBe(${under(o2)})`, to: `toBe(${under(n2)})`, count: 2 },
    { file: `${E}/credit-migrate.test.ts`, from: `capped).toBe(${under(caps.economyHeldBack)})`, to: `capped).toBe(${under(caps.economyHeldBack + o2 - n2)})`, count: 1 },
    { file: `${W}/credit-migrate.test.ts`, from: `MIGRATE_MAX, ${comma(o2)} (Q3)`, to: `MIGRATE_MAX, ${comma(n2)} (Q3)`, count: 1 },
    { file: `${W}/credit-migrate.test.ts`, from: `${under(o2)}`, to: `${under(n2)}`, count: 2 },
    { file: `${W}/credit-migrate.test.ts`, from: `capped: ${caps.workerHeldBack} }`, to: `capped: ${caps.workerHeldBack + o2 - n2} }`, count: 1 },
    { file: `${W}/credit-grant.test.ts`, from: `stops at ${comma(oldC)} granted`, to: `stops at ${comma(newC)} granted`, count: 1 },
    { file: `${W}/credit-grant.test.ts`, from: `toBe(${oldC})`, to: `toBe(${newC})`, count: 2 },
    { file: `${W}/credit-grant.test.ts`, from: `, ${oldC - 50})`, to: `, ${newC - 50})`, count: 1 },
    { file: 'tools/src/credit_bounds.test.ts', from: `(CAMPAIGN_CREDITS, ${comma(oldC)})`, to: `(CAMPAIGN_CREDITS, ${comma(newC)})`, count: 1 },
    { file: 'tools/src/credit_bounds.test.ts', from: `toBe(${oldC});`, to: `toBe(${newC});`, count: 1 },
    { file: `${E}/stores-numbers.test.ts`, from: `is the ladder\\'s mean (${comma(oldC)} over ${LADDER_MISSIONS} missions = ${meanPay(oldC)}, `, to: `is the ladder\\'s mean (${comma(newC)} over ${LADDER_MISSIONS} missions = ${meanPay(newC)}, `, count: 1 },
    { file: `${E}/stores-numbers.test.ts`, from: `.toBe(${meanPay(oldC)});`, to: `.toBe(${meanPay(newC)});`, count: 1 },
  ];
}

/** Apply a site list to a file's text; refuses when a pattern does not appear exactly `count` times. */
export function applySites(src: string, sites: readonly CreditSite[], file: string): string {
  let out = src;
  for (const s of sites.filter((x) => x.file === file)) {
    const n = out.split(s.from).length - 1;
    if (n !== s.count) throw new Refusal('site-stale', `${file}: expected ${s.count} x "${s.from}", found ${n}: the credit-site registry (epoch-close-core.ts) does not match the file; update it with the file`);
    out = out.split(s.from).join(s.to);
  }
  return out;
}

// ---- the witness bytes pin and the history ------------------------------------------------------------------------------------------

/** The line `expect(h >>> 0).toBe(<n>);` that closes the 1000-tick bytes world in `snapshot-witness.test.ts`: exactly one in the file, or
 *  the pin cannot be told from another. */
export function witnessLiteral(src: string): number {
  const ms = [...src.matchAll(/^ {4}expect\(h >>> 0\)\.toBe\((\d+)\);$/gm)];
  if (ms.length !== 1) throw new Refusal('site-stale', `packages/sim/src/snapshot-witness.test.ts: expected exactly one "expect(h >>> 0).toBe(<n>);" line (the bytes pin), found ${ms.length}`);
  return Number(ms[0][1]);
}

/** Move that literal and add the `// Was <old>. <why>` comment above it, in the file's own idiom. */
export function setWitnessLiteral(src: string, next: number, note: string): string {
  const old = witnessLiteral(src);
  return src.replace(/^( {4})expect\(h >>> 0\)\.toBe\(\d+\);$/m, `$1// Was ${old}. ${note} ${next} is read off a fresh run.\n$1expect(h >>> 0).toBe(${next});`);
}

/** Write the epoch record and the history line that names it. `fingerprint` is 0 on the first pass (the real one is read off the gate). */
export function setEpochRecord(src: string, epoch: number, fingerprint: number, why: string): string {
  const rec = /^export const SIM_EPOCH_RECORD = \{ epoch: \d+, fingerprint: \d+ \} as const;$/m;
  if ([...src.matchAll(new RegExp(rec.source, 'gm'))].length !== 1) throw new Refusal('site-stale', 'sim-epoch.ts: expected exactly one SIM_EPOCH_RECORD line');
  const line = `// Epoch ${epoch}, fingerprint ${fingerprint}: ${why}`;
  const hasLine = (s: string): boolean => s.split('\n').some((l) => l === line);
  const withLine = hasLine(src) ? src : src.replace(rec, `${line}\n$&`);
  return withLine.replace(rec, `export const SIM_EPOCH_RECORD = { epoch: ${epoch}, fingerprint: ${fingerprint} } as const;`);
}

/** Replace the first-pass history line (fingerprint 0) with the real one. */
export function settleEpochRecord(src: string, epoch: number, fingerprint: number, why: string): string {
  return setEpochRecord(src.replace(`// Epoch ${epoch}, fingerprint 0: ${why}`, `// Epoch ${epoch}, fingerprint ${fingerprint}: ${why}`), epoch, fingerprint, why);
}

// ---- what moved it ------------------------------------------------------------------------------------------------------------------

/** The `name` of every snapshot row ADDED (a `+` line spelling `{ name: 'x', cls: ...`) in a unified diff of a schema file. */
export function addedRows(diff: string): string[] {
  return [...diff.matchAll(/^\+\s*\{ name: '([A-Za-z0-9_]+)', cls:/gm)].map((m) => m[1]);
}

/** The `when` kinds added by a diff of `runtime-snapshot-schema.ts`/`runtime-snapshot.ts`: `+ ... when: 'x'`. */
export function addedWhenKinds(diff: string): string[] {
  return [...new Set([...diff.matchAll(/^\+.*\bwhen: '([a-z]+)'/gm)].map((m) => m[1]))];
}
