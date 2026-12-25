/**
 * GH-2955 (24 Dec 2026, the manager's condition): the `launcher` role is the Anti-Tank Team's alone.
 * GH-3124 (25 Dec 2026, the manager's change to it): three teams may carry it, each named below with its reason, and any
 * other team is red.
 *
 * The role was added for one fault: the Spike's painted launch tube, as part of `weapon`, was shaded as gunmetal and took
 * the renderer's sun glint along its whole length. Adding a role to the closed set is a tree-wide act, so this walks
 * EVERY infantry GLB in `art/meshes/` and holds each file's set of roles to a literal: only the teams of `LAUNCHER_TEAMS`
 * carry a `launcher` node, and no other file's roles moved when it arrived.
 */
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { infantryTeams, readRoleMeshes } from './mesh_figures';

const MESHES = fileURLToPath(new URL('../../art/meshes/', import.meta.url));

/** The teams allowed a `launcher` node, each with why its tube is one. A team is added here by the manager's word, with its reason. */
const LAUNCHER_TEAMS: Readonly<Record<string, string>> = {
  at_team: 'GH-2955: the Spike\'s painted launch tube and its tripod, which took the gunmetal sun glint along their whole length',
  atgm_cell: 'GH-3124: the ATGM Cell\'s launch tube, painted and no gun; it has no other weapon mesh',
  manpad_team: 'GH-3124: the MANPAD Team\'s launch tube, painted and no gun; its metal parts keep the `metal` role',
};

/** Every infantry team's set of roles, by the set (literals, read 24 Dec 2026 on the shipped bytes; the two GH-3124 rows on 25 Dec). */
const ROLE_SETS: Readonly<Record<string, readonly string[]>> = {
  'boot charge face keffiyeh uniform': ['charge_squad'],
  'boot charge face metal uniform weapon': ['officer_engineer'],
  'boot charge face uniform weapon webbing': ['demo_squad', 'yahalom_squad'],
  'boot face keffiyeh metal skin_shadow uniform weapon webbing wood': ['inf_medic_squad'],
  'boot face keffiyeh launcher metal uniform': ['manpad_team'],
  'boot face keffiyeh launcher uniform': ['atgm_cell'],
  'boot face keffiyeh metal uniform wood': ['digger_crew'],
  'boot face keffiyeh uniform weapon webbing': ['militia_cell', 'sarim_rifles'],
  'boot face keffiyeh uniform weapon': ['mortar_crew', 'recoilless_team', 'rpg_team'],
  'boot face launcher uniform weapon': ['at_team'],
  'boot face metal uniform weapon': ['at_nlos_team', 'breach_team', 'officer_fires', 'officer_infantry', 'recon_zikit', 'sniper_team'],
  'boot face uniform weapon': ['inf_grenadier', 'inf_squad', 'mortar_team'],
};

function roleSets(dir: string): Record<string, string[]> {
  const by: Record<string, string[]> = {};
  for (const [team, glb] of infantryTeams(dir, (d) => readdirSync(d))) {
    const k = [...new Set(readRoleMeshes(glb).map((m) => m.role))].sort().join(' ');
    (by[k] ??= []).push(team);
  }
  for (const v of Object.values(by)) v.sort();
  return by;
}

const launcherTeams = (sets: Record<string, readonly string[]>): string[] =>
  Object.entries(sets).filter(([k]) => k.split(' ').includes('launcher')).flatMap(([, v]) => v).sort();

/** A copy of `dir`'s `file` whose `from` node (and mesh) is named `to`: another team's weapon tagged as a launcher. */
function retagged(dir: string, file: string, from: string, to: string): string {
  const out = mkdtempSync(path.join(tmpdir(), 'launcher-role-'));
  for (const n of readdirSync(dir)) if (n.endsWith('.glb') && n !== file) copyFileSync(`${dir}${n}`, path.join(out, n));
  const raw = readFileSync(`${dir}${file}`);
  const jsonLen = raw.readUInt32LE(12);
  const json = JSON.parse(raw.subarray(20, 20 + jsonLen).toString('utf8')) as { nodes: { name?: string; mesh?: number; extras?: { rl_role?: string } }[]; meshes: { name?: string; extras?: { rl_role?: string } }[] };
  let n = 0;
  for (const node of json.nodes) {
    if (node.mesh === undefined || (node.extras?.rl_role ?? node.name) !== from) continue;
    node.name = to;
    if (node.extras?.rl_role) node.extras.rl_role = to;
    const mesh = json.meshes[node.mesh];
    mesh.name = to;
    if (mesh.extras?.rl_role) mesh.extras.rl_role = to;
    n++;
  }
  if (n !== 1) throw new Error(`${file}: ${n} nodes of role ${from}`);
  let text = Buffer.from(JSON.stringify(json), 'utf8');
  if (text.length % 4) text = Buffer.concat([text, Buffer.alloc(4 - (text.length % 4), 0x20)]);
  const rest = raw.subarray(20 + jsonLen);
  const head = Buffer.alloc(20);
  raw.copy(head, 0, 0, 12);
  head.writeUInt32LE(20 + text.length + rest.length, 8);
  head.writeUInt32LE(text.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  writeFileSync(path.join(out, file), Buffer.concat([head, text, rest]));
  return `${out}${path.sep}`;
}

describe('the launcher role is three named teams\' alone (GH-2955, GH-3124)', { timeout: 120_000 }, () => {
  const read = roleSets(MESHES);

  it('only at_team, atgm_cell and manpad_team carry a launcher node, and each has its reason', () => {
    expect(launcherTeams(read)).toEqual(['at_team', 'atgm_cell', 'manpad_team']);
    expect(Object.keys(LAUNCHER_TEAMS).sort()).toEqual(['at_team', 'atgm_cell', 'manpad_team']);
    for (const [team, why] of Object.entries(LAUNCHER_TEAMS)) expect(why, team).toMatch(/^GH-\d+: .{20,}/);
  });

  it('every infantry file\'s set of roles is the one it had: no other file moved', () => {
    expect(read).toEqual(ROLE_SETS);
    expect(Object.values(read).flat().length).toBe(23);
  });

  it('the walk can fail: the Rifle Squad\'s weapon tagged as a launcher is named, and its set is no longer the pinned one', () => {
    const sets = roleSets(retagged(MESHES, 'inf_squad.glb', 'weapon', 'launcher'));
    expect(launcherTeams(sets)).toEqual(['at_team', 'atgm_cell', 'inf_squad', 'manpad_team']);
    expect(launcherTeams(sets).filter((t) => !Object.hasOwn(LAUNCHER_TEAMS, t)), 'the team with no reason').toEqual(['inf_squad']);
    expect(sets).not.toEqual(ROLE_SETS);
  });
});
