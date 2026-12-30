/** GH-3374: the words for a collapse objective's route count. The strip gets the short form, because its objective
 *  line is cut to nothing on a narrow screen; the objectives panel says the sentence. A count, never a place. */
import type { TunnelTally } from '@lions/sim';
import { t } from '../i18n/t';

export function tunnelTallyText({ total, found, down }: TunnelTally, form: 'strip' | 'panel'): string {
  const short = form === 'strip';
  if (down === total) return short ? t('hud.tunnels.allDown', { total }) : t('objective.tunnels.allDown', { total });
  if (down > 0) {
    return short
      ? t('hud.tunnels.foundDown', { found, total, down })
      : t('objective.tunnels.foundDown', { found, total, down });
  }
  return short ? t('hud.tunnels.found', { found, total }) : t('objective.tunnels.found', { found, total });
}
