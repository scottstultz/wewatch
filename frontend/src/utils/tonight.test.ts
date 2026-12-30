import { describe, expect, it } from 'vitest'
import { fitsLimit, movieSuggestions, showSuggestions } from './tonight'
import type { TonightCandidate, WatchlistEntryResponse } from '../types/api'

function entry(id: number, overrides: Partial<WatchlistEntryResponse> = {}): WatchlistEntryResponse {
  return {
    id, watchlistId: 1, addedByUserId: 1, titleId: id, externalId: String(id), externalSource: 'tmdb',
    name: `Title ${id}`, type: 'TV', posterUrl: null, status: 'WATCHING',
    addedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', startedAt: null, completedAt: null,
    episodeProgress: null, myRating: null, genreIds: [], providerIds: [], runtimeMinutes: null, ...overrides,
  }
}

function next(entryId: number, overrides: Partial<TonightCandidate> = {}): TonightCandidate {
  return {
    entryId, type: 'TV', runtimeMinutes: 46, nextSeason: 1, nextEpisode: 4,
    nextEpisodeName: 'The You You Are', nextAirDate: '2020-01-01', ...overrides,
  }
}

const ids = (suggestions: { entry: WatchlistEntryResponse }[]) => suggestions.map(s => s.entry.id)

describe('showSuggestions (#456)', () => {
  it('describes the next episode', () => {
    expect(showSuggestions([entry(1)], [next(1)], 'WATCHING')).toEqual([
      { entry: entry(1), runtimeMinutes: 46, episode: { code: 'S1E4', name: 'The You You Are' } },
    ])
  })

  it('leaves out shows with nothing aired left to watch', () => {
    const entries = [entry(1), entry(2), entry(3), entry(4)]
    const candidates = [
      next(1),
      next(2, { nextAirDate: '2999-01-01' }),
      next(3, { nextAirDate: null }),
      // 4 is caught up, so the server sends nothing for it
    ]
    expect(ids(showSuggestions(entries, candidates, 'WATCHING'))).toEqual([1])
  })

  it('takes one status at a time, most recently updated first', () => {
    const entries = [
      entry(1),
      entry(2, { updatedAt: '2026-02-01T00:00:00Z' }),
      entry(3, { status: 'WANT_TO_WATCH' }),
      entry(4, { type: 'MOVIE' }),
    ]
    const candidates = [next(1), next(2), next(3), next(4, { type: 'MOVIE' })]
    expect(ids(showSuggestions(entries, candidates, 'WATCHING'))).toEqual([2, 1])
    expect(ids(showSuggestions(entries, candidates, 'WANT_TO_WATCH'))).toEqual([3])
  })
})

describe('movieSuggestions (#456)', () => {
  const movies = [
    entry(1, { type: 'MOVIE', status: 'WANT_TO_WATCH', updatedAt: '2026-03-01T00:00:00Z' }),
    entry(2, { type: 'MOVIE', status: 'WATCHED' }),
    entry(3, { type: 'MOVIE', status: 'WATCHING' }),
    entry(4),
  ]

  it('lists movies from Watching before Want to Watch, and none that are watched', () => {
    expect(ids(movieSuggestions(movies, []))).toEqual([3, 1])
  })

  it('works before the runtimes are known', () => {
    expect(movieSuggestions(movies, null).map(s => s.runtimeMinutes)).toEqual([null, null])
    expect(movieSuggestions(movies, [next(3, { type: 'MOVIE', runtimeMinutes: 90 })])[0].runtimeMinutes).toBe(90)
  })
})

describe('fitsLimit (#456)', () => {
  const lasting = (runtimeMinutes: number | null) => ({ entry: entry(1), runtimeMinutes, episode: null })

  it('includes the limit itself', () => {
    expect(fitsLimit(lasting(90), 90)).toBe(true)
    expect(fitsLimit(lasting(91), 90)).toBe(false)
  })

  it('lets an unknown runtime through only without a limit', () => {
    expect(fitsLimit(lasting(null), null)).toBe(true)
    expect(fitsLimit(lasting(null), 120)).toBe(false)
    expect(fitsLimit(lasting(0), 120)).toBe(false)
  })
})
