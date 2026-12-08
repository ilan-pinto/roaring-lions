// @vitest-environment jsdom
/** GH-2054: the campaign board stands on the menu's still plate instead of a black page. The plate is drawn only when the
 *  caller names it and the player has not asked to save data, a plate that will not load is taken away together with the
 *  frame's translucency, and leaving the screen takes the backdrop down (the disposer contract). */
import { afterEach, describe, expect, it } from 'vitest';
import worldJson from '../../../../data/campaign/world.json';
import countriesJson from '../../../../data/campaign/countries.json';
import { parseCountries, parseWorld } from '../campaign';
import { showCampaign, type CampaignOptions } from './menu';

afterEach(() => document.body.replaceChildren());

function board(extra: Partial<CampaignOptions> = {}) {
  const stage = document.createElement('div');
  document.body.append(stage);
  const leave = showCampaign(stage, { base: '/', world: parseWorld(worldJson), countries: parseCountries(countriesJson), ledger: {}, ...extra });
  return { stage, leave };
}

describe('showCampaign with a plate backdrop', () => {
  it('draws the plate behind the frame and marks the frame plated', () => {
    const { stage } = board({ plateUrl: '/ui/menu_host_plate.jpg' });
    const back = stage.querySelector('.rl-menu__backdrop');
    expect(back).not.toBeNull();
    expect(back?.getAttribute('aria-hidden')).toBe('true');
    expect(back?.querySelector('img')?.getAttribute('src')).toBe('/ui/menu_host_plate.jpg');
    // Behind: the backdrop is the stage child before the frame, so the frame stacks over it.
    const frame = stage.querySelector('.rl-menu') as HTMLElement;
    expect(back?.nextElementSibling).toBe(frame);
    expect(frame.classList.contains('rl-menu--plated')).toBe(true);
  });

  it('draws nothing without a plate, or when the player saves data', () => {
    for (const extra of [{}, { plateUrl: '' }, { plateUrl: '/ui/menu_host_plate.jpg', saveData: () => true }]) {
      const { stage } = board(extra);
      expect(stage.querySelector('.rl-menu__backdrop')).toBeNull();
      expect(stage.querySelector('.rl-menu')?.classList.contains('rl-menu--plated')).toBe(false);
    }
  });

  it('takes the backdrop and the translucency away together when the plate will not load', () => {
    const { stage } = board({ plateUrl: '/ui/missing.jpg' });
    stage.querySelector('.rl-menu__backdrop img')?.dispatchEvent(new Event('error'));
    expect(stage.querySelector('.rl-menu__backdrop')).toBeNull();
    expect(stage.querySelector('.rl-menu')?.classList.contains('rl-menu--plated')).toBe(false);
  });

  it('leaving the screen removes the backdrop', () => {
    const { stage, leave } = board({ plateUrl: '/ui/menu_host_plate.jpg' });
    leave();
    expect(stage.querySelector('.rl-menu__backdrop')).toBeNull();
    expect(stage.querySelector('.rl-menu')).toBeNull();
  });
});
