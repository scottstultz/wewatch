// The year of a date string as "1999" (#425); null when the date is missing or
// unparseable, so callers can drop the field rather than print "NaN".
export function formatYear(dateStr: string | null): string | null {
  if (!dateStr) return null
  // Date-only strings parse as midnight UTC, so read the UTC year: the local one
  // is still the previous year on January 1 west of UTC (#437).
  const d = new Date(dateStr)
  return Number.isNaN(d.getTime()) ? null : String(d.getUTCFullYear())
}
