/**
 * GH-2847 (officers S11): what the Garage says about an officer, in the board beside the bay. He has no upgrade tracks; what grows is
 * his service. How he is opened (the gate's sentence, the price, Buy) stays the bay's own, the same as any unit's.
 */
import type { ServiceStep } from '@lions/data';
import { t } from '../i18n/t';
import { officerMissions, stepText, woundText } from './officer-text';

export interface GarageOfficer {
  /** The unit JSON's `officer.branch`. */
  readonly branch: string;
  readonly missions: number;
  /** Null when he is fit; else where he fell, `''` when an old record does not say. */
  readonly woundedIn: string | null;
  readonly service: readonly ServiceStep[];
}

export type OfficerState = 'locked' | 'wounded' | 'bought' | 'earned';

/** Locked first (nothing else about him matters yet), then the wound, then how he was opened. */
export function officerState(o: GarageOfficer, unlock: { readonly locked: boolean; readonly bought: boolean }): OfficerState {
  if (unlock.locked) return 'locked';
  if (o.woundedIn !== null) return 'wounded';
  return unlock.bought ? 'bought' : 'earned';
}

export function officerPanel(o: GarageOfficer, d: { readonly locked: boolean; readonly bought: boolean; readonly missionName: (id: string) => string | undefined }): HTMLElement {
  const box = document.createElement('section');
  box.className = 'rl-garage__officer';
  const line = (cls: string, text: string): void => {
    const p = document.createElement('p');
    p.className = cls;
    p.textContent = text;
    box.appendChild(p);
  };
  if (o.woundedIn !== null && !d.locked) {
    line('rl-garage__officer-wound', woundText('garage.officer.wounded', o.woundedIn === '' ? null : (d.missionName(o.woundedIn) ?? o.woundedIn)));
  }
  line('rl-garage__officer-service', officerMissions(o.missions));
  const next = o.service.find((s) => s.missions > o.missions);
  // Sagi's service gives nothing (the unit JSON has no steps), so there is nothing to have run out of.
  if (o.service.length > 0) line('rl-garage__officer-next', next === undefined ? t('garage.officer.noNext') : t('garage.officer.next', { m: next.missions, step: stepText(next) }));
  // Earning opens him for this campaign, buying for every one: the price buys that, so both states say it.
  line('rl-garage__officer-how', !d.locked && !d.bought ? t('garage.officer.earned') : t('garage.officer.permanent'));
  return box;
}
