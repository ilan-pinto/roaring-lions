import { currentLocale } from '../i18n/t';

/** A clock time in the player's language and their own time zone, for the end of a day's limit (`until`, epoch ms). */
export function clockTime(ms: number): string {
  const locale = currentLocale();
  try {
    return new Intl.DateTimeFormat(locale === 'pseudo' || locale === 'pseudo-rtl' ? 'en' : locale, { hour: 'numeric', minute: '2-digit' }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(11, 16);
  }
}
