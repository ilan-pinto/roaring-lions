/**
 * GH-2329: the GLB source census, fed literal path lists. Nothing here runs git or reads the tree.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { census, EXEMPT_CIVILIANS, formatCensus, RULES } from './glb_source_census';

const verdictOf = (c: ReturnType<typeof census>, glb: string) => c.entries.find((e) => e.glb === glb);

describe('glb source census: literal fixtures', () => {
  it('a GLB with a same-stem tracked .blend under art/src is clean', () => {
    const c = census(['art/meshes/vehicles/fixture_tank.glb'], ['art/src/vehicles/fixture_tank.blend']);
    expect(verdictOf(c, 'art/meshes/vehicles/fixture_tank.glb')).toMatchObject({ verdict: 'blend', rule: 'stem-blend', sources: ['art/src/vehicles/fixture_tank.blend'] });
    expect(c.orphans).toEqual([]);
  });

  it('a same-stem .blend in the corresponding art/parts folder counts too', () => {
    const c = census(['art/meshes/decor/fixture_rock.glb'], ['art/parts/decor/fixture_rock.blend']);
    expect(verdictOf(c, 'art/meshes/decor/fixture_rock.glb')?.verdict).toBe('blend');
  });

  it('a same-stem .blend in a folder that does not correspond is NOT a source', () => {
    const c = census(
      ['art/meshes/vehicles/sub/fixture_tank.glb', 'art/meshes/props/fixture_tank.glb', 'art/meshes/vehicles/fixture_jeep.glb', 'art/meshes/decor/fixture_rock.glb'],
      ['art/src/vehicles/fixture_tank.blend', 'art/src/vehicles/old/fixture_jeep.blend', 'art/parts/rocks/fixture_rock.blend'],
    );
    expect(c.orphans.map((o) => o.glb)).toEqual([
      'art/meshes/decor/fixture_rock.glb',
      'art/meshes/props/fixture_tank.glb',
      'art/meshes/vehicles/fixture_jeep.glb',
      'art/meshes/vehicles/sub/fixture_tank.glb',
    ]);
  });

  it('the literal folder map: a root team takes art/src/units, never the art/parts/inf_kit part library', () => {
    const team = 'art/meshes/fixture_team.glb';
    expect(verdictOf(census([team], ['art/src/units/fixture_team.blend']), team)).toMatchObject({ verdict: 'blend', sources: ['art/src/units/fixture_team.blend'] });
    expect(verdictOf(census([team], ['art/parts/inf_kit/fixture_team.blend']), team)?.verdict).toBe('orphan');
    const heli = 'art/meshes/vehicles/fixture_heli.glb';
    expect(verdictOf(census([heli], ['art/src/aircraft/fixture_heli.blend']), heli)?.verdict).toBe('blend');
  });

  it('a .GLB in any case other than .glb is listed as an orphan, not dropped, even beside a matching .blend', () => {
    const c = census(['art/meshes/props/Fixture.GLB', 'art/meshes/props/fixture_b.Glb'], ['art/src/props/Fixture.blend', 'art/src/props/fixture_b.blend']);
    expect(c.orphans.map((o) => [o.glb, o.rule])).toEqual([
      ['art/meshes/props/Fixture.GLB', 'extension'],
      ['art/meshes/props/fixture_b.Glb', 'extension'],
    ]);
    expect(formatCensus(c)).toContain('art/meshes/props/Fixture.GLB');
  });

  it('a GLB with no source is listed as an orphan, by path, in the printed report', () => {
    const c = census(
      ['art/meshes/props/fixture_crate.glb', 'art/meshes/vehicles/fixture_tank.glb'],
      ['art/src/vehicles/fixture_tank.blend', 'art/src/props/fixture_crate_v2.blend'],
    );
    expect(c.orphans.map((o) => o.glb)).toEqual(['art/meshes/props/fixture_crate.glb']);
    expect(c.total).toEqual({ blend: 1, generator: 0, exempt: 0, orphan: 1, total: 2 });
    expect(c.folders.get('art/meshes/props')).toEqual({ blend: 0, generator: 0, exempt: 0, orphan: 1, total: 1 });
    expect(formatCensus(c)).toContain('art/meshes/props/fixture_crate.glb');
  });

  it('a .blend outside art/src and art/parts is not a source (the git-ignored art/blend, a scratch dir)', () => {
    const c = census(['art/meshes/props/fixture_crate.glb'], ['art/blend/fixture_crate.blend', 'scratch/fixture_crate.blend']);
    expect(c.orphans.map((o) => o.glb)).toEqual(['art/meshes/props/fixture_crate.glb']);
  });

  it('only art/meshes/**.glb paths are censused', () => {
    const c = census(['tools/src/fixtures/x.glb', 'art/meshes/README.md', 'art/meshy/t/model.glb'], []);
    expect(c.entries).toEqual([]);
  });

  it('a named civilian is exempt with no source at all', () => {
    const c = census(['art/meshes/civilians/civilian_child.glb'], []);
    expect(verdictOf(c, 'art/meshes/civilians/civilian_child.glb')).toMatchObject({ verdict: 'exempt', rule: 'exempt-meshy-civilians' });
    expect(c.orphans).toEqual([]);
  });

  it('all seven named civilians are exempt, and only they', () => {
    const glbs = EXEMPT_CIVILIANS.map((n) => `art/meshes/civilians/${n}.glb`);
    expect(census(glbs, []).total.exempt).toBe(7);
  });

  it('a civilians/ GLB that is not one of the seven is NOT exempt', () => {
    const c = census(
      ['art/meshes/civilians/civilian_child_2.glb', 'art/meshes/civilians/shepherd.glb', 'art/meshes/civilian_child.glb'],
      [],
    );
    expect(c.total.exempt).toBe(0);
    expect(c.orphans.map((o) => o.glb)).toEqual([
      'art/meshes/civilian_child.glb',
      'art/meshes/civilians/civilian_child_2.glb',
      'art/meshes/civilians/shepherd.glb',
    ]);
  });

  it('a generator rule counts only when its script is a tracked file', () => {
    const glb = 'art/meshes/moto_rpg.glb';
    const withScript = census([glb], ['tools/units/import_meshy_moto_rpg.py']);
    expect(verdictOf(withScript, glb)).toMatchObject({ verdict: 'generator', rule: 'meshy-moto-rpg', sources: ['tools/units/import_meshy_moto_rpg.py'] });
    const without = census([glb], ['tools/units/import_meshy_moto_rpg.py.bak', 'tools/units/other.py']);
    expect(verdictOf(without, glb)).toMatchObject({ verdict: 'orphan', rule: 'meshy-moto-rpg' });
    expect(without.orphans.map((o) => o.glb)).toEqual([glb]);
  });

  it('a matching rule decides: a missing generator does not fall back to a stale same-stem kit .blend', () => {
    const glb = 'art/meshes/buildings/house.glb';
    const c = census([glb], ['art/src/buildings/house.blend']);
    expect(verdictOf(c, glb)).toMatchObject({ verdict: 'orphan', rule: 'meshy-house' });
  });

  it('a blend rule substitutes its capture and needs that exact file', () => {
    const glb = 'art/meshes/vehicles/apc_kipod.glb';
    const host = census([glb], ['art/src/vehicles/apc_kipod.blend', 'art/src/vehicles/apc_kipod_host.blend']);
    expect(verdictOf(host, glb)).toMatchObject({ verdict: 'blend', rule: 'carrier-host-blend', sources: ['art/src/vehicles/apc_kipod_host.blend'] });
    const kitOnly = census([glb], ['art/src/vehicles/apc_kipod.blend']);
    expect(verdictOf(kitOnly, glb)?.verdict).toBe('orphan');
  });

  it('reports a rule that matched no GLB', () => {
    const c = census(['art/meshes/vehicles/fixture_tank.glb'], ['art/src/vehicles/fixture_tank.blend']);
    expect(c.unusedRules).toContain('meshy-house');
  });
});

describe('glb source census: the rule table itself', () => {
  it('ids are unique', () => {
    const ids = RULES.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('every rule is anchored to a whole art/meshes GLB path', () => {
    for (const r of RULES) {
      expect(r.match.source.startsWith('^art\\/meshes\\/'), r.id).toBe(true);
      expect(r.match.source.endsWith('\\.glb$'), r.id).toBe(true);
    }
  });

  it('a blend rule names a .blend under art/src or art/parts; a generator rule names a script under tools/; exempt names nothing', () => {
    for (const r of RULES) {
      if (r.kind === 'blend') expect(/^art\/(src|parts)\/.+\.blend$/.test(r.source ?? ''), r.id).toBe(true);
      if (r.kind === 'generator') expect(/^tools\/.+\.(py|ts|mjs)$/.test(r.source ?? ''), r.id).toBe(true);
      if (r.kind === 'exempt') expect(r.source, r.id).toBeUndefined();
      expect(r.evidence.length, r.id).toBeGreaterThan(0);
    }
  });

  it('the only exemption is the seven civilians, spelled as literals', () => {
    const exempt = RULES.filter((r) => r.kind === 'exempt');
    expect(exempt.map((r) => r.id)).toEqual(['exempt-meshy-civilians']);
    expect([...EXEMPT_CIVILIANS].sort()).toEqual(
      ['civilian_child', 'civilian_elder', 'civilian_labourer', 'civilian_mother', 'civilian_woman', 'farm_worker', 'office_worker'],
    );
  });
});

describe('glb source census: each generator rule against its own script (reads the tracked tree)', () => {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const glbs = execFileSync('git', ['ls-files', '-z', '--', 'art/meshes'], { cwd: root, encoding: 'utf8' })
    .split('\0').filter((p) => p.endsWith('.glb'));
  const escape = (t: string): string => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  it('every tracked GLB a generator rule matches has its stem, as a whole word, in that script', () => {
    const misses: string[] = [];
    let checked = 0;
    for (const glb of glbs) {
      const rule = RULES.find((r) => r.match.test(glb));
      if (rule?.kind !== 'generator' || rule.source === undefined) continue;
      const text = readFileSync(resolve(root, rule.source), 'utf8');
      const stem = glb.slice(glb.lastIndexOf('/') + 1, -'.glb'.length);
      const token = rule.scriptBuildsSuffix ? stem.replace(rule.scriptBuildsSuffix, '') : stem;
      if (!new RegExp(`(?<![A-Za-z0-9_])${escape(token)}(?![A-Za-z0-9_])`).test(text)) misses.push(`${glb}: ${rule.id} (${rule.source}) has no "${token}"`);
      checked++;
    }
    expect(misses).toEqual([]);
    expect(checked).toBeGreaterThan(0);
  });
});
