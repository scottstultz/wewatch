import { describe, expect, it } from 'vitest'
import { parseLibrarySort, sortEntries } from './librarySort'
import type { EpisodeProgressSummary, WatchlistEntryResponse } from '../types/api'

function entry(name: string | null, overrides: Partial<WatchlistEntryResponse> = {}): WatchlistEntryResponse {
  return {
    id: 1, watchlistId: 1, addedByUserId: 1, titleId: 1, externalId: '1', externalSource: 'tmdb', name,
    type: 'MOVIE', posterUrl: null, status: 'WATCHING', addedAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z', startedAt: null, completedAt: null, episodeProgress: null,
    myRating: null, genreIds: [], providerIds: [], runtimeMinutes: null, ...overrides,
  }
}

const watchedAt = (lastWatchedAt: string | null): EpisodeProgressSummary => ({
  watchedCount: 1, lastWatchedSeason: 1, lastWatchedEpisode: 1, lastWatchedAt, nextSeason: 1, nextEpisode: 2,
  nextEpisodeName: null, nextAirDate: null, nextRuntimeMinutes: null, showStatus: null,
})

const names = (entries: WatchlistEntryResponse[]) => entries.map(e => e.name)

describe('sortEntries (#461)', () => {
  it('puts the most recently added first', () => {
    const list = [entry('Old'), entry('New', { addedAt: '2026-02-01T00:00:00Z' })]

    expect(names(sortEntries(list, 'added'))).toEqual(['New', 'Old'])
  })

  it('counts a watched episode as an update', () => {
    const list = [
      entry('Status changed', { updatedAt: '2026-03-01T00:00:00Z' }),
      entry('Episode watched', { episodeProgress: watchedAt('2026-04-01T00:00:00Z') }),
      entry('Finished later', { updatedAt: '2026-05-01T00:00:00Z', episodeProgress: watchedAt('2026-02-01T00:00:00Z') }),
      entry('No watch date', { episodeProgress: watchedAt(null) }),
    ]

    expect(names(sortEntries(list, 'updated')))
      .toEqual(['Finished later', 'Episode watched', 'Status changed', 'No watch date'])
  })

  // The API leaves out zero fractions, and as text '00Z' sorts after '00.5Z'
  it('compares times, not text', () => {
    const list = [
      entry('Earlier', { addedAt: '2026-01-01T00:00:00Z' }),
      entry('Later', { addedAt: '2026-01-01T00:00:00.500Z' }),
    ]

    expect(names(sortEntries(list, 'added'))).toEqual(['Later', 'Earlier'])
  })

  it('orders names ignoring case and accents, with numbers by value and unnamed titles last', () => {
    const list = [entry(null), entry('zodiac'), entry('Rocky 10'), entry('Élite'), entry('Rocky 2'), entry('Fargo'), entry('alien')]

    expect(names(sortEntries(list, 'name')))
      .toEqual(['alien', 'Élite', 'Fargo', 'Rocky 2', 'Rocky 10', 'zodiac', null])
  })

  it('puts the shortest first and unknown runtimes last', () => {
    const list = [entry('Unknown'), entry('Long', { runtimeMinutes: 170 }), entry('Short', { runtimeMinutes: 22 })]

    expect(names(sortEntries(list, 'shortest'))).toEqual(['Short', 'Long', 'Unknown'])
  })

  it.each(['updated', 'name', 'shortest'] as const)('breaks %s ties by most recently added', sort => {
    const list = [
      entry('Same', { id: 1 }),
      entry('Same', { id: 2, addedAt: '2026-01-01T12:00:00Z' }),
      entry('Same', { id: 3 }),
    ]

    expect(sortEntries(list, sort).map(e => e.id)).toEqual([2, 3, 1])
  })

  it('leaves the original list alone', () => {
    const list = [entry('b'), entry('a')]

    sortEntries(list, 'name')

    expect(names(list)).toEqual(['b', 'a'])
  })
})

describe('parseLibrarySort (#461)', () => {
  it.each([[null, 'added'], ['', 'added'], ['toString', 'added'], ['shortest', 'shortest']])('reads %s as %s', (param, sort) => {
    expect(parseLibrarySort(param)).toBe(sort)
  })
})
