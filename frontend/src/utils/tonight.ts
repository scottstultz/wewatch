import { formatEpisodeCode, isFutureDate } from './episodeLabels'
import type { TonightCandidate, WatchlistEntryResponse, WatchStatus } from '../types/api'

/** Something to watch tonight (#456). */
export interface Suggestion {
  entry: WatchlistEntryResponse
  /** Null when unknown. */
  runtimeMinutes: number | null
  /** The next episode, or null for a movie. */
  episode: { code: string; name: string | null } | null
}

const byRecent = (a: WatchlistEntryResponse, b: WatchlistEntryResponse) => b.updatedAt.localeCompare(a.updatedAt)

/** Shows with the given status whose next unwatched episode has aired. */
export function showSuggestions(
  entries: WatchlistEntryResponse[],
  candidates: TonightCandidate[],
  status: WatchStatus,
): Suggestion[] {
  const nextById = new Map(candidates.map(c => [c.entryId, c]))
  return entries
    .filter(e => e.type === 'TV' && e.status === status)
    .sort(byRecent)
    .flatMap(entry => {
      const next = nextById.get(entry.id)
      if (next?.nextSeason == null || next.nextEpisode == null) return []
      // An episode without a date hasn't been scheduled, so it isn't out either
      if (!next.nextAirDate || isFutureDate(next.nextAirDate)) return []
      return [{
        entry,
        runtimeMinutes: next.runtimeMinutes,
        episode: { code: formatEpisodeCode(next.nextSeason, next.nextEpisode), name: next.nextEpisodeName },
      }]
    })
}

/** Unfinished movies, those in Watching first. Without candidates only the runtimes are missing. */
export function movieSuggestions(
  entries: WatchlistEntryResponse[],
  candidates: TonightCandidate[] | null,
): Suggestion[] {
  const runtimeById = new Map(candidates?.map(c => [c.entryId, c.runtimeMinutes]))
  const withStatus = (status: WatchStatus) =>
    entries.filter(e => e.type === 'MOVIE' && e.status === status).sort(byRecent)
  return [...withStatus('WATCHING'), ...withStatus('WANT_TO_WATCH')]
    .map(entry => ({ entry, runtimeMinutes: runtimeById.get(entry.id) ?? null, episode: null }))
}

/** Whether it can be finished within the limit. An unknown runtime only fits when there is none. */
export function fitsLimit({ runtimeMinutes }: Suggestion, limit: number | null): boolean {
  return limit == null || (runtimeMinutes != null && runtimeMinutes > 0 && runtimeMinutes <= limit)
}
