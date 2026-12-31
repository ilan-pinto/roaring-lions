// GH-3008: `pnpm epoch:close` -- the bookkeeping a batch of sim changes ends with, in the right order, in one command.
//
//   pnpm epoch:close -- --why="<the history line>" [--epoch=N] [--base=origin/dev] [--ack-golden=NAME,...]
//                       [--playtest-log=<file>] [--baseline-playtest=<file>] [--fixture-tag=<tag>] [--check]
//
// Order (each step's input is the one before it; the fingerprint folds everything above it, so it is LAST):
//   0. refuse a dirty tree.
//   1. refuse a determinism golden pin that is red, or that differs from the base unless named by --ack-golden.
//   2. refuse a playtest gate that moved (runs `pnpm playtest`, or reads --playtest-log); keep the credit ladder.
//   3. re-make the old-save pair under the current build and compare its hashes with the retired pair's.
//   4. move the snapshot witness's bytes pin.
//   5. move the shipped-mission runtime-digest literals.
//   6. move the credit constants (LADDER_CREDITS, CAMPAIGN_CREDITS) and every literal tied to them.
//   7. write the epoch record and its history line, fingerprint last (read off `sim_epoch.test.ts`, not recomputed here).
// It prints old and new for each value, and what moved it. `--check` does 0 to 6 as far as they can go without writing and stops.
// Exit: 0 done, 3 a refusal (nothing written), 4 written but a gate it just fed is still red, 2 usage.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../../is-main.mjs';
import {
  addedRows,
  addedWhenKinds,
  applySites,
  creditSites,
  goldenPins,
  ladderMovers,
  logExitStatus,
  movedPins,
  parseLadder,
  readConstInt,
  readFailures,
  Refusal,
  refuseMovedGates,
  refuseMovedGoldenPins,
  requireCleanTree,
  setConstInt,
  setEpochRecord,
  setWitnessLiteral,
  settleEpochRecord,
  uniformActual,
  witnessLiteral,
  type LiteralFailure,
} from './epoch-close-core';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const P = {
  determinism: 'packages/sim/src/determinism.test.ts',
  witness: 'packages/sim/src/snapshot-witness.test.ts',
  witnessRuntime: 'packages/sim/src/snapshot-witness-runtime.test.ts',
  epoch: 'packages/sim/src/sim-epoch.ts',
  playtest: 'tools/src/backtest/playtest.ts',
  stores: 'packages/economy/src/stores.ts',
  digestShipped: 'tools/src/runtime_digest_shipped.test.ts',
  officerSave: 'tools/src/officer_save.test.ts',
  fixtures: 'tools/src/fixtures/old-mission-saves',
} as const;

export interface Options {
  readonly why: string;
  readonly epoch: number | null;
  readonly base: string;
  readonly ackGolden: readonly string[];
  readonly playtestLog: string | null;
  readonly baselinePlaytest: string | null;
  readonly fixtureTag: string | null;
  readonly check: boolean;
}

/** Everything the command touches outside its own arguments, so the tests can stand a fake repository in its place. */
export interface Io {
  readText(rel: string): string;
  writeText(rel: string, text: string): void;
  exists(rel: string): boolean;
  list(rel: string): string[];
  remove(rel: string): void;
  git(args: string[]): string;
  /** Run `pnpm ...` / `vitest`; returns the exit status and what it printed. */
  run(args: string[]): { status: number; out: string };
  /** Run vitest on `files` and return its JSON report. */
  vitestJson(files: string[]): { status: number; json: unknown };
  /** Re-make one old-save fixture and return its JSON text. */
  makeFixture(mission: string, build: string): Promise<string>;
  log(line: string): void;
}

const line = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** The directories and files the fingerprint folds as shipped content: read from the fingerprint test's own `SIM_CONTENT_DIRS` list, so
 *  this report can never name a different set than the gate hashes (and this file never spells the list). */
export function contentDirs(epochTestSource: string): string[] {
  const m = /SIM_CONTENT_DIRS = \[([\s\S]*?)\] as const/.exec(epochTestSource);
  return m === null ? [] : [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
}

function pinsAt(io: Io, ref: string | null): string[] | null {
  if (ref === null) return null;
  try {
    return goldenPins(io.git(['show', `${ref}:${P.determinism}`]));
  } catch {
    return null;
  }
}

function changed(io: Io, mb: string | null, ...paths: string[]): string[] {
  if (mb === null) return [];
  return io.git(['diff', '--name-only', mb, '--', ...paths]).split('\n').filter((l) => l !== '');
}

/** The whole close. Returns the printed report lines (also logged as it goes). Throws `Refusal` before writing anything it cannot undo. */
export async function closeEpoch(o: Options, io: Io): Promise<{ wrote: boolean; stillRed: string[] }> {
  const say = (s: string): void => io.log(s);
  const stillRed: string[] = [];

  // 0. clean tree
  requireCleanTree(io.git(['status', '--porcelain', '-uall']));
  let mb: string | null;
  try {
    mb = io.git(['merge-base', o.base, 'HEAD']).trim();
  } catch {
    mb = null;
  }
  say(`base: ${o.base}${mb === null ? ' (NOT FOUND)' : ` (merge-base ${mb.slice(0, 9)})`}`);

  // 1. golden pins: moved against the base, or red
  const nowPins = goldenPins(io.readText(P.determinism));
  refuseMovedGoldenPins(pinsAt(io, mb), nowPins, o.ackGolden);
  say(`golden pins: ${nowPins.length} read, none moved against the base${o.ackGolden.length > 0 ? ` (acknowledged: ${o.ackGolden.join(', ')})` : ''}`);
  const det = io.vitestJson([P.determinism, P.witness, P.witnessRuntime]);
  const { literals: detLit, others: detOther } = readFailures(det.json as never);
  const goldenRed = [...detLit, ...detOther].filter((f) => f.file.endsWith('determinism.test.ts'));
  if (goldenRed.length > 0) {
    throw new Refusal('golden-pin-red', `a determinism golden pin is red (${goldenRed.length}): ${goldenRed.slice(0, 3).map((f) => f.test).join(' | ')}. The tool never writes a golden pin: a person moves it, with the history line that says why.`);
  }
  const witnessOld = witnessLiteral(io.readText(P.witness));
  const witnessFails = detLit.filter((f) => f.file.endsWith('snapshot-witness.test.ts'));
  const witnessOther = [...detLit.filter((f) => f.file.endsWith('snapshot-witness-runtime.test.ts')), ...witnessFails.filter((f) => f.old !== witnessOld), ...detOther];
  if (witnessOther.length > 0) {
    throw new Refusal('witness-pin-other', `a snapshot-witness check other than the bytes pin is red (${witnessOther.length}): ${witnessOther.slice(0, 3).map((f) => f.test).join(' | ')}. Only the bytes pin is the tool's.`);
  }

  // 2. the playtest
  let log: string;
  let status: number;
  if (o.playtestLog !== null) {
    log = io.readText(o.playtestLog);
    say(`playtest: read ${o.playtestLog}`);
    status = logExitStatus(log);
  } else {
    say('playtest: running `pnpm playtest` (about 22 minutes)');
    const r = io.run(['playtest']);
    log = r.out;
    status = r.status;
  }
  const ladder = refuseMovedGates(log, status);
  const baseLadder = o.baselinePlaytest === null ? null : parseLadder(io.readText(o.baselinePlaytest));
  const oldC = readConstInt(io.readText(P.stores), 'CAMPAIGN_CREDITS', P.stores);
  const oldLadder = readConstInt(io.readText(P.playtest), 'LADDER_CREDITS', P.playtest);
  if (oldC !== oldLadder) throw new Refusal('site-stale', `CAMPAIGN_CREDITS (${oldC}) and LADDER_CREDITS (${oldLadder}) already disagree before the batch; fix that first (campaign_credits.test.ts)`);
  say(`credits: ${oldC} -> ${ladder.total} over ${ladder.missions} missions${ladder.total === oldC ? ' (unmoved)' : ''}`);
  const movers = ladderMovers(baseLadder, ladder);
  if (movers.length > 0) say(`  moved by: ${movers.join('; ')}`);
  else if (ladder.total !== oldC) say(`  moved by: ${baseLadder === null ? 'no --baseline-playtest log given, so the missions are not named; totals only' : 'no per-mission difference against the baseline log (the baseline already carried the new total)'}`);

  const epochSrc = io.readText(P.epoch);
  const curEpoch = Number(/SIM_EPOCH_RECORD = \{ epoch: (\d+),/.exec(epochSrc)?.[1] ?? NaN);
  if (!Number.isFinite(curEpoch)) throw new Refusal('site-stale', `${P.epoch}: no SIM_EPOCH_RECORD`);
  const epoch = o.epoch ?? curEpoch;
  const tag = o.fixtureTag ?? `e${epoch}`;

  // what moved the schema, once, for every line below
  const schemaDiff = mb === null ? '' : io.git(['diff', mb, '--', 'packages/sim/src/snapshot-schema.ts']);
  const runtimeDiff = mb === null ? '' : io.git(['diff', mb, '--', 'packages/sim/src/runtime-snapshot.ts', 'packages/sim/src/runtime-snapshot-schema.ts']);
  const rows = addedRows(schemaDiff);
  const rtRows = addedRows(runtimeDiff);
  const rtKinds = addedWhenKinds(runtimeDiff);
  const simFiles = changed(io, mb, 'packages/sim/src').filter((f) => !/\.test(-helper)?\.ts$|\.test-helper\.ts$/.test(f));

  // 3. the old-save pair
  const fixDir = P.fixtures;
  const oldFiles = io.list(fixDir).filter((f) => f.endsWith('.json'));
  const missions = [...new Set(oldFiles.map((f) => f.replace(/^.*?\.(?=[a-z0-9_]+\.json$)/, '').replace(/\.json$/, '')))].sort();
  if (missions.length === 0) throw new Refusal('site-stale', `${fixDir}: no old-save fixtures to re-make`);
  const build = `epoch-close ${tag}: ${line(o.why).slice(0, 80)}`;
  const made: Record<string, string> = {};
  for (const m of missions) made[m] = await io.makeFixture(m, build);
  const fixReport: string[] = [];
  for (const m of missions) {
    const oldFile = oldFiles.find((f) => f.endsWith(`.${m}.json`));
    const a = oldFile === undefined ? null : (JSON.parse(io.readText(`${fixDir}/${oldFile}`)) as { record: { hashAtSave: unknown; simEpoch: number }; after: unknown });
    const b = JSON.parse(made[m]) as { record: { hashAtSave: unknown; simEpoch: number }; after: unknown };
    const same = a !== null && JSON.stringify(a.record.hashAtSave) === JSON.stringify(b.record.hashAtSave) && JSON.stringify(a.after) === JSON.stringify(b.after);
    fixReport.push(`${m}: ${same ? 'hashes identical to the retired file' : `hashes MOVED ${a === null ? '(no retired file)' : `${JSON.stringify(a.after)} -> ${JSON.stringify(b.after)}`}`}; epoch ${a?.record.simEpoch ?? '?'} -> ${b.record.simEpoch}`);
  }
  say(`old-save pair: ${oldFiles.join(', ')} -> ${missions.map((m) => `${tag}.${m}.json`).join(', ')}`);
  for (const r of fixReport) say(`  ${r}`);
  say(`  moved by: ${rows.length > 0 ? `snapshot rows added (${rows.length}): ${rows.join(', ')}` : 'no snapshot row added'}${rtRows.length > 0 ? `; runtime rows added: ${rtRows.join(', ')}` : ''}; sim files changed: ${simFiles.length}`);

  // 4. the witness bytes pin
  const witnessNew = uniformActual(witnessFails, 'the snapshot witness bytes pin');
  if (witnessNew === null) say(`witness bytes pin: ${witnessOld} (unmoved)`);
  else {
    say(`witness bytes pin: ${witnessOld} -> ${witnessNew}`);
    say(`  moved by: ${rows.length > 0 ? `${rows.length} snapshot row${rows.length === 1 ? '' : 's'} appended (${rows.join(', ')})` : 'no row appended; a state change in the 1000-tick world (compare sim files changed below)'}`);
  }

  // 5. runtime digest literals: learned from the two tests that pin them. Their old-save checks fail on the retired pair at this
  // moment (an `others` failure, ignored here and judged by the verify run at the end); the digest checks do not read the pair.
  const dig = io.vitestJson([P.digestShipped, P.officerSave]);
  const dl = readFailures(dig.json as never);
  const byOld = new Map<number, LiteralFailure[]>();
  for (const f of dl.literals) byOld.set(f.old, [...(byOld.get(f.old) ?? []), f]);
  const digestSites: { file: string; apply: (src: string, oldV: number, newV: number) => string | null }[] = [
    { file: P.digestShipped, apply: (s, a, b) => (new RegExp(`const DIGEST_[A-Z0-9_]+ = ${a};`).test(s) ? s.replace(new RegExp(`(const DIGEST_[A-Z0-9_]+ = )${a};`), `$1${b};`) : null) },
    { file: P.officerSave, apply: (s, a, b) => (new RegExp(`runtimeSchemaDigestOf\\(offered\\.runtime\\)\\)\\.toBe\\(${a}\\);`).test(s) ? s.replace(new RegExp(`(runtimeSchemaDigestOf\\(offered\\.runtime\\)\\)\\.toBe\\()${a}\\);`), `$1${b});`) : null) },
  ];
  const digestText: Record<string, string> = {};
  const digestSay: string[] = [];
  for (const [oldV, fs] of byOld) {
    const newV = uniformActual(fs, `the runtime digest literal ${oldV}`);
    if (newV === null) continue;
    let placed = 0;
    for (const site of digestSites) {
      const next = site.apply(digestText[site.file] ?? io.readText(site.file), oldV, newV);
      if (next !== null) {
        digestText[site.file] = next;
        placed++;
      }
    }
    if (placed === 0) throw new Refusal('site-stale', `a runtime-digest check reads ${newV} where ${oldV} is pinned, and no registered site holds ${oldV} (digestSites in epoch-close.ts): the batch changed a digest this tool does not know where to write`);
    digestSay.push(`runtime digest: ${oldV} -> ${newV} (${fs.length} failing check${fs.length === 1 ? '' : 's'}, ${placed} literal site${placed === 1 ? '' : 's'})`);
    digestSay.push(`  moved by: ${rtKinds.length > 0 ? `runtime row kinds added: ${rtKinds.join(', ')}` : 'no runtime row kind added'}${rtRows.length > 0 ? `; rows: ${rtRows.join(', ')}` : ''}`);
  }
  if (byOld.size === 0) digestSay.push('runtime digest literals: unmoved');
  for (const l of digestSay) say(l);

  // 6. credits
  const caps = {
    economyHeldBack: Number(/capped\)\.toBe\(([\d_]+)\)/.exec(io.readText('packages/economy/src/credit-migrate.test.ts'))?.[1].replace(/_/g, '') ?? NaN),
    workerHeldBack: Number(/capped: (\d+) \}/.exec(io.readText('packages/worker/src/account/credit-migrate.test.ts'))?.[1] ?? NaN),
  };
  if (!Number.isFinite(caps.economyHeldBack) || !Number.isFinite(caps.workerHeldBack)) throw new Refusal('site-stale', 'credit-migrate tests: no `capped` literal found');
  const sites = creditSites(oldC, ladder.total, caps);
  const siteFiles = [...new Set(sites.map((s) => s.file))];
  const siteText: Record<string, string> = {};
  if (ladder.total !== oldC) for (const f of siteFiles) siteText[f] = applySites(io.readText(f), sites, f); // refuses a stale registry before any write

  if (o.check) {
    say('--check: nothing written. Still to come on a real run: the runtime-digest literals (step 5, learned from the gate after the pair is re-made) and the fingerprint (last).');
    return { wrote: false, stillRed };
  }

  // ---- writes ----
  for (const f of oldFiles) io.remove(`${fixDir}/${f}`);
  for (const m of missions) io.writeText(`${fixDir}/${tag}.${m}.json`, made[m]);
  const readmeP = `${fixDir}/README.txt`;
  if (io.exists(readmeP)) {
    const entry = `${new Date().toISOString().slice(0, 10)} (epoch-close, epoch ${epoch}): ${line(o.why)} The pair was retired and re-made as ${tag}.<mission>.json with the build string "${build}"; ${fixReport.map((r) => line(r)).join('; ')}.`;
    let rd = io.readText(readmeP);
    const oldTag = oldFiles[0]?.replace(/\.[a-z0-9_]+\.json$/, '');
    if (oldTag !== undefined && oldTag !== tag) rd = rd.replace(`${oldTag}.<mission>.json`, `${tag}.<mission>.json`);
    rd = rd.replace(/^History\. /m, `History. ${entry}\nBefore that: `);
    io.writeText(readmeP, rd);
  }
  if (witnessNew !== null) io.writeText(P.witness, setWitnessLiteral(io.readText(P.witness), witnessNew, line(`${o.why}${rows.length > 0 ? ` Rows appended: ${rows.join(', ')}.` : ''}`)));

  for (const [f, text] of Object.entries(digestText)) io.writeText(f, text);

  // 6. credits
  if (ladder.total !== oldC) {
    for (const f of siteFiles) io.writeText(f, siteText[f]);
    let ps = io.readText(P.playtest);
    ps = ps.replace(/^const LADDER_CREDITS = /m, `// epoch-close (epoch ${epoch}): ${ladder.total - oldC > 0 ? '+' : ''}${ladder.total - oldC}, ${oldC} -> ${ladder.total} (${line(o.why)}).${movers.length > 0 ? ` Moved: ${movers.join('; ')}.` : ''} Was ${oldC}. \`CAMPAIGN_CREDITS\` moves with it.\nconst LADDER_CREDITS = `);
    io.writeText(P.playtest, setConstInt(ps, 'LADDER_CREDITS', ladder.total, P.playtest));
    io.writeText(P.stores, setConstInt(io.readText(P.stores), 'CAMPAIGN_CREDITS', ladder.total, P.stores));
    say(`credit constants written: LADDER_CREDITS, CAMPAIGN_CREDITS ${oldC} -> ${ladder.total}; ${siteFiles.length} files carry derived literals`);
  }

  // 7. the fingerprint, last
  const fpOld = Number(/SIM_EPOCH_RECORD = \{ epoch: \d+, fingerprint: (\d+) \}/.exec(io.readText(P.epoch))?.[1] ?? NaN);
  io.writeText(P.epoch, setEpochRecord(io.readText(P.epoch), epoch, 0, line(o.why)));
  const fpRun = io.vitestJson(['tools/src/sim_epoch.test.ts']);
  const fpFails = readFailures(fpRun.json as never).literals.filter((f) => f.old === 0 && f.test.includes('fingerprint recorded'));
  const fpNew = uniformActual(fpFails, 'the epoch fingerprint');
  if (fpNew === null) throw new Refusal('unrecognised-failure', 'sim_epoch.test.ts did not report a fingerprint for the record the tool wrote (the test changed shape?); the epoch record is left at fingerprint 0 for you to see');
  io.writeText(P.epoch, settleEpochRecord(io.readText(P.epoch), epoch, fpNew, line(o.why)));
  const pinMoves = mb === null ? [] : movedPins(pinsAt(io, mb) ?? [], nowPins); // only an acknowledged one gets here
  const classes = [
    pinMoves.length > 0 ? 'golden pins' : null,
    changed(io, mb, 'packages/sim/src/tuning.ts').length > 0 ? 'tuning.ts' : null,
    changed(io, mb, ...contentDirs(io.readText('tools/src/sim_epoch.test.ts'))).length > 0 ? 'shipped content' : null,
  ].filter((x): x is string => x !== null);
  say(`epoch record: epoch ${curEpoch} -> ${epoch}, fingerprint ${fpOld} -> ${fpNew}`);
  say(`  moved by: ${classes.length > 0 ? `inputs changed against the base: ${classes.join(', ')}` : 'no pin, tuning export or content file differs from the base: only a person reading the history line can say why it moved'}`);

  // verify what was just fed
  const verify = io.vitestJson([
    'tools/src/sim_epoch.test.ts', P.digestShipped, P.officerSave, P.witness, 'tools/src/campaign_credits.test.ts', 'tools/src/credit_bounds.test.ts',
    'packages/economy/src/credit-migrate.test.ts', 'packages/economy/src/stores-numbers.test.ts', 'packages/worker/src/account/credit-grant.test.ts', 'packages/worker/src/account/credit-migrate.test.ts',
  ]);
  const vf = readFailures(verify.json as never);
  for (const f of [...vf.literals, ...vf.others]) stillRed.push(`${f.file.replace(ROOT + '/', '')}: ${f.test}`);
  say(stillRed.length === 0 ? 'verify: every check the tool fed is green' : `verify: STILL RED (${stillRed.length}): ${stillRed.slice(0, 6).join(' | ')}`);
  if (o.playtestLog === null || ladder.total !== oldC) say('now re-run `pnpm playtest` once: its credit lines compare to the constants just written, and the tool did not run it twice.');
  return { wrote: true, stillRed };
}

// ---- the real Io --------------------------------------------------------------------------------------------------------------------

export function realIo(): Io {
  const abs = (rel: string): string => path.resolve(ROOT, rel); // an absolute --playtest-log stays itself
  const sh = (cmd: string, args: string[]): { status: number; out: string } => {
    const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28, env: { ...process.env, NODE_OPTIONS: process.env.NODE_OPTIONS ?? '--max-old-space-size=8192' } });
    return { status: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
  };
  return {
    readText: (rel) => readFileSync(abs(rel), 'utf8'),
    writeText: (rel, text) => writeFileSync(abs(rel), text),
    exists: (rel) => existsSync(abs(rel)),
    list: (rel) => readdirSync(abs(rel)).sort(),
    remove: (rel) => rmSync(abs(rel)),
    git: (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 }),
    run: (args) => sh('pnpm', args),
    vitestJson: (files) => {
      const dir = mkdtempSync(path.join(os.tmpdir(), 'epoch-close-'));
      const out = path.join(dir, 'r.json');
      const r = sh('pnpm', ['exec', 'vitest', 'run', ...files, '--reporter=json', `--outputFile=${out}`]);
      try {
        return { status: r.status, json: JSON.parse(readFileSync(out, 'utf8')) as unknown };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    makeFixture: async (mission, build) => {
      // The README's own recipe (tools/src/fixtures/old-mission-saves/README.txt), run in this process.
      const { HARNESS_SEED, missionWorld } = await import('../mission-harness');
      const { serializeSuspended, suspendMission } = await import('../../../packages/app/src/mission-save');
      const { shippedContentDigest } = await import('../../../packages/app/src/net/content-digest');
      const AFTER = 400;
      const w = missionWorld(mission, {});
      for (let t = 0; t < 2400; t++) w.runtime.step(w.sim.tick());
      const r = await suspendMission({ sim: w.sim, runtime: w.runtime, contentDigest: shippedContentDigest(), missionId: mission, seed: HARNESS_SEED, build, savedAt: 1_795_564_800_000, campaign: { ledger: {} } });
      if (!r.ok) throw new Error(`${r.reason} ${r.detail}`);
      for (let t = 0; t < AFTER; t++) w.runtime.step(w.sim.tick());
      return JSON.stringify({ record: JSON.parse(serializeSuspended(r.record)), after: { ticks: AFTER, sim: w.sim.hash() >>> 0, runtime: w.runtime.digest() >>> 0 } }) + '\n';
    },
    log: (l) => console.log(l),
  };
}

export function parseArgs(argv: readonly string[]): Options | string {
  const kv = new Map<string, string>();
  const flags = new Set<string>();
  for (const a of argv) {
    if (a === '--') continue;
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
    if (m === null) return `unknown argument: ${a}`;
    if (m[2] === undefined) flags.add(m[1]);
    else kv.set(m[1], m[2]);
  }
  const known = new Set(['why', 'epoch', 'base', 'ack-golden', 'playtest-log', 'baseline-playtest', 'fixture-tag', 'check']);
  for (const k of [...kv.keys(), ...flags]) if (!known.has(k)) return `unknown option: --${k}`;
  const why = kv.get('why');
  if (why === undefined || why.trim() === '') return '--why="<the history line: what moved, and why the epoch moves or stays>" is required';
  const epoch = kv.get('epoch');
  if (epoch !== undefined && !/^\d+$/.test(epoch)) return `--epoch must be a whole number, got ${epoch}`;
  return {
    why,
    epoch: epoch === undefined ? null : Number(epoch),
    base: kv.get('base') ?? 'origin/dev',
    ackGolden: (kv.get('ack-golden') ?? '').split(',').filter((s) => s !== ''),
    playtestLog: kv.get('playtest-log') ?? null,
    baselinePlaytest: kv.get('baseline-playtest') ?? null,
    fixtureTag: kv.get('fixture-tag') ?? null,
    check: flags.has('check'),
  };
}

if (isMain(import.meta.url, process.argv[1])) {
  const opts = parseArgs(process.argv.slice(2));
  if (typeof opts === 'string') {
    console.error(opts);
    process.exit(2);
  }
  closeEpoch(opts, realIo()).then(
    (r) => process.exit(r.stillRed.length > 0 ? 4 : 0),
    (e: unknown) => {
      if (e instanceof Refusal) {
        console.error(`REFUSED (${e.code}): ${e.message}\n${e.code === 'unrecognised-failure' ? 'Files were already written: `git diff` shows them.' : 'Nothing was written.'}`);
        process.exit(3);
      }
      throw e;
    },
  );
}
