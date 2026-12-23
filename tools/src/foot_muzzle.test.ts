/**
 * GH-3083: the rifle-tip table the renderer keeps (`foot-muzzle.ts`) is what the shipped GLBs say.
 *
 * Re-measured from `art/meshes/<id>.glb` (`perf/foot-muzzle-measure.ts`, which shares no code with the renderer's table) and compared
 * with the table to 2 mm. Moving the art without moving the table moves where a squad's shots start, silently; this makes it red.
 * The table's keys are the figure prefixes, the measurement's are `<prefix>_weapon`.
 */
import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FOOT_MUZZLE_AXES, FOOT_MUZZLE_TIPS } from '../../packages/render/src/three/units/foot-muzzle';
import { measureWeaponTips } from './perf/foot-muzzle-measure';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

describe('the foot-muzzle table matches the shipped GLBs (GH-3083)', () => {
  for (const [team, figures] of Object.entries(FOOT_MUZZLE_TIPS)) {
    it(`${team}: every figure's rifle tip, to 2 mm`, async () => {
      const measured = await measureWeaponTips(path.join(REPO, 'art/meshes', `${team}.glb`));
      expect(Object.keys(measured).sort(), 'the GLB has exactly the weapon bones the table names').toEqual(
        Object.keys(figures).map((p) => `${p}_weapon`).sort()
      );
      for (const [prefix, tip] of Object.entries(figures)) {
        const m = measured[`${prefix}_weapon`].tip;
        for (let a = 0; a < 3; a++) expect(Math.abs(m[a] - tip[a]), `${team} ${prefix} axis ${a}`).toBeLessThan(0.002);
      }
    }, 60_000);

    it(`${team}: every figure's barrel direction (butt to tip, unit vector), to 0.01`, async () => {
      const measured = await measureWeaponTips(path.join(REPO, 'art/meshes', `${team}.glb`));
      for (const [prefix, axis] of Object.entries(FOOT_MUZZLE_AXES[team])) {
        const { tip, butt } = measured[`${prefix}_weapon`];
        const v = [tip[0] - butt[0], tip[1] - butt[1], tip[2] - butt[2]];
        const len = Math.hypot(v[0], v[1], v[2]);
        expect(len, `${team} ${prefix}: a rifle is a rifle's length long (0.6 to 1.1 m)`).toBeGreaterThan(0.6);
        expect(len).toBeLessThan(1.1);
        for (let a = 0; a < 3; a++) expect(Math.abs(v[a] / len - axis[a]), `${team} ${prefix} axis ${a}`).toBeLessThan(0.01);
      }
    }, 60_000);
  }
});
