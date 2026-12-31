/**
 * GH-1393: the "replace your saved game?" question, kept behind the save kit (`mission-save-kit.ts`) so its dialog code stays out of the
 * entry chunk. The slot holds ONE save; replacing another mission's, or this one's from further on (GH-3455), is the player's decision,
 * asked before anything is cut or written.
 */
import { t } from './i18n/t';
import { confirmDialog } from './ui/confirm';

/** True when the write may go ahead: nothing is to be kept (`savedToKeep`), or the player agreed to replace it. */
export async function confirmReplace(kept: { mission: string; further: boolean } | null, nameOf: (id: string) => string | undefined): Promise<boolean> {
  if (kept === null) return true;
  const name = nameOf(kept.mission) ?? kept.mission;
  return confirmDialog(document.body, {
    title: t('pause.save.replace.title'),
    body: kept.further ? t('pause.save.replace.further', { name }) : t('pause.save.replace.body', { name }),
    confirm: t('pause.save.replace.action'),
    danger: true,
  }).answer;
}
