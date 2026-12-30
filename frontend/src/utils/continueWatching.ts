import { isFutureDate } from './episodeLabels'
import { sortEntries } from './librarySort'
import type { WatchlistEntryResponse } from '../types/api'

const LIMIT = 4

/** False for a show that is caught up, or whose next episode isn't out or has no date. */
function hasSomethingToWatch({ episodeProgress: p }: WatchlistEntryResponse, now: Date): boolean {
  // Movies, and shows that aren't started
  if (!p) return true
  return p.nextEpisode != null && p.nextAirDate != null && !isFutureDate(p.nextAirDate, now)
}

/**
 * Home's "Continue watching" (#492): what can be watched now, then the rest, each by last activity.
 * Pass the time the entries were loaded as `now`, or rows move when an episode airs meanwhile.
 */
export function continueWatchingFrom(entries: WatchlistEntryResponse[], now: Date): WatchlistEntryResponse[] {
  const watching = sortEntries(entries.filter(e => e.status === 'WATCHING'), 'updated')
  return [
    ...watching.filter(e => hasSomethingToWatch(e, now)),
    ...watching.filter(e => !hasSomethingToWatch(e, now)),
  ].slice(0, LIMIT)
}
