/** A stored "HH:mm" time as the reader's language writes it: "9:00 PM". Anything else is returned as it is. */
export function clockTime(hhmm: string, locale: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  if (!m) return hhmm;
  return new Intl.DateTimeFormat(locale.startsWith('es') ? 'es' : 'en', { hour: 'numeric', minute: '2-digit' }).format(new Date(2000, 0, 1, Number(m[1]), Number(m[2])));
}
