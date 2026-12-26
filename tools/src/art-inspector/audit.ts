/**
 * GH-2083: the art inspector's baseline audit of the shipped roster. Headless: it reads every GLB under assets/meshes and assets/meshes-half and every
 * texture, portrait, plate and garage close-up under assets/, measures what can be measured without a GPU, and writes
 *   docs/art/roster-ledger.json   one row per asset, with the band tables (STANDING and PROPOSED, each labelled) and the provisional reference set
 *   docs/art/roster-audit.md      the reading: families, bands, the worst twenty, the contact-sheet hand-off
 *
 * REPORT-ONLY: no verdict here sets an exit code, fails a check or gates a merge. Standing bands (anchored or fixed) are adopted; proposed bands
 * (relative to the provisional reference set) are not.
 *
 *   npx tsx tools/src/art-inspector/audit.ts [--out=docs/art] [--only=<substring of an id>] [--rev=<git rev>]
 *
 * The half-size set a mission loads (GH-3179) is judged against bands built from the half files alone, and `halfFindings` (half-sets.ts) says which
 * half files are missing, stale or not half the size (GH-3182).
 *
 * It edits no asset, spends no Meshy credit, and starts no browser. `--only` measures a subset and writes NOTHING (a quick look at a few rows).
 * The output is deterministic for a given tree: no clock, numbers rounded, rows sorted by id.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBands, judgeEntry, judgeLeaveOneOut, type ClassBands, type RosterEntry } from './bands';
import { CHECKS, checkById, appliesTo, type CheckResult } from './checks';
import { BANDED_CLASSES, classify, exposureOf, loadExposureModel, type ArtClass, type AssetSet } from './classify';
import { halfFindings, type HalfFinding } from './half-sets';
import { measureGlb, measureImageFile, type Measures } from './measure-asset';
import { isMain } from '../../is-main.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** Every file the audit measures, relative to assets/ with forward slashes, sorted. */
export function listAssets(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, rel: string, keep: (r: string) => boolean): void => {
    let names: string[];
    try { names = readdirSync(path.join(dir)).sort(); } catch { return; }
    for (const n of names) {
      const p = path.join(dir, n), r = rel ? `${rel}/${n}` : n;
      if (statSync(p).isDirectory()) walk(p, r, keep);
      else if (keep(r)) out.push(r);
    }
  };
  const assets = path.join(root, 'assets');
  walk(path.join(assets, 'meshes'), 'meshes', (r) => r.endsWith('.glb'));
  walk(path.join(assets, 'meshes-half'), 'meshes-half', (r) => r.endsWith('.glb'));
  walk(path.join(assets, 'textures'), 'textures', (r) => /\.(jpg|png)$/.test(r));
  walk(path.join(assets, 'ui/portraits'), 'ui/portraits', (r) => r.endsWith('.png'));
  walk(path.join(assets, 'ui/plates'), 'ui/plates', (r) => r.endsWith('.jpg'));
  walk(path.join(assets, 'ui/garage'), 'ui/garage', (r) => r.endsWith('.jpg'));
  return out.sort();
}

const round = (v: number | null, digits = 4): number | null => (v === null || Number.isNaN(v) ? null : Number(v.toPrecision(digits)));
function roundMeasures(m: Measures): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(m)) {
    out[k] = typeof v === 'number' ? round(v) : Array.isArray(v) ? v.map((x) => round(x as number)) : v;
  }
  return out;
}

interface LedgerRow {
  id: string;
  file: string;
  class: ArtClass;
  variant: string;
  set: AssetSet;
  source: string;
  lastInspectedRev: string;
  verdict: string;
  /** The verdict and distance against bands built WITHOUT this asset (a live member is no longer the reference it is judged against). */
  looVerdict: string;
  looDistance: number | null;
  /** The class has 6 or fewer live members: it carries no proposed (reference-relative) band, only its standing ones. */
  lowSample: boolean;
  /** The verdict against the STANDING bands alone (anchored or fixed: baked light, team mark, metalness, figure height, military albedo, mirror). */
  standingVerdict: string;
  /** What is out of the standing bands. */
  standingFindings: string[];
  distance: number | null;
  exposure: number;
  score: number | null;
  openFindings: string[];
  meshyStyleReference: null;
  meshyInputImage: null;
  measures: Record<string, unknown>;
}

function finding(r: CheckResult, ref: string): string {
  const c = checkById(r.check);
  const f = (v: number | null): string => (v === null ? 'none' : String(round(v, 3)));
  return `${c.label}: ${f(r.value)} ${c.unit}, band [${f(r.lo)}, ${f(r.hi)}] around ${ref}`;
}

/** One measured file, ready to be judged. */
export type AuditEntry = RosterEntry & { file: string; base: string; set: AssetSet; variantExposure: number };

export async function runAudit(opts: { root: string; only?: string; rev: string; log?: (s: string) => void }): Promise<{
  rows: LedgerRow[];
  bands: Map<ArtClass, ClassBands>;
  halfBands: Map<ArtClass, ClassBands>;
  entries: RosterEntry[];
}> {
  const log = opts.log ?? (() => undefined);
  const files = listAssets(opts.root).filter((f) => !opts.only || f.includes(opts.only));
  const model = loadExposureModel(opts.root);
  const entries: AuditEntry[] = [];
  let i = 0;
  for (const rel of files) {
    i++;
    const c = classify(rel);
    const abs = path.join(opts.root, 'assets', rel);
    const m = rel.endsWith('.glb') ? await measureGlb(abs, { cls: c.cls, name: c.base, faction: c.id.startsWith('meshes/civilians/') ? 'civilian' : undefined }) : measureImageFile(abs);
    entries.push({ id: c.id, cls: c.cls, variant: c.variant, set: c.set, m, file: `assets/${rel}`, base: c.base, variantExposure: exposureOf(c, model) });
    if (i % 25 === 0) log(`  ${i}/${files.length} measured`);
  }
  return { ...judgeRoster(entries, opts.rev), entries };
}

/** Each file against the bands of its own set: a half file has half the texel density, and is judged against half files. */
export function judgeRoster(entries: readonly AuditEntry[], rev: string): {
  rows: LedgerRow[];
  bands: Map<ArtClass, ClassBands>;
  halfBands: Map<ArtClass, ClassBands>;
} {
  const sets: Record<AssetSet, AuditEntry[]> = { full: entries.filter((e) => e.set === 'full'), half: entries.filter((e) => e.set === 'half') };
  const bands = buildBands(sets.full);
  const halfBands = buildBands(sets.half);
  const rows: LedgerRow[] = entries.map((e) => {
    const own = e.set === 'half' ? halfBands : bands;
    const j = judgeEntry(e, own);
    const cb = own.get(e.cls);
    const refName = cb ? cb.reference.join(', ') : 'no class reference';
    const verdict = BANDED_CLASSES.includes(e.cls) ? j.verdict : 'cannot judge';
    const lo = BANDED_CLASSES.includes(e.cls) ? judgeLeaveOneOut(e, sets[e.set]) : j;
    const sj = BANDED_CLASSES.includes(e.cls) ? judgeEntry(e, own, 'standing') : j;
    const looVerdict = BANDED_CLASSES.includes(e.cls) ? lo.verdict : 'cannot judge';
    return {
      id: e.id,
      file: e.file,
      class: e.cls,
      variant: e.variant,
      set: e.set,
      source: e.m.source === 'image' ? (e.cls === 'portrait_character' ? 'generated image' : 'render') : e.m.source,
      lastInspectedRev: rev,
      verdict: verdict === 'cannot judge' && !BANDED_CLASSES.includes(e.cls) ? 'cannot judge: no class reference (not a roster-scale asset)' : verdict,
      looVerdict,
      looDistance: looVerdict === 'cannot judge' ? null : round(lo.distance, 3),
      lowSample: cb ? cb.lowSample : false,
      standingVerdict: BANDED_CLASSES.includes(e.cls) ? sj.verdict : 'cannot judge',
      standingFindings: sj.results.filter((r) => !r.inBand).sort((a, b) => b.d - a.d || a.check.localeCompare(b.check)).map((r) => finding(r, 'the standing target')),
      distance: verdict === 'cannot judge' ? null : round(j.distance, 3),
      exposure: round(e.variantExposure, 3) as number,
      score: verdict === 'cannot judge' ? null : round(j.distance * e.variantExposure, 3),
      openFindings: j.results.filter((r) => !r.inBand).sort((a, b) => b.d - a.d || a.check.localeCompare(b.check)).map((r) => finding(r, refName)),
      meshyStyleReference: null,
      meshyInputImage: null,
      measures: roundMeasures(e.m),
    };
  });
  return { rows, bands, halfBands };
}

/** Pretty-print the ledger with one row per line, so a diff of a re-audit reads row by row and the file stays small. */
export function formatLedger(ledger: { rows: unknown[] } & Record<string, unknown>): string {
  const { rows, ...rest } = ledger;
  const head = JSON.stringify(rest, null, 2).replace(/\n}$/, '');
  return `${head},\n  "rows": [\n${rows.map((r) => `    ${JSON.stringify(r)}`).join(',\n')}\n  ]\n}`;
}

function revOf(): string {
  try { return execFileSync('git', ['rev-parse', '--short=9', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(); } catch { return 'unknown'; }
}

// -- the report --------------------------------------------------------------------------------------------------------------------------------

/** Contact-sheet cameras (needs renders: the hand-off to RL Old Mac). */
export const CONTACT_SHEET_CAMERAS = [
  { id: 'play', zoom: 1.0, azimuthsDeg: [0], note: "the game's own dimetric camera (ELEVATION = asin(TILE_H / TILE_W), fixed 45 degree azimuth) at play zoom: the way a player sees it" },
  { id: 'close', zoom: 0.6, azimuthsDeg: [0], note: 'the same camera at close zoom (where the kit LOD swaps)' },
  { id: 'turntable', zoom: 1.0, azimuthsDeg: [0, 90, 180, 270], note: 'four azimuths of the asset about its own vertical axis at play zoom: the generator-tell inspection (seams, mirroring, fused parts)' },
] as const;

/** The half-size set's own section: its rows, its density bands, and what `halfFindings` says of the files. */
function halfSection(rows: readonly LedgerRow[], bands: ReadonlyMap<ArtClass, ClassBands>, findings: readonly HalfFinding[]): string[] {
  const L = ['## The half-size set', '', `${rows.length} files under \`assets/meshes-half/\`, which a mission loads (GH-3179). Each is judged against bands built from the half files alone, never the full files'. A class of six or fewer has no proposed band, as above. These rows are in the ledger (\`set\`: \`half\`) and in none of the tables above.`, ''];
  L.push(findings.length ? `**${findings.length} fault${findings.length === 1 ? '' : 's'}:**` : 'Every half file is there, current and half the size.');
  for (const f of findings) L.push(`- ${f.file}: ${f.fault} (${f.why})`);
  L.push('', '| Class | Half files | Texel density band (px/m) |', '|---|---|---|');
  for (const cb of bands.values()) {
    const b = cb.bands.find((x) => x.check === 'texel_density');
    L.push(`| ${cb.cls} | ${cb.members} | ${b ? `proposed ${round(b.lo, 3)} to ${round(b.hi, 3)}` : 'none'} |`);
  }
  L.push('', '| Asset | Class | Texel density (px/m) | Verdict |', '|---|---|---|---|');
  for (const r of rows) L.push(`| \`${r.id}\` | ${r.class} | ${r.measures.texelDensity ?? 'n/a'} | ${r.verdict} |`);
  L.push('');
  return L;
}

export function renderReport(all: readonly LedgerRow[], bands: ReadonlyMap<ArtClass, ClassBands>, rev: string, halfBands: ReadonlyMap<ArtClass, ClassBands> = new Map(), findings: readonly HalfFinding[] = []): string {
  const rows = all.filter((r) => r.set !== 'half');
  const L: string[] = [];
  const pct = (n: number, d: number): string => (d ? `${Math.round((100 * n) / d)}%` : '0%');
  L.push('# Roster audit: the baseline as of v0.136.0 (GH-2083)', '');
  L.push(`Measured headless from the shipped files at revision ${rev}: no GPU, no browser, no Meshy, no asset edited. Every number is in \`docs/art/roster-ledger.json\`; regenerate both with \`pnpm art:audit\`.`, '');
  L.push('**Status: REPORT-ONLY. Nothing gates on a band.** Two kinds of band, labelled everywhere below. **STANDING** bands are adopted (by the lead\'s delegation, 8 Dec): the six anchored or fixed ones, which do not depend on any reference asset. **PROPOSED** bands are the reference-relative ones and are **not adopted**: the reference set they hang on is **provisional**. A class of six or fewer live members carries no proposed band at all, and the texture family of a class split between the two families is **left open for the lead**.', '');
  L.push('**What a band means.** A **standing** band is tied to something outside the roster: baked light to 0 +/- 0.15 (a de-lit albedo), the team mark to 1.0 to 2.5% of the surface (`TEAM_FRACTION_BAND`; centred 1.75%), authored metalness to the runtime\'s environment cap of 0.7, soldier height to 1.46 to 2.1 m (1.75 x/ 1.2), albedo of the military classes to 0.069 to 0.176 (the skill\'s olive drab, about 0.11 linear, x/ 1.6), and mirroring to a fixed 0.35 read off the data. A **proposed** band is a tolerance around the provisional reference asset\'s own value, so it measures **consistency with today\'s roster, not realism**, and it fails the leave-one-out test on most of the roster in the larger classes (the leave-one-out columns of the verdict table below), which is why it is not adopted and the reference set is provisional. The **leave-one-out** verdict judges an asset against proposed bands built without it, so a reference is not graded against itself.', '');
  const live = rows.filter((r) => r.variant === 'live');
  L.push(`## What was measured`, '', `${rows.length} rows: ${rows.filter((r) => r.file.endsWith('.glb')).length} GLBs and ${rows.filter((r) => !r.file.endsWith('.glb')).length} images (ground tiles, portraits, plates, garage close-ups). ${live.length} are live assets; the rest are wreck, LOD and construction variants.`, '');
  // Family table
  L.push('## The two families, measured', '', 'Class by class: how many live assets carry a Meshy bake and how many are flat palette parts, and the median texel density of the baked ones. This is the "photo-baked vehicles beside flat trees and rocks" finding, as numbers.', '');
  L.push('| Class | Live assets | Meshy bake | Mixed | Flat palette | Median texel density (px/m) | Median albedo luma | Median 95th-pct saturation |', '|---|---|---|---|---|---|---|---|');
  const med = (xs: number[]): string => {
    if (!xs.length) return 'n/a';
    const s = [...xs].sort((a, b) => a - b);
    const m = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
    return String(round(m, 3));
  };
  for (const cls of BANDED_CLASSES.filter((c) => live.some((r) => r.class === c && r.file.endsWith('.glb')))) {
    const rs = live.filter((r) => r.class === cls);
    const ms = (k: string): number[] => rs.map((r) => r.measures[k]).filter((x): x is number => typeof x === 'number');
    const fam = (f: string): number => rs.filter((r) => r.measures.family === f).length;
    L.push(`| ${cls} | ${rs.length} | ${fam('baked')} (${pct(fam('baked'), rs.length)}) | ${fam('mixed')} | ${fam('flat')} (${pct(fam('flat'), rs.length)}) | ${med(ms('texelDensity'))} | ${med(ms('albedoLuma'))} | ${med(ms('satP95'))} |`);
  }
  L.push('');
  // Reference set
  L.push('## The provisional reference set', '', 'One live asset per banded class: the **medoid**, the member that sits closest to the rest of its class across the checks (each axis standardised by the class\'s median absolute deviation). It is a measurement, not a taste, and it is **provisional**: it feeds only the proposed bands, which are not adopted. A class with six or fewer live members (**low sample**) is given no proposed band, so its reference is recorded but used for nothing. Where a class has fewer than three live members the sole or first member stands in ("sole"). **The lead passes this list or replaces it; a different reference moves every proposed band of its class and no standing band.**', '');
  L.push('| Class | Provisional reference | Basis | Live members | Sample | Proposed bands | Family check |', '|---|---|---|---|---|---|---|');
  for (const cb of bands.values()) L.push(`| ${cb.cls} | \`${cb.reference.join('`, `')}\` | ${cb.basis} | ${cb.members} | ${cb.lowSample ? 'LOW SAMPLE (6 or fewer)' : 'ok'} | ${cb.relativeBands ? 'drawn (not adopted)' : 'none: standing bands only'} | ${cb.familyOpen ? 'open: split between the two families, the lead\'s call' : cb.lowSample ? 'none (low sample)' : cb.mixedReference ? 'not judged: the reference is a mixed asset' : 'judged (proposed)'} |`);
  L.push('');
  // Bands
  L.push('## Bands per check per class: standing and proposed', '', 'Band = a value range per check. **STANDING** cells (bold, anchored or fixed: they do not move with the reference) are adopted and report-only. **proposed** cells are the reference\'s value with the tolerance of the check (the reason for each tolerance is in `tools/src/art-inspector/checks.ts`) and are **not adopted**. `x` bands are multiplicative; the rest are absolute; "upper" bands only fail a value above. A blank cell means the check does not apply, the reference has no value for it, or the class is a low sample (no proposed band).', '');
  const checkIds = CHECKS.map((c) => c.id);
  L.push(`| Class | ${checkIds.join(' | ')} |`, `|---|${checkIds.map(() => '---').join('|')}|`);
  for (const cb of bands.values()) {
    const cells = CHECKS.map((c) => {
      const b = cb.bands.find((x) => x.check === c.id);
      if (!b) return '';
      const f = (v: number | null): string => (v === null ? '' : String(round(v, 3)));
      return c.fixedHi !== undefined ? `**standing** <= ${c.fixedHi}` : `${b.status === 'standing' ? '**standing** ' : 'proposed '}${f(b.lo) || 'any'} to ${f(b.hi)}`;
    });
    L.push(`| ${cb.cls} | ${cells.join(' | ')} |`);
  }
  L.push('');
  // Classes split between the two families
  const split = [...bands.values()].filter((cb) => cb.familyOpen);
  if (split.length) {
    L.push('## Classes split between the two families: the register is the lead\'s to choose', '', 'In these classes a quarter to three quarters of the live assets carry a Meshy bake and the rest are flat palette parts. **No family band is drawn for them: this audit does not choose.** Whichever family the lead picks for the class decides which half is out of register, and a choice implies re-bakes, which are spend. Both choices, so the lead can read the cost of each:', '');
    L.push('| Class | Baked or mixed | Flat | Median texel density of the baked (px/m) |', '|---|---|---|---|');
    for (const cb of split) {
      const rs = live.filter((r) => r.class === cb.cls);
      const b = rs.filter((r) => r.measures.family !== 'flat');
      const f = rs.filter((r) => r.measures.family === 'flat');
      L.push(`| ${cb.cls} | ${b.length}: ${b.map((r) => `\`${r.id.split('/').pop()}\``).join(', ')} | ${f.length}: ${f.map((r) => `\`${r.id.split('/').pop()}\``).join(', ')} | ${med(b.map((r) => r.measures.texelDensity).filter((x): x is number => typeof x === 'number'))} |`);
    }
    L.push('');
  }
  // Verdicts
  L.push('## Verdicts: against the standing bands, and against the proposed ones', '', 'Report-only. **Out, standing** judges each asset against the adopted bands alone (the six anchored or fixed checks): the reading that stands. The next three columns judge each asset against every band the class carries, standing and proposed (a reference reads in register on its own proposed bands by construction). The last two judge each LIVE asset against proposed bands built **without it** (leave-one-out): the honest reading of "does it belong". A low-sample class carries no proposed band, so its two readings agree.', '');
  L.push('| Class | Out, standing | In register | Out of register | Cannot judge | Out, leave-one-out | In, leave-one-out | Sample |', '|---|---|---|---|---|---|---|---|');
  for (const cls of BANDED_CLASSES) {
    const rs = live.filter((r) => r.class === cls);
    if (!rs.length) continue;
    const v = (s: string): number => rs.filter((r) => r.verdict === s).length;
    const lv = (x: string): number => rs.filter((r) => r.looVerdict === x).length;
    L.push(`| ${cls} | ${rs.filter((r) => r.standingVerdict === 'out of register').length} of ${rs.filter((r) => r.standingVerdict !== 'cannot judge').length} | ${v('in register')} | ${v('out of register')} | ${v('cannot judge')} | ${lv('out of register')} | ${lv('in register')} | ${rs.some((r) => r.lowSample) ? 'LOW' : 'ok'} |`);
  }
  L.push('');
  // Worst twenty
  const ranked = rows.filter((r) => r.score !== null && r.verdict === 'out of register').sort((a, b) => (b.score as number) - (a.score as number) || a.id.localeCompare(b.id)).slice(0, 20);
  L.push('## The worst twenty: distance from the class reference x exposure', '', 'Distance is the RMS of the deviations across the checks that apply, each in band half-widths (0 on the reference, 1 on a band edge; one check capped at 6). Exposure is how often a player sees it (0..1; the model is in `classify.ts` and its numbers are in the ledger; wreck, LOD and construction variants are weighted down). This list feeds GH-2049 and GH-2052.', '');
  L.push('| # | Asset | Class | Distance | Exposure | Score | Worst checks |', '|---|---|---|---|---|---|---|');
  ranked.forEach((r, k) => {
    L.push(`| ${k + 1} | \`${r.id}\` | ${r.class} | ${r.distance} | ${r.exposure} | ${r.score} | ${r.openFindings.slice(0, 2).map((s) => s.split(':')[0]).join('; ')} |`);
  });
  L.push('');
  // Hand-off
  L.push('## Contact sheets: the hand-off to RL Old Mac', '', 'A contact sheet needs renders, which this headless audit does not make. One sheet per class, every live member in one neutral rig: same light (`SUN_DIRECTION`), same ground (the theme\'s default tile at zero relief), same scale, same camera; outliers show in one look. Cameras:', '');
  for (const c of CONTACT_SHEET_CAMERAS) L.push(`- **${c.id}**: zoom ${c.zoom}, azimuths ${c.azimuthsDeg.join(', ')}: ${c.note}.`);
  L.push('', 'State backend, resolution, preset and tick with every capture; compare only like with like. One browser, own port, music off, never port 5177.', '');
  L.push('| Sheet | Assets (live variants) | Cameras |', '|---|---|---|');
  for (const cls of BANDED_CLASSES) {
    if (['ground_tile', 'portrait_character', 'portrait_unit', 'plate', 'garage_closeup'].includes(cls)) continue;
    const rs = live.filter((r) => r.class === cls);
    if (rs.length) L.push(`| ${cls} (${rs.length}) | ${rs.map((r) => `\`${r.id.replace(/^meshes\//, '')}\``).join(', ')} | play, close, turntable |`);
  }
  L.push('', 'The image classes (ground tiles, portraits, plates, close-ups) need no render: a grid of the files themselves, at one scale, is the sheet.', '');
  L.push(...halfSection(all.filter((r) => r.set === 'half'), halfBands, findings));
  L.push('## What this audit cannot see', '', 'Waxy skin, mushy cloth or webbing, fused faces or hands, smeared lettering or insignia, melted small parts (straps, antennas, hands, wheels, barrels), value against each theme\'s ground, and whether a team mark reads at play zoom. Those need a capture and an eye (the tech-artist\'s and the inspector\'s first-sight pass); the headless tells it does compute are baked light, mirroring and texture seams. A row with no applicable check reads "cannot judge", never "in register".', '');
  return L.join('\n');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const arg = (k: string): string | undefined => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
  const out = path.resolve(ROOT, arg('out') ?? 'docs/art');
  const only = arg('only');
  const rev = arg('rev') ?? revOf();
  const t0 = Date.now();
  const { rows, bands, halfBands } = await runAudit({ root: ROOT, only, rev, log: (s) => console.log(s) });
  console.log(`measured ${rows.length} rows in ${Math.round((Date.now() - t0) / 1000)} s`);
  const findings = halfFindings(path.join(ROOT, 'assets'));
  for (const f of findings) console.log(`half-size set: ${f.file}: ${f.fault} (${f.why})`);
  if (only) {
    for (const r of rows) console.log(`${r.verdict.padEnd(16)} ${String(r.distance).padStart(6)} ${r.id}  ${r.openFindings.slice(0, 2).join(' | ')}`);
    console.log('--only given: nothing written.');
    return;
  }
  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { version: string };
  const ledger = {
    schema: 1,
    release: `v${pkg.version}`,
    revision: rev,
    status: 'REPORT-ONLY, nothing gates (GH-2083). STANDING: the anchored and fixed bands (adopted 8 Dec by the lead\'s delegation). PROPOSED, NOT ADOPTED: the reference-relative bands; the reference set is PROVISIONAL; low-sample classes carry no proposed band; the family of the split classes is the lead\'s call',
    checks: CHECKS.map((c) => ({ id: c.id, label: c.label, unit: c.unit, mode: c.mode, tolerance: c.tol, side: c.side, fixedHi: c.fixedHi ?? null, why: c.why, anchor: c.anchor ?? null, classes: BANDED_CLASSES.filter((k) => appliesTo(c, k)) })),
    halfBands: [...halfBands.values()].map((b) => ({ class: b.cls, reference: b.reference, liveMembers: b.members, bands: b.bands.map((x) => ({ check: x.check, status: x.status, ref: round(x.ref), lo: round(x.lo), hi: round(x.hi) })) })),
    referenceSet: [...bands.values()].map((b) => ({ class: b.cls, reference: b.reference, basis: b.basis, provisional: true, liveMembers: b.members, lowSample: b.lowSample, relativeBands: b.relativeBands, mixedReference: b.mixedReference, familyOpen: b.familyOpen })),
    bands: [...bands.values()].map((b) => ({ class: b.cls, relativeBands: b.relativeBands, familyOpen: b.familyOpen, bands: b.bands.map((x) => ({ check: x.check, status: x.status, anchored: x.anchored === true, ref: round(x.ref), lo: round(x.lo), hi: round(x.hi) })) })),
    rows,
    worstTwenty: rows
      .filter((r) => r.set === 'full' && r.score !== null && r.verdict === 'out of register')
      .sort((a, b) => (b.score as number) - (a.score as number) || a.id.localeCompare(b.id))
      .slice(0, 20)
      .map((r, k) => ({ rank: k + 1, id: r.id, class: r.class, distance: r.distance, exposure: r.exposure, score: r.score })),
    contactSheetCameras: CONTACT_SHEET_CAMERAS,
  };
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, 'roster-ledger.json'), `${formatLedger(ledger)}\n`);
  writeFileSync(path.join(out, 'roster-audit.md'), `${renderReport(rows, bands, rev, halfBands, findings)}\n`);
  console.log(`wrote ${path.join(out, 'roster-ledger.json')} and roster-audit.md`);
}

if (isMain(import.meta.url, process.argv[1])) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
