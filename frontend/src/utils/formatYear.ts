// The year of a date string as "1999" (#425); null when the date is missing or
// unparseable, so callers can drop the field rather than print "NaN".
export function formatYear(dateStr: string | null): string | null {
  if (!dateStr) return null
  const d = new Date(dateStr)
  return Number.isNaN(d.getTime()) ? null : String(d.getFullYear())
}
