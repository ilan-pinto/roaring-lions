/**
 * GH-2960: every infantry team's ragdolls come to rest LYING ON the ground: none is lost under it or off its edge, none hovers, none
 * ends upright, and no rifle is buried. Full squads, and squads down to their last man (the way most squads die). On the shipped GLBs and the real Rapier, at the default push and at the strongest one `munitions.json` ships.
 *
 *   RAGDOLL_SETTLE=<file> pnpm exec vitest run packages/render/src/three/physics/ragdoll-settle.test.ts
 *
 * writes the whole table (48 deaths a team, not 8). The bounds are backstops over the worst read in it (22 Dec 2026), not targets.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { parseGlbHeadless } from '../units/headless-gltf';
import { buildMeshUnitTemplate } from '../units/mesh-unit';
import { loadRapier, type Rapier } from './rapier';
import { settle, type Death, type SettledFigure } from './ragdoll-settle-lib';

const MESHES = fileURLToPath(new URL('../../../../../art/meshes/', import.meta.url));
const OUT = process.env.RAGDOLL_SETTLE;

/** Every rig of living men, and the clips a man of it can die standing in (a Sniper Team lies down in all but `move`). */
const TEAMS: readonly (readonly [string, readonly ('idle' | 'move')[]])[] = [
  ...['at_nlos_team', 'at_team', 'atgm_cell', 'breach_team', 'charge_squad', 'demo_squad', 'digger_crew', 'inf_grenadier', 'inf_medic_squad',
    'inf_squad', 'manpad_team', 'militia_cell', 'mortar_crew', 'mortar_team', 'officer_engineer', 'officer_fires', 'officer_infantry',
    'recoilless_team', 'recon_zikit', 'rpg_team', 'sarim_rifles', 'yahalom_squad'].map((t) => [t, ['idle', 'move']] as const),
  ['sniper_team', ['move']],
];

/** Millimetres under the ground, and degrees. Worst read over 48 deaths a team: body -340, weapon -284, trunk 54. */
const BODY_FLOOR_MM = -450;
const WEAPON_FLOOR_MM = -550;
/** A man whose trunk stands more than this off the ground is sitting up. Worst read, the Charge Squad, 6 men of 44 with GH-3169's hips (its worst 79
 *  degrees), and over 864 of its deaths 31, 34 before them; every team together 7 of 998 at the 0.5 m/s push (GH-3153). */
const SITTING_DEG = 45;
const SITTING_OF_A_TEAM = 1 / 7;
const SITTING_OF_ALL = 0.02;
/** And bolt upright, hardly anyone: 2 men of 998, both the Charge Squad's. */
const UPRIGHT_DEG = 75;
const UPRIGHT_OF_ALL = 1 / 300;
/** A lying man's highest point: one lower than this is under the ground (a prone man is 300 to 400 mm high). */
const TOP_FLOOR_MM = 200;
/** The lowest point of a man at rest is on the ground, not above it; and he is still on the patch (18 m each way). */
const HOVER_MM = 30;
const SLIDE_M = 17;
/**
 * A weapon at rest lies by the man, not in the air over him. Its highest point, a team: the median man's, and the worst man's.
 * Read over 96 to 288 deaths a team: the worst median 326 (the Sniper Team's long rifle), the worst man 745. While the rifle rode
 * the trunk the Rifle Squad's median was 738 and its worst 1310: a rifle standing on end.
 */
const WEAPON_TOP_MEDIAN_MM = 450;
/**
 * The Sniper Team's two weapons lie in two bands, near 100 and near 470, and its median falls anywhere between them: 420 over 480
 * weapons since GH-3132, 314 before it, with the quartiles (100, 463; 94, 476) and the highest (845; 841) as they were. Its bound
 * stands over the upper band.
 */
const SNIPER_TOP_MEDIAN_MM = 500;
const WEAPON_TOP_MM = 850;
/**
 * The teams whose weapon is no bone of its own but part of a forearm's mesh: it stays in the hand, wherever the arm ends up
 * (medians 525 and 384 over 192 men, the Engineer's in two bands). Named, and held to their own reading: when one lies down, its line
 * below fails and its name comes out. The Recoilless Team's did with GH-3169: its gunner's legs no longer prop him over his tube (384, now 372 at the upper quartile). Two officer teams came out with GH-3150: it was the locked arm that held the weapon up
 * (medians 617 and 659, now 209 and 252).
 */
const WEAPON_ON_FOREARM = new Set(['officer_engineer']);

interface PushJson {
  readonly horizontal_m_s: number;
  readonly up_m_s: number;
}
// Read as a file: `render` does not depend on `@lions/data`.
const munitions = JSON.parse(readFileSync(new URL('../../../../../data/vfx/munitions.json', import.meta.url), 'utf8')) as {
  classes: Record<string, { ragdoll_push?: PushJson }>;
};
const PUSHES = Object.values(munitions.classes).flatMap((c) => (c.ragdoll_push ? [c.ragdoll_push] : []));
const STRONGEST = PUSHES.reduce((a, b) => (b.horizontal_m_s > a.horizontal_m_s ? b : a));
const pushOf = (p: PushJson): Death['push'] => ({ horizontalMS: p.horizontal_m_s, upMS: p.up_m_s });

function deaths(clips: readonly ('idle' | 'move')[], low: readonly ('kneel' | 'pinned')[]): Death[] {
  const pushes = OUT ? [undefined, { horizontalMS: 3.5, upMS: 1.8 }, pushOf(STRONGEST)] : [undefined, pushOf(STRONGEST)];
  const bearings = OUT ? [0, 1, 2, 3] : [0, 2];
  const out: Death[] = [];
  for (const clip of clips) for (const id of OUT ? [7, 14] : [7]) for (const b of bearings) for (const push of pushes) {
    out.push({ entityId: id + b, clip, bearing: 0.7 + (b * Math.PI) / 2, push });
    out.push({ entityId: id + b, clip, bearing: 0.7 + (b * Math.PI) / 2, push, left: 1 });
  }
  // GH-3153: and walking, at the Rifle Squad's 2.7 m/s, with one bullet from each side.
  for (const b of [0, 1, 2, 3]) out.push({ entityId: 7 + b, clip: 'move', bearing: (b * Math.PI) / 2 - 0.7, walkMS: 2.7 });
  // GH-3132: and from the knee or the huddle he was killed in. One bullet from each side.
  for (const clip of low) for (const b of [0, 2]) out.push({ entityId: 7 + b, clip, bearing: 0.7 + (b * Math.PI) / 2 });
  return out;
}

const rows: string[] = [];
const at = (xs: number[], p: number): string => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))].toFixed(0);
function row(team: string, men: SettledFigure[]): string {
  const depth = (k: 'bodyMm' | 'wornMm' | 'weaponMm' | 'aerialMm'): string => {
    const xs = men.map((m) => m[k]).filter((v): v is number => v !== null);
    return xs.length ? `${at(xs, 0.5)} / ${at(xs, 0)}` : '-';
  };
  const trunk = men.map((m) => m.trunkDeg);
  const top = men.map((m) => m.topMm);
  const gun = men.map((m) => m.weaponTopMm).filter((v): v is number => v !== null);
  const gunTop = gun.length ? `${at(gun, 0.5)} / ${at(gun, 1)}` : '-';
  return `| ${team} | ${men.length} | ${at(trunk, 0.5)} / ${at(trunk, 1)} | ${at(top, 0)} / ${at(top, 0.5)} / ${at(top, 1)} | ${depth('bodyMm')} | ${depth('wornMm')} | ${depth('weaponMm')} | ${gunTop} | ${depth('aerialMm')} | ${Math.max(...men.map((m) => m.slidM)).toFixed(1)} |`;
}

let R: Rapier;
beforeAll(async () => {
  R = await loadRapier();
}, 60_000);

describe('a settled ragdoll lies on the ground (GH-2960)', () => {
  const seen = { men: 0, sitting: 0, upright: 0 };
  it.each(TEAMS)('%s', async (team, clips) => {
    const bytes = readFileSync(`${MESHES}${team}.glb`);
    const template = buildMeshUnitTemplate(await parseGlbHeadless(bytes), 'kdf', team);
    const raw = (await parseGlbHeadless(bytes)).scene;
    const men: SettledFigure[] = [];
    const low = clips.length === 1 ? [] : (['kneel', 'pinned'] as const).filter((c) => template.clips.has(c));
    for (const d of deaths(clips, low)) {
      const { figures } = settle(R, template, team, raw, d);
      expect(figures.length, `${team}: a death with no figure`).toBeGreaterThan(0);
      if (d.left !== undefined && template.figureClips) expect(figures.length, `${team}: men drawn, of a squad down to one`).toBe(d.left);
      men.push(...figures);
    }
    rows.push(row(team, men));
    for (const m of men) {
      expect(m.bodyMm, `${m.name}: body under the ground, mm`).toBeGreaterThan(BODY_FLOOR_MM);
      expect(Math.min(m.bodyMm, m.wornMm ?? Infinity, m.weaponMm ?? Infinity), `${m.name}: his lowest point, mm`).toBeLessThan(HOVER_MM);
      expect(m.slidM, `${m.name}: slid, m`).toBeLessThan(SLIDE_M);
      expect(m.topMm, `${m.name}: his highest point, mm`).toBeGreaterThan(TOP_FLOOR_MM);
      if (m.weaponMm !== null) expect(m.weaponMm, `${m.name}: weapon under the ground, mm`).toBeGreaterThan(WEAPON_FLOOR_MM);
    }
    const sitting = men.filter((m) => Math.abs(m.trunkDeg) > SITTING_DEG).length;
    expect(sitting / men.length, `${team}: ${sitting} of ${men.length} men sitting up`).toBeLessThanOrEqual(SITTING_OF_A_TEAM);
    seen.men += men.length;
    seen.sitting += sitting;
    seen.upright += men.filter((m) => Math.abs(m.trunkDeg) > UPRIGHT_DEG).length;
    const tops = men.flatMap((m) => (m.weaponTopMm === null ? [] : [m.weaponTopMm])).sort((a, b) => a - b);
    if (tops.length > 0) {
      const median = tops[Math.floor(tops.length / 2)];
      if (WEAPON_ON_FOREARM.has(team)) {
        // By its upper quartile: these weapons lie either low or high, and the median of so few men falls on either side.
        expect(tops[Math.floor(tops.length * 0.75)], `${team}: named as carrying its weapon on a forearm, and its weapon lies down`).toBeGreaterThan(WEAPON_TOP_MEDIAN_MM);
      } else {
        expect(median, `${team}: the median weapon's highest point, mm`).toBeLessThan(team === 'sniper_team' ? SNIPER_TOP_MEDIAN_MM : WEAPON_TOP_MEDIAN_MM);
        expect(tops[tops.length - 1], `${team}: the highest weapon, mm`).toBeLessThan(WEAPON_TOP_MM);
      }
    }
  }, 120_000);

  it('and of all of them, no more than one man in fifty is sitting up', () => {
    expect(seen.men).toBeGreaterThan(900);
    expect(seen.sitting / seen.men, `${seen.sitting} of ${seen.men}`).toBeLessThan(SITTING_OF_ALL);
    expect(seen.upright / seen.men, `${seen.upright} of ${seen.men} bolt upright`).toBeLessThan(UPRIGHT_OF_ALL);
  });

  it.runIf(OUT !== undefined)('writes the table when asked', () => {
    const head = '| team | men | trunk deg median / max | top mm least / median / max | body mm median / worst | worn | weapon | weapon top mm median / max | aerial | farthest slide m |\n|---|---|---|---|---|---|---|---|---|---|';
    writeFileSync(OUT!, `${head}\n${rows.join('\n')}\n`);
  });
});
