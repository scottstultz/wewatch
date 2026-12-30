import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import TonightDialog from './TonightDialog'
import { nestedInteractive } from '../test/nestedInteractive'
import type { ApiClient } from '../services/api'
import type { TonightCandidate, WatchlistEntryResponse } from '../types/api'

const mockApi = { getTonightCandidates: vi.fn() }

vi.mock('../contexts/AuthContext', () => ({ useApi: () => mockApi as unknown as ApiClient }))

function entry(id: number, name: string, overrides: Partial<WatchlistEntryResponse> = {}): WatchlistEntryResponse {
  return {
    id, watchlistId: 1, addedByUserId: 1, titleId: id, externalId: String(id), externalSource: 'tmdb',
    name, type: 'TV', posterUrl: null, status: 'WATCHING',
    addedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', startedAt: null, completedAt: null,
    episodeProgress: null, myRating: null, genreIds: [], providerIds: [], runtimeMinutes: null, ...overrides,
  }
}

const severance = entry(1, 'Severance')
const dark = entry(2, 'Dark')
const andor = entry(3, 'Andor', { status: 'WANT_TO_WATCH' })
const matrix = entry(4, 'The Matrix', { type: 'MOVIE', status: 'WANT_TO_WATCH' })
const alien = entry(5, 'Alien', { type: 'MOVIE' })

const episode = (entryId: number, runtimeMinutes: number | null = 46): TonightCandidate => ({
  entryId, type: 'TV', runtimeMinutes, nextSeason: 1, nextEpisode: 4,
  nextEpisodeName: 'Pilot', nextAirDate: '2020-01-01',
})
const film = (entryId: number, runtimeMinutes: number | null): TonightCandidate => ({
  entryId, type: 'MOVIE', runtimeMinutes, nextSeason: null, nextEpisode: null,
  nextEpisodeName: null, nextAirDate: null,
})

function open(entries: WatchlistEntryResponse[], candidates: TonightCandidate[]) {
  mockApi.getTonightCandidates.mockResolvedValue(candidates)
  render(
    <MemoryRouter>
      <TonightDialog entries={entries} watchlistId={1} onClose={() => {}} />
    </MemoryRouter>,
  )
}

const hrefs = () => screen.queryAllByRole('link').map(a => a.getAttribute('href'))
const setLimit = (index: number) => fireEvent.change(screen.getByRole('slider'), { target: { value: index } })
const pressed = (name: string) => screen.getByRole('button', { name }).getAttribute('aria-pressed')

beforeEach(() => vi.clearAllMocks())
afterEach(() => vi.restoreAllMocks())

describe('TonightDialog shows (#456)', () => {
  it('opens on shows from Watching with their next episode and status', async () => {
    open([severance, dark, andor, matrix], [episode(1), episode(2), episode(3), film(4, 136)])

    const tile = await screen.findByRole('link', { name: /Severance/ })
    expect(tile).toHaveTextContent('S1E4 · 46m')
    expect(tile).toHaveTextContent('Watching')
    expect(hrefs()).toEqual(['/library/1?wl=1', '/library/2?wl=1'])
    expect(pressed('Shows')).toBe('true')
    expect(mockApi.getTonightCandidates).toHaveBeenCalledExactlyOnceWith(1)
    expect(nestedInteractive(document.body)).toEqual([])
  })

  it('suggests the only show directly, leaving out one that is caught up', async () => {
    open([severance, dark], [episode(1)])

    expect(await screen.findByRole('link', { name: 'Open Severance' })).toHaveAttribute('href', '/library/1?wl=1')
    expect(screen.getByText('S1E4 · Pilot · 46m')).toBeInTheDocument()
    expect(screen.getByText('Watching')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Surprise me' })).not.toBeInTheDocument()
    expect(screen.queryByText('Dark')).not.toBeInTheDocument()
  })

  it('says when there is none and offers shows from Want to Watch, labelled', async () => {
    open([dark, andor, matrix], [episode(3), film(4, 136)])

    expect(await screen.findByText(/No show in Watching has an aired episode left/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Shows from Want to Watch' }))

    expect(screen.getByRole('link', { name: 'Open Andor' })).toBeInTheDocument()
    expect(screen.getByText('Want to Watch')).toBeInTheDocument()
  })

  it('offers movies when there is no show, and only what exists', async () => {
    open([dark, matrix], [film(4, 136)])

    fireEvent.click(await screen.findByRole('button', { name: 'Pick a movie' }))

    expect(pressed('Movies')).toBe('true')
    expect(screen.getByRole('link', { name: 'Open The Matrix' })).toBeInTheDocument()
  })

  it('does not offer Want to Watch shows that have not aired', async () => {
    open([dark, andor, matrix], [{ ...episode(3), nextAirDate: '2999-01-01' }, film(4, 136)])

    await screen.findByRole('button', { name: 'Pick a movie' })
    expect(screen.queryByRole('button', { name: 'Shows from Want to Watch' })).not.toBeInTheDocument()
  })

  it('points to Discover when neither shows nor movies have anything', async () => {
    open([dark], [])

    expect(await screen.findByRole('link', { name: 'Find something in Discover' })).toHaveAttribute('href', '/discover')
    fireEvent.click(screen.getByRole('button', { name: 'Movies' }))
    expect(screen.getByRole('link', { name: 'Find something in Discover' })).toBeInTheDocument()
  })

  it('can retry a failed request, and still offers movies meanwhile', async () => {
    mockApi.getTonightCandidates.mockRejectedValueOnce(new Error('down'))
    mockApi.getTonightCandidates.mockResolvedValue([episode(1)])
    render(
      <MemoryRouter>
        <TonightDialog entries={[severance, matrix]} watchlistId={1} onClose={() => {}} />
      </MemoryRouter>,
    )

    await screen.findByRole('button', { name: 'Try again' })
    fireEvent.click(screen.getByRole('button', { name: 'Movies' }))
    expect(screen.getByRole('link', { name: 'Open The Matrix' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Shows' }))
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('link', { name: 'Open Severance' })).toBeInTheDocument()
  })
})

describe('TonightDialog movies, random pick and time limit (#456)', () => {
  const everything = [severance, dark, andor, matrix, alien]
  const candidates = [episode(1), episode(2, 60), episode(3), film(4, 136), film(5, 90)]

  it('switches to movies in one tap, Watching first, each opening its details', async () => {
    open(everything, candidates)
    await screen.findByRole('link', { name: /Severance/ })

    fireEvent.click(screen.getByRole('button', { name: 'Movies' }))

    expect(hrefs()).toEqual(['/title/movie/tmdb/5', '/title/movie/tmdb/4'])
    expect(screen.getByRole('link', { name: /Alien/ })).toHaveTextContent('Watching')
    expect(screen.getByRole('link', { name: /The Matrix/ })).toHaveTextContent('Want to Watch')
  })

  it('picks one of the titles on screen at random, and can show them all again', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.99)
    open(everything, candidates)
    await screen.findByRole('link', { name: /Severance/ })
    fireEvent.click(screen.getByRole('button', { name: 'Movies' }))

    fireEvent.click(screen.getByRole('button', { name: 'Surprise me' }))

    expect(hrefs()).toEqual(['/title/movie/tmdb/4'])
    const pick = screen.getByRole('status')
    expect(within(pick).getByText('Want to Watch')).toBeInTheDocument()
    expect(within(pick).getByText('2h 16m')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'See all' }))
    expect(hrefs()).toHaveLength(2)
  })

  it('never picks the same title twice in a row', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    open(everything, candidates)
    await screen.findByRole('link', { name: /Severance/ })

    fireEvent.click(screen.getByRole('button', { name: 'Surprise me' }))
    const first = hrefs()
    fireEvent.click(screen.getByRole('button', { name: 'Surprise me' }))
    expect(hrefs()).not.toEqual(first)
  })

  it('limits shows and movies by time', async () => {
    open(everything, candidates)
    await screen.findByRole('link', { name: /Severance/ })

    // 45 minutes: neither show; 60: both; 30 → 45 → 60 → 90 → 120 → Any
    setLimit(1)
    expect(screen.getByText('Nothing here fits in 45 minutes. Try a longer limit.')).toBeInTheDocument()
    setLimit(2)
    expect(hrefs()).toHaveLength(2)

    setLimit(3)
    fireEvent.click(screen.getByRole('button', { name: 'Movies' }))
    expect(screen.getByRole('link', { name: 'Open Alien' })).toBeInTheDocument()
    expect(screen.getByText('Only one fits in 90 minutes.')).toBeInTheDocument()
  })

  it('drops a random pick that the new limit rules out', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.99)
    open([severance, dark, entry(6, 'Lost')], [episode(1), episode(2), episode(6, 100)])
    await screen.findByRole('link', { name: /Severance/ })
    fireEvent.click(screen.getByRole('button', { name: 'Surprise me' }))
    expect(screen.getByRole('link', { name: 'Open Lost' })).toBeInTheDocument()

    setLimit(2)
    expect(hrefs()).toHaveLength(2)
  })
})
