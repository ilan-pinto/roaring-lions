/**
 * GH-2847 (officers S11): the words the deploy row, the Garage and the debrief share about an officer. Functions, never a table: the
 * catalogue is not ready at module load.
 */
import type { ServiceStep } from '@lions/data';
import { t } from '../i18n/t';

/** What he commands: "Infantry company commander". `branch` is the unit JSON's `officer.branch`. */
export const officerTitle = (branch: string): string => t(`officer.title.${branch}`);

export const officerMissions = (n: number): string => t('officer.missions', { n });

/** Where he fell, and what it costs. `mission` null when the record does not say where: then only what it costs. */
export const woundText = (key: 'deploy.officer.wounded' | 'garage.officer.wounded', mission: string | null): string =>
  mission === null ? t('hud.officer.sitsOut') : t(key, { mission });

/** What one step of service gives, a phrase for the middle of a sentence. */
export function stepText(step: ServiceStep): string {
  return Object.entries(step.patch)
    .map(([path, n]) => {
      const order = /^orders\.([a-z_]+)\.charges$/.exec(path)?.[1];
      if (order !== undefined) return t('officer.step.charges', { n, order: t(`hud.officer.order.${order}`) });
      if (path === 'aura.area[0].radius') return t('officer.step.radius', { n });
      throw new Error(`officer service: no words for a step on "${path}"`);
    })
    .join(', ');
}
