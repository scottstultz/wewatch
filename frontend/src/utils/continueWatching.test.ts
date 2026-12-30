import { describe, expect, it } from 'vitest'
import { continueWatchingFrom } from './continueWatching'
import type { EpisodeProgressSummary, WatchlistEntryResponse } from '../types/api'

const NOW = new Date(2026, 5, 1, 12)

function entry(name: string, day: number, overrides: Partial<WatchlistEntryResponse> = {}): WatchlistEntryResponse {
  return {
    id: 1, watchlistId: 1, addedByUserId: 1, titleId: 1, externalId: '1', externalSource: 'tmdb', name,
    type: 'TV', posterUrl: null, status: 'WATCHING', addedAt: '2026-01-01T00:00:00Z',
    updatedAt: `2026-05-0${day}T00:00:00Z`, startedAt: null, completedAt: null, episodeProgress: null,
    myRating: null, genreIds: [], providerIds: [], runtimeMinutes: null, ...overrides,
  }
}

const next = (nextAirDate: string | null): Partial<WatchlistEntryResponse> => ({ episodeProgress: progress(2, nextAirDate) })
const caughtUp: Partial<WatchlistEntryResponse> = { episodeProgress: progress(null, null) }

function progress(nextEpisode: number | null, nextAirDate: string | null): EpisodeProgressSummary {
  return {
    watchedCount: 1, lastWatchedSeason: 1, lastWatchedEpisode: 1, lastWatchedAt: null,
    nextSeason: nextEpisode && 1, nextEpisode, nextEpisodeName: null, nextAirDate, nextRuntimeMinutes: null, showStatus: null,
  }
}

const names = (entries: WatchlistEntryResponse[]) => continueWatchingFrom(entries, NOW).map(e => e.name)

describe('continueWatchingFrom (#492)', () => {
  it('puts a show with an aired episode before a caught-up one watched more recently', () => {
    expect(names([entry('Caught up', 9, caughtUp), entry('Ready', 1, next('2026-05-01'))])).toEqual(['Ready', 'Caught up'])
  })

  it('counts an episode airing today as aired', () => {
    expect(names([entry('Caught up', 9, caughtUp), entry('Today', 1, next('2026-06-01'))])).toEqual(['Today', 'Caught up'])
  })

  it('groups a next episode that has not aired, or has no date, with the caught-up shows', () => {
    expect(names([
      entry('Unaired', 9, next('2026-06-02')),
      entry('Caught up', 8, caughtUp),
      entry('No date', 7, next(null)),
      entry('Ready', 1, next('2026-05-01')),
    ])).toEqual(['Ready', 'Unaired', 'Caught up', 'No date'])
  })

  it('counts movies and unstarted shows as something to watch', () => {
    expect(names([
      entry('Caught up', 9, caughtUp),
      entry('Movie', 2, { type: 'MOVIE' }),
      entry('Unstarted', 1),
    ])).toEqual(['Movie', 'Unstarted', 'Caught up'])
  })

  it('takes four after grouping, so caught-up shows never push out one that is ready', () => {
    const waiting = [9, 8, 7, 6].map(day => entry(`Caught up ${day}`, day, caughtUp))

    expect(names([...waiting, entry('Ready', 1, next('2026-05-01'))]))
      .toEqual(['Ready', 'Caught up 9', 'Caught up 8', 'Caught up 7'])
  })

  it('leaves out titles that are not in Watching', () => {
    expect(names([entry('Watched', 9, { status: 'WATCHED' }), entry('Watching', 1)])).toEqual(['Watching'])
  })
})
