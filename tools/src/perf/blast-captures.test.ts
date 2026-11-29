import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BLAST_SUBJECTS,
  BLOOM_COOLED_CEILING,
  ceilingVerdict,
  JOLT_LADDER_MS,
  LAYER_FLOORS,
  SAMPLE_MS,
  SHORT_LADDER_MS,
  annotateReadings,
  cameraTileOf,
  edgeScanAges,
  edgeScanSchedule,
  edgeSpreadLines,
  floorLine,
  killedTargetMustSurvive,
  layerVerdict,
  type LayerReading,
  readingAccepted,
  subjectVotesOn,
  subjectRunsLayer,
  sampleLadder,
  parseSettleResult,
  settleLine,
  settleScript,
  sheetIndex,
  steadyRunEnd,
  toggleRungFor,
  unsteadySettleRefusal,
} from './blast-captures';
import missileImpactJson from '../../../data/vfx/missile_impact.json';

describe('the ten-second ladder', () => {
  // G0 #14: "judge on 10 s of motion". 200 ms is the coarsest step at which a
  // 450 ms fireball still lands on more than one frame -- a ladder that can
  // miss the fireball entirely would photograph the smoke and call it a blast.
  it('covers ten seconds inclusive of both ends, every 200 ms', () => {
    const ladder = sampleLadder(10_000, 200);
    expect(ladder[0]).toBe(0);
    expect(ladder[ladder.length - 1]).toBe(10_000);
    expect(ladder).toHaveLength(51);
    expect(SAMPLE_MS).toEqual(ladder);
  });

  it('samples the fireball at least three times before it is over', () => {
    // EXPLOSION_BURST_DEFAULT_DURATION_MS is 450.
    expect(SAMPLE_MS.filter((ms) => ms < 450).length).toBeGreaterThanOrEqual(3);
  });

  it('refuses a step that does not divide the window, rather than silently truncating', () => {
    expect(() => sampleLadder(10_000, 300)).toThrow(/divide/);
  });
});

describe('the subject list', () => {
  // Both halves of the package, because a sheet that photographs only the
  // vehicle proves nothing about the mortar sharing at its own power.
  it('carries a vehicle kill and an indirect impact', () => {
    expect(BLAST_SUBJECTS.map((s) => s.mode)).toContain('kill');
    expect(BLAST_SUBJECTS.map((s) => s.mode)).toContain('impact');
    // Polish VR-22: the top of the event ladder has a witness of its own.
    expect(BLAST_SUBJECTS.map((s) => s.mode)).toContain('collapse');
  });
  it('gives every subject a distinct id', () => {
    // `--only=<id>` selects on it and every file name carries it, so two
    // subjects sharing one would overwrite each other's ladder silently.
    const ids = BLAST_SUBJECTS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('sheetIndex', () => {
  // The index is the half of the evidence that survives R-E's git-ignored
  // storage: the PNGs live under .superpowers/ and the NUMBERS get quoted.
  it('names every capture condition, not just the file', () => {
    const md = sheetIndex('before', [
      { subject: 'mbt_lavi', mode: 'kill', ms: 200, zoom: 2.5, tick: 140, file: 'a.png' },
    ]);
    expect(md).toContain('before');
    expect(md).toContain('mbt_lavi');
    expect(md).toContain('200');
    expect(md).toContain('2.5');
    expect(md).toContain('140');
  });
});

describe('the subject list, after the relief subjects landed (and the &nomesh one retired)', () => {
  it('carries no billboard-path subject', () => {
    for (const s of BLAST_SUBJECTS) expect(s.flags ?? [], `subject "${s.id}"`).not.toContain('nomesh');
  });

  // The three comparison subjects parade on rows 0-7 of
  // beit_sahwan_outskirts, which are open ground end to end -- the same band
  // wreck-captures.ts parades on, and the reason it does. The four the AFTER
  // set added are deliberately NOT on it: two of them exist precisely to stand
  // on relief, and scoping this check to the parade is what keeps it meaning
  // something rather than being deleted.
  it('keeps every parade subject on the open northern band', () => {
    // A collapse stands on a BUILDING, and no building stands on the band.
    const parade = BLAST_SUBJECTS.filter((s) => s.map === undefined && s.mode !== 'collapse');
    expect(parade.length).toBeGreaterThanOrEqual(3);
    for (const s of parade) expect(s.y).toBeLessThanOrEqual(7);
  });

  it('puts the relief subjects on the two maps that have any', () => {
    const maps = BLAST_SUBJECTS.filter((s) => s.map !== undefined).map((s) => s.map);
    expect(maps).toContain('qarn_hadid');
    expect(maps).toContain('tel_marum');
  });

  it('spawns a real unit type for every subject whose id is not one', () => {
    // `id` is the subject's own name and doubles as the unit type only where
    // `typeId` is absent. Every after-set subject is named for what it
    // photographs rather than for what it spawns -- and carries its own
    // `ladderMs`, which is what tells the two groups apart -- so it MUST
    // declare one, or `spawnSubjects` looks up a type that does not exist and
    // the whole run dies at the first page.
    for (const s of BLAST_SUBJECTS) {
      if (s.ladderMs !== undefined) expect(s.typeId, `subject "${s.id}"`).toBeDefined();
    }
  });

  it('hand-ticks only a kill or a collapse, because only those have a freeze to preserve', () => {
    // `triggerImpact` pumps its own 16 ms frames to the landing and starts its
    // ladder at a true zero, so it never went through `step(1)`'s latched frame
    // in the first place -- `handTick` there would claim a fix for a problem
    // that path does not have.
    for (const s of BLAST_SUBJECTS) {
      if (s.handTick === true) expect(['kill', 'collapse'], `subject "${s.id}"`).toContain(s.mode);
    }
  });
});

describe('the ladders the after-set added', () => {
  // 70 ms is `catastrophic_kill.json`'s own `hit_stop_ms` at full power, and
  // the whole complaint the jolt ladder answers is that the freeze runs FIRST
  // with the shake at exactly zero. A ladder whose rungs straddled that window
  // in one step would photograph a held frame and a shaken one and nothing in
  // between, which is the picture that reads as broken.
  it('resolves the 70 ms freeze at better than one frame per rung', () => {
    const inside = JOLT_LADDER_MS.filter((ms) => ms <= 70);
    expect(inside.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < inside.length; i++) expect(inside[i] - inside[i - 1]).toBeLessThanOrEqual(16);
  });

  it('runs past the authored shake duration, so the jolt is seen ending', () => {
    // `screen_shake.duration_ms` is 420.
    expect(JOLT_LADDER_MS[JOLT_LADDER_MS.length - 1]).toBeGreaterThan(420);
  });

  it('keeps the short ladder short enough to be worth taking', () => {
    expect(SHORT_LADDER_MS.length).toBeLessThan(SAMPLE_MS.length / 4);
    expect(SHORT_LADDER_MS[0]).toBe(0);
  });
});

describe('the toggle A/B votes now (R-M)', () => {
  // A floor is a third of a measured signal, never a guess -- and the reason
  // a zero must FAIL is the whole argument debug-layers.ts makes: a layer
  // that resolves to no objects produces a zero delta, and a check that
  // passed on zero would read a deleted layer as a healthy one.
  it('fails a zero delta rather than passing it', () => {
    expect(layerVerdict('decals', { diffPixels: 0, meanAbsChannelDelta: 0 }).ok).toBe(false);
    expect(layerVerdict('blast-light', { diffPixels: 0, meanAbsChannelDelta: 0 }).ok).toBe(false);
  });

  it('passes a delta comfortably over the measured floor', () => {
    const floor = LAYER_FLOORS.decals;
    expect(
      layerVerdict('decals', {
        diffPixels: floor.minDiffPixels * 3,
        meanAbsChannelDelta: floor.minMeanAbsChannelDelta * 3,
      }).ok
    ).toBe(true);
  });

  it('fails on EITHER metric, not only their conjunction', () => {
    // On `blast-light`, whose two floors are both positive. `decals` cannot
    // express this case at all -- its pixel floor is 0 on purpose (see the
    // next spec), so a reading with 0 pixels clears that half by definition.
    const f = LAYER_FLOORS['blast-light'];
    expect(layerVerdict('blast-light', { diffPixels: f.minDiffPixels * 3, meanAbsChannelDelta: 0 }).ok).toBe(
      false
    );
    expect(
      layerVerdict('blast-light', { diffPixels: 0, meanAbsChannelDelta: f.minMeanAbsChannelDelta * 3 }).ok
    ).toBe(false);
  });

  it('lets a layer gate on magnitude alone, and only when its own signal says so', () => {
    // `baseline.ts`'s `relief`/`ground-albedo` precedent: "EIGHT pixels: a
    // third of that is not a floor". A `minDiffPixels` of 0 is a DECISION, so
    // it is allowed only where the measured pixel signal is itself 0 -- a
    // layer that moves pixels and gates on none of them would be a check
    // quietly giving up half of itself.
    for (const [layer, f] of Object.entries(LAYER_FLOORS)) {
      if (f.minDiffPixels > 0) continue;
      expect(f.measured.minDiffPixels, `${layer}: gates on magnitude alone`).toBe(0);
      expect(f.minMeanAbsChannelDelta, `${layer}: magnitude floor carries the whole check`).toBeGreaterThan(0);
    }
    // And a zero reading still fails, which is the whole point.
    expect(layerVerdict('decals', { diffPixels: 0, meanAbsChannelDelta: 0 }).ok).toBe(false);
  });

  it('records a sample size beside every floor, because a range with no n is an anecdote', () => {
    for (const f of Object.values(LAYER_FLOORS)) expect(f.rationale).toMatch(/\b\d+ runs?\b/);
  });

  it('keeps every floor at or above a third of the signal it was derived from', () => {
    // The standard `baseline.ts`'s own `layerChecks` are held to, asserted
    // rather than claimed: lowering a floor below that third weakens the check
    // silently, and nothing else in this file would notice.
    for (const [layer, f] of Object.entries(LAYER_FLOORS)) {
      expect(f.measured.runs, `${layer}: sample size`).toBeGreaterThanOrEqual(3);
      expect(f.minDiffPixels, `${layer}: px floor vs a third of ${f.measured.minDiffPixels}`).toBeGreaterThanOrEqual(
        f.measured.minDiffPixels / 3
      );
      expect(
        f.minMeanAbsChannelDelta,
        `${layer}: magnitude floor vs a third of ${f.measured.minMeanAbsChannelDelta}`
      ).toBeGreaterThanOrEqual(f.measured.minMeanAbsChannelDelta / 3);
      // And never AT the signal: a floor that rides its own measurement goes
      // red on the first quiet run rather than on the first regression. The
      // magnitude always; the pixel count only where it is gated at all.
      if (f.minDiffPixels > 0) {
        expect(f.minDiffPixels, `${layer}: px floor is not the signal itself`).toBeLessThan(
          f.measured.minDiffPixels
        );
      }
      expect(f.minMeanAbsChannelDelta).toBeLessThan(f.measured.minMeanAbsChannelDelta);
    }
  });

  it('names only layers the renderer can actually toggle', () => {
    // The same technique `baseline.test.ts` uses, for the same reason:
    // `@lions/tools` does not depend on `@lions/render` and should not start,
    // so the declaration is READ. A name the renderer does not know throws in
    // the page, which surfaces only once somebody runs the browser half --
    // this catches it in `pnpm test`.
    const src = readFileSync(
      path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../packages/render/src/three/debug-layers.ts'),
      'utf8'
    );
    const m = /export const DEBUG_LAYERS = \[([^\]]*)\] as const;/.exec(src);
    if (!m) throw new Error('could not find DEBUG_LAYERS in packages/render/src/three/debug-layers.ts');
    // Comments are stripped first: an apostrophe in one (main's "the bake's own
    // values" above `unit-surface`) shifted the quote pairing and hid every
    // name after it -- `smoke-screen` first, once it landed below.
    const body = m[1].replace(/\/\/.*$/gm, '');
    const known = [...body.matchAll(/'([^']+)'/g)].map((x) => x[1]);
    expect(known.length).toBeGreaterThan(0);
    for (const layer of Object.keys(LAYER_FLOORS)) expect(known, `floor for layer "${layer}"`).toContain(layer);
  });

  it('refuses a layer it has no floor for, rather than passing it', () => {
    const v = layerVerdict('ground-albedo', { diffPixels: 999_999, meanAbsChannelDelta: 99 });
    expect(v.ok).toBe(false);
    expect(v.reasons.join(' ')).toMatch(/no floor/);
  });

  it('names the tone column rather than printing a bare "0 px" for a zero-pixel floor', () => {
    // `LAYER_FLOORS.decals.minDiffPixels` is 0 by decision (see its own
    // comment), and the sheet's banner three lines above this listing says
    // "a zero is a FAILURE here" -- a bare `0 px` beside a floor that is
    // *supposed* to be zero reads as the opposite of what the banner claims.
    // The "a third of 0 px" clause further along the SAME line is a report of
    // the historical MEASUREMENT, not the floor, so it is deliberately left
    // alone -- only the floor's own leading number is replaced.
    expect(LAYER_FLOORS.decals.minDiffPixels).toBe(0);
    const line = floorLine('decals', LAYER_FLOORS.decals);
    expect(line).not.toContain('decals`: 0 px');
    expect(line).toContain('pixel count does not gate this layer -- the tone column votes');
  });

  it('still prints the plain pixel count for a floor that gates on it', () => {
    const f = LAYER_FLOORS['blast-light'];
    expect(f.minDiffPixels).toBeGreaterThan(0);
    const line = floorLine('blast-light', f);
    expect(line).toContain(`${f.minDiffPixels} px`);
    expect(line).not.toContain('does not gate this layer');
  });
});

describe('a negative witness holds a ceiling, not a floor', () => {
  const c = { maxDiffPixels: 50, maxMeanAbsChannelDelta: 0.05, measured: 'test' };
  it('passes a zero and refuses either metric over its ceiling', () => {
    expect(ceilingVerdict(c, { diffPixels: 0, meanAbsChannelDelta: 0 }).ok).toBe(true);
    expect(ceilingVerdict(c, { diffPixels: 51, meanAbsChannelDelta: 0 }).ok).toBe(false);
    expect(ceilingVerdict(c, { diffPixels: 0, meanAbsChannelDelta: 0.06 }).ok).toBe(false);
  });
  it('is not a floor voter on that layer', () => {
    expect(subjectVotesOn({ ceilings: { bloom: c } }, 'bloom')).toBe(false);
    expect(subjectVotesOn({ ceilings: { bloom: c } }, 'decals')).toBe(true);
  });
  it('is carried by the two cooled subjects, at rungs their ladders reach, and only on bloom', () => {
    for (const [id, atMs] of [['apc_eitan_cooled', 7000], ['mortar_cooled', 3000]] as const) {
      const s = BLAST_SUBJECTS.find((x) => x.id === id);
      expect(s, id).toBeDefined();
      expect(Object.keys(s?.ceilings ?? {})).toEqual(['bloom']);
      expect(s?.votesOnly).toEqual(['bloom']);
      expect(toggleRungFor('bloom', s?.ladderMs ?? SAMPLE_MS, s)).toBe(atMs);
    }
  });
  it('keeps every ceiling small (a ceiling that is a floor in disguise is not a witness)', () => {
    expect(BLOOM_COOLED_CEILING.maxDiffPixels).toBeLessThanOrEqual(50);
    expect(BLOOM_COOLED_CEILING.maxMeanAbsChannelDelta).toBeLessThanOrEqual(0.05);
  });
});

describe('abstaining from a layer is a named, self-cleaning exemption', () => {
  it('lets a voting subject fail and an abstaining one record the same zero', () => {
    expect(readingAccepted(true, false)).toBe(false);
    expect(readingAccepted(false, false)).toBe(true);
  });

  it('FAILS an abstaining subject that clears its floor anyway', () => {
    // The demotion half. Without it an exemption is a permanent hole: the day
    // somebody fixes whatever made the subject a poor witness, nothing would
    // notice and the abstention would outlive its reason by years.
    expect(readingAccepted(false, true)).toBe(false);
    expect(readingAccepted(true, true)).toBe(true);
  });

  it('defaults to voting on every layer', () => {
    expect(subjectVotesOn({}, 'decals')).toBe(true);
    expect(subjectVotesOn({ abstains: ['blast-light'] }, 'decals')).toBe(true);
    expect(subjectVotesOn({ abstains: ['blast-light'] }, 'blast-light')).toBe(false);
  });

  it('makes every abstaining subject say so, with its numbers, on the subject itself', () => {
    // A `why` that did not name the exemption would leave the reason in
    // somebody's memory of a run rather than in the file the next person reads.
    for (const s of BLAST_SUBJECTS) {
      if ((s.abstains ?? []).length === 0) continue;
      expect(s.why, `subject "${s.id}"`).toMatch(/ABSTAINS/);
      for (const layer of s.abstains ?? []) expect(s.why, `subject "${s.id}" / ${layer}`).toContain(layer);
      // ... and a measurement, not an adjective.
      expect(s.why, `subject "${s.id}" names no measured number`).toMatch(/\d/);
    }
  });

  it('abstains from no layer it has no floor for', () => {
    for (const s of BLAST_SUBJECTS) {
      for (const layer of s.abstains ?? []) expect(Object.keys(LAYER_FLOORS)).toContain(layer);
    }
  });

  it('keeps at least one voting witness for every floored layer', () => {
    // The failure this catches is an exemption sweep: abstain everywhere and
    // the layer is floored, reported, and judged by nobody.
    for (const layer of Object.keys(LAYER_FLOORS)) {
      const voters = BLAST_SUBJECTS.filter((s) => subjectVotesOn(s, layer));
      expect(voters.length, `layer "${layer}" has no voting subject`).toBeGreaterThan(0);
    }
  });
});


describe('the smoke-screen layer (GH-705 smoke uplift P1)', () => {
  it('is run and voted on by smoke_eitan alone', () => {
    const runners = BLAST_SUBJECTS.filter((s) => subjectRunsLayer(s, 'smoke-screen')).map((s) => s.id);
    expect(runners).toEqual(['smoke_eitan']);
    expect(subjectVotesOn({ votesOnly: ['smoke-screen'] }, 'smoke-screen')).toBe(true);
    // ... and it is asked about nothing else.
    const eitan = BLAST_SUBJECTS.find((s) => s.id === 'smoke_eitan');
    for (const layer of Object.keys(LAYER_FLOORS)) {
      expect(subjectRunsLayer(eitan ?? {}, layer), layer).toBe(layer === 'smoke-screen');
    }
  });
});

describe('each layer is photographed where it is a witness (fix round 1)', () => {
  // One rung cannot serve both, and that is measured rather than assumed. A
  // blast light lives 500 ms and has to be caught early; a scorch mark is
  // permanent and, for the first second, sits UNDER the fireball and the
  // collapse shroud -- it read 0 px / 0.3423 at 200 ms on `mbt_lavi` against
  // 0.5818 at 2000, and 37-89 px / 0.23 against 7251 px / 1.4411 on
  // `mortar_team`.
  it('catches every light inside its own decay window', () => {
    // `catastrophic_kill.light.decay_ms` is 500 and `shell_impact`'s is 380.
    expect(LAYER_FLOORS['blast-light'].toggleAtMs).toBeGreaterThan(0);
    expect(LAYER_FLOORS['blast-light'].toggleAtMs).toBeLessThan(380);
  });

  it('lets a subject move a layer\'s rung, and uses the layer\'s own otherwise', () => {
    const ladder = [0, 50, 100, 200, 400, 1000, 2000];
    expect(toggleRungFor('blast-light', ladder)).toBe(LAYER_FLOORS['blast-light'].toggleAtMs);
    expect(toggleRungFor('blast-light', ladder, { toggleAtMs: { 'blast-light': 100 } })).toBe(100);
    expect(toggleRungFor('decals', ladder, { toggleAtMs: { 'blast-light': 100 } })).toBe(LAYER_FLOORS.decals.toggleAtMs);
  });

  it('catches a kamikaze detonation\'s light inside missile_impact\'s own decay (GH-85)', () => {
    // `missile_impact.light.decay_ms` is 200: at the layer's own 200 ms rung
    // the light has gone out, and the A/B would read a zero that means nothing.
    const decay = missileImpactJson.light.decay_ms;
    const kamikaze = BLAST_SUBJECTS.filter((s) => s.mode === 'kamikaze');
    expect(kamikaze.length).toBeGreaterThanOrEqual(2);
    for (const s of kamikaze) {
      expect(subjectVotesOn(s, 'blast-light'), `subject "${s.id}"`).toBe(true);
      expect(subjectVotesOn(s, 'decals'), `subject "${s.id}"`).toBe(true);
      const rung = toggleRungFor('blast-light', s.ladderMs ?? SAMPLE_MS, s);
      expect(rung, `subject "${s.id}"`).toBeGreaterThan(0);
      expect(rung, `subject "${s.id}"`).toBeLessThan(decay);
    }
  });

  it('photographs the scorch after the fireball that covers it', () => {
    // EXPLOSION_BURST_DEFAULT_DURATION_MS is 450 and the collapse shroud holds
    // full density to 840 ms.
    expect(LAYER_FLOORS.decals.toggleAtMs).toBeGreaterThan(840);
  });

  it('gives every ladder a rung for every layer', () => {
    // `toggleRungFor` falls back to a ladder's LAST rung, which is a real
    // answer only if the ladder reaches far enough. A ladder that ended before
    // a layer's rung would photograph that layer wherever it happened to stop.
    for (const s of BLAST_SUBJECTS) {
      const ladder = s.ladderMs ?? SAMPLE_MS;
      for (const [layer, f] of Object.entries(LAYER_FLOORS)) {
        if (!subjectVotesOn(s, layer)) continue;
        expect(
          ladder[ladder.length - 1],
          `subject "${s.id}" ladder ends before layer "${layer}"'s ${f.toggleAtMs} ms rung`
        ).toBeGreaterThanOrEqual(f.toggleAtMs);
      }
    }
  });
});

describe('the settle waits for steady frames, not for a duration', () => {
  // The boot shape measured on beit_sahwan_outskirts on both this branch and
  // main (8d525c81): one ~6 s block, a ~170 ms frame, then ~100 ms steadily.
  // A fixed 2500 ms settle froze inside it on both trees.
  const boot = [6075, 167, 100, 92, 100, 109, 100, 100];

  it('ends on the fifth consecutive frame inside the band, not before', () => {
    expect(steadyRunEnd(boot, 5, 150)).toBe(6);
    expect(steadyRunEnd(boot.slice(0, 6), 5, 150)).toBe(-1);
  });

  it('restarts the run on any frame over the band', () => {
    // Fast frames on either side of a boot block must not add up to a run.
    expect(steadyRunEnd([90, 90, 90, 900, 90, 90], 5, 150)).toBe(-1);
    expect(steadyRunEnd([90, 90, 90, 900, 90, 90, 90, 90, 90], 5, 150)).toBe(8);
  });

  it('counts a frame exactly at the band as steady', () => {
    expect(steadyRunEnd([150, 150, 150, 150, 150], 5, 150)).toBe(4);
    expect(steadyRunEnd([150, 150, 150, 150, 150.1], 5, 150)).toBe(-1);
  });

  it('prints every frame it waited over the band, and says when it hit the ceiling', () => {
    const ok = settleLine('g', { steady: true, waitedMs: 4210, frames: boot.slice(0, 7) });
    expect(ok).toContain('reached');
    expect(ok).toContain('#0 6075.0, #1 167.0');
    expect(ok).not.toContain('DISAGREE');
    const ceiling = settleLine('g', { steady: false, waitedMs: 30000, frames: [1600, 1580, 1610] });
    expect(ceiling).toContain('DID NOT reach');
    expect(ceiling).not.toContain('DISAGREE');
  });

  it('flags a page that claims steady on frames the rule rejects', () => {
    expect(settleLine('g', { steady: true, waitedMs: 1, frames: [900, 90] })).toContain('DISAGREE');
  });

  it('ships the in-page rule with the same constants and the ceiling it was given', () => {
    const src = settleScript(12345);
    expect(src).toContain('n = 5, maxMs = 150, timeoutMs = 12345');
    // No helper esbuild could have injected: the string is what the page runs.
    expect(src).not.toContain('__name');
  });

  it('refuses a malformed page result rather than reading it as settled', () => {
    expect(() => parseSettleResult(undefined)).toThrow(/no result/);
    expect(() => parseSettleResult({ steady: true, waitedMs: 1, frames: ['x'] })).toThrow(/malformed/);
    expect(parseSettleResult({ steady: false, waitedMs: 2, frames: [1, 2] })).toEqual({
      steady: false,
      waitedMs: 2,
      frames: [1, 2],
    });
  });
});

// Final review, parked item: a settle that never steadied was only LOGGED.
describe('an unsteady settle refuses every step(1) subject', () => {
  const unsteady = { steady: false, waitedMs: 30000, frames: [210, 190, 233] };
  const steady = { steady: true, waitedMs: 900, frames: [90, 90, 90, 90, 90] };
  it('refuses a group with a step(1) subject when the settle hit its ceiling', () => {
    const r = unsteadySettleRefusal('g', unsteady, [{ id: 'a' }, { id: 'b', handTick: true }]);
    expect(r).toContain('SKIPPED');
    expect(r).toContain('a');
    expect(r).not.toContain('b ');
  });
  it('lets a steady settle through, and an unsteady one through for hand-ticked subjects only', () => {
    expect(unsteadySettleRefusal('g', steady, [{ id: 'a' }])).toBeNull();
    expect(unsteadySettleRefusal('g', unsteady, [{ id: 'b', handTick: true }])).toBeNull();
  });
  it('is applied to every group in main, before anything is triggered', () => {
    const src = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'blast-captures.ts'), 'utf8');
    const at = src.indexOf('unsteadySettleRefusal(key, settle, subjects)');
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(src.indexOf('L.step(1);'));
    // ...and a refusal skips the group into the run's failure list.
    expect(src).toMatch(/if \(refusal !== null\) \{\s*console\.error\(` {2}\$\{refusal\}`\);\s*notes\.push\(refusal\);\s*skipped\.push\(key\);\s*await page\.close\(\);\s*continue;/);
  });
});

// Defilade T4 (GH-705): bloom and the flipbook are blast layers now.
describe('the Defilade T4 layers and subjects', () => {
  it('floors bloom and flipbook beside the light and the mark', () => {
    expect(Object.keys(LAYER_FLOORS)).toEqual(expect.arrayContaining(['decals', 'blast-light', 'bloom', 'flipbook']));
  });

  it('witnesses each new layer with a kill, an impact and a muzzle shot', () => {
    // D6 puts the flipbook on all three events and D2 makes all three bloom,
    // so a layer judged by kills alone could lose the muzzle half silently.
    for (const layer of ['bloom', 'flipbook']) {
      const modes = new Set(BLAST_SUBJECTS.filter((s) => subjectVotesOn(s, layer)).map((s) => s.mode));
      for (const mode of ['kill', 'impact', 'fire']) expect(modes, `${layer} has a voting ${mode}`).toContain(mode);
    }
  });

  it('carries the five mock framings, with the fire mode', () => {
    const ids = BLAST_SUBJECTS.map((s) => s.id);
    for (const id of ['lavi_fire', 'lavi_fire_z1', 'mortar_z1', 'mortar_dusk', 'lavi_dusk']) expect(ids).toContain(id);
    const fire = BLAST_SUBJECTS.filter((s) => s.mode === 'fire');
    expect(fire.length).toBeGreaterThanOrEqual(1);
    for (const s of fire) expect(s.shooterId, `subject "${s.id}"`).toBeDefined();
  });

  it('refuses lavi_fire when its round kills the target (the shot alone, Task 7 fix 1)', () => {
    const lavi = BLAST_SUBJECTS.find((s) => s.id === 'lavi_fire');
    expect(lavi?.targetSurvives).toBe(true);
    const sub = lavi ?? {};
    expect(killedTargetMustSurvive(sub, 'fire gun_120 on tick 41, target KILLED')).toBe(true);
    expect(killedTargetMustSurvive(sub, 'fire gun_120 on tick 41, target survived')).toBe(false);
    // A subject that does not ask for a survivor is never refused.
    expect(killedTargetMustSurvive({}, 'fire gun_120 on tick 41, target KILLED')).toBe(false);
  });

  it('lets mbt_lavi_z1 vote on decals now the vehicle-kill shroud is gone (D5)', () => {
    const z1 = BLAST_SUBJECTS.find((s) => s.id === 'mbt_lavi_z1');
    expect(z1).toBeDefined();
    expect(subjectVotesOn(z1 ?? { toggles: false }, 'decals')).toBe(true);
  });

  it('photographs the bloom while the flash is still over the threshold', () => {
    // The muzzle core lives ~90 ms and a kill's fireball core under 450 ms;
    // a rung past both would read the bloom of smoke, which is below 1.0.
    expect(LAYER_FLOORS.bloom.toggleAtMs).toBeLessThanOrEqual(LAYER_FLOORS['blast-light'].toggleAtMs);
  });
});

describe('the muzzle witness (fix round 1)', () => {
  it('frames the muzzle, not the target, on every fire subject that votes', () => {
    // A crop centred on the target put the shooter half out of frame.
    for (const s of BLAST_SUBJECTS.filter((x) => x.mode === 'fire' && x.toggles !== false)) {
      const [cx] = cameraTileOf(s);
      expect(cx, `subject "${s.id}"`).toBeLessThan(s.x);
      expect(cx, `subject "${s.id}"`).toBeGreaterThanOrEqual(s.x - (s.standoffTiles ?? 0));
    }
  });
  it('centres on the blast tile when no camera tile is given', () => {
    expect(cameraTileOf({ x: 6, y: 3 })).toEqual([6, 3]);
    expect(cameraTileOf({ x: 6, y: 3, cameraAt: [4, 3] })).toEqual([4, 3]);
  });
});

// GH-1785: the mbt_lavi bloom reading is bimodal on Metal (1223 px against 46386 px, floor 1770). The cause is not named yet; these are the
// pure parts of the instrumentation that lets ONE Mac run name it. Every reading records the rung it was taken at, the FX age and hit-stop it
// really carried, and the step jump; `--edge-scan=<ms>` (toggles-only) also reads each layer one step either side of its rung. The neighbours
// are INFORMATION, never a verdict: a scan reading must not be able to fail a run, or the instrument would grow a new way to be red.
describe('the edge scan (GH-1785)', () => {
  it('reads a layer at its rung and one step either side, only where the loop can still reach', () => {
    expect(edgeScanAges(200, 32, 93)).toEqual([168, 200, 232]);
    // The step jump already put the clock at 180, so 168 is behind it and is dropped; the rung itself is always kept.
    expect(edgeScanAges(200, 32, 180)).toEqual([200, 232]);
    expect(edgeScanAges(200, 32, 250)).toEqual([200]);
    // A step of 0 is the scan off: the rung alone.
    expect(edgeScanAges(200, 0, 93)).toEqual([200]);
  });

  it('merges every layer\'s ages into one ascending schedule, marking which reading is the real rung', () => {
    const sched = edgeScanSchedule(new Map([['bloom', 200], ['blast-light', 100], ['decals', 200]]), 32, 50);
    expect(sched.map((e) => e.ms)).toEqual([68, 100, 132, 168, 200, 232]);
    const at200 = sched.find((e) => e.ms === 200);
    expect(at200?.layers.map((l) => [l.layer, l.primary]).sort()).toEqual([['bloom', true], ['decals', true]]);
    // 132 is blast-light's +32 and 168 is bloom's and decals' -32: scan entries, not primary.
    expect(sched.find((e) => e.ms === 132)?.layers).toEqual([{ layer: 'blast-light', primary: false }]);
    expect(sched.find((e) => e.ms === 168)?.layers.every((l) => !l.primary)).toBe(true);
  });

  it('annotates the readings a rung produced with where and when they were taken, and never lets a neighbour fail the run', () => {
    const mk = (ok: boolean): LayerReading => ({ subject: 'mbt_lavi', layer: 'bloom', available: true, diffPixels: 1223, meanAbsChannelDelta: 0.4, over: false, voted: true, ok, note: 'BELOW FLOOR' });
    const readings = [mk(true), mk(false), mk(false)];
    // Only the readings pushed AFTER index 1 belong to this rung; the first is an earlier rung's and is left exactly as it was.
    annotateReadings(readings, 1, { rungMs: 232, primaryRungMs: 200, fxAgeMs: 228.5, hitStopMs: 0, stepJumpMs: 93.2 });
    expect(readings[0]).toEqual(mk(true));
    expect(readings[1]).toMatchObject({ rungMs: 232, fxAgeMs: 228.5, hitStopMs: 0, stepJumpMs: 93.2, scan: true, ok: true });
    expect(readings[1].note).toMatch(/^edge scan \+32 ms, not judged: BELOW FLOOR/);
    expect(readings[2]).toMatchObject({ scan: true, ok: true });
    // The primary rung keeps its verdict: a real FAIL stays a FAIL.
    const primary = [mk(false)];
    annotateReadings(primary, 0, { rungMs: 200, primaryRungMs: 200, fxAgeMs: 200, hitStopMs: 0, stepJumpMs: 93.2 });
    expect(primary[0]).toMatchObject({ rungMs: 200, ok: false });
    expect(primary[0].scan).toBeUndefined();
    expect(primary[0].note).toBe('BELOW FLOOR');
  });

  it('prints the scan as one line a layer with the spread, so a reading that is a cliff edge is visible in one run', () => {
    const r = (rungMs: number, diffPixels: number, fxAgeMs: number): LayerReading => ({ subject: 'mbt_lavi', layer: 'bloom', available: true, diffPixels, meanAbsChannelDelta: 1, over: true, voted: true, ok: true, note: '', rungMs, fxAgeMs, hitStopMs: 0, stepJumpMs: 93.2, scan: rungMs !== 200 ? (true as const) : undefined });
    const lines = edgeSpreadLines([r(168, 46000, 164.2), r(200, 46386, 196.1), r(232, 1223, 228.0)]);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('mbt_lavi / bloom');
    expect(lines[0]).toContain('168 ms (FX 164.2): 46000 px');
    expect(lines[0]).toContain('232 ms (FX 228.0): 1223 px');
    expect(lines[0]).toContain('spread 37.9x');
    // A layer with one reading (no scan) prints nothing; a zero in the set is a spread with no finite ratio, said plainly.
    expect(edgeSpreadLines([r(200, 5, 200)])).toEqual([]);
    expect(edgeSpreadLines([r(168, 0, 164), r(200, 900, 196)])[0]).toContain('spread inf');
  });

  // The loop that drives the scan is page code and runs only on a machine with a browser, so it is pinned as source, the way the repo pins other
  // wiring it cannot execute in a unit test: a scan that is not stamped, or that may be asked for outside toggles-only, would report nothing true.
  describe('the wiring in the capture loop', () => {
    const src = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'blast-captures.ts'), 'utf8');
    it('stamps every toggle reading with the renderer\'s own FX age and hit-stop (read, not recomputed)', () => {
      expect(src).toContain('const fx = await readFxState(page, trigger.fxBaseMs);');
      expect(src).toContain('annotateReadings(layerReadings, from, { rungMs: ms, primaryRungMs, fxAgeMs: fx.fxAgeMs, hitStopMs: fx.hitStopMs, stepJumpMs });');
    });
    it('refuses `--edge-scan` without `--toggles-only`, and is off unless asked for', () => {
      expect(src).toContain('if (edgeScanMs > 0 && !togglesOnly) throw new Error');
      expect(src).toContain("const edgeScanMs = has('edge-scan') ? 32 : Number(arg('edge-scan', '0'));");
    });
    it('ends the toggles-only loop on the last LADDER rung only when no scan is running (a scan reads past it)', () => {
      expect(src).toContain('if (scanSchedule === null && ms >= lastRung) break;');
    });
  });
});
