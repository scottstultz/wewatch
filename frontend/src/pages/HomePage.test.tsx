import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { ReactNode } from 'react'
import HomePage from './HomePage'
import { nestedInteractive } from '../test/nestedInteractive'
import { ReturningNotificationsProvider, useReturningNotifications } from '../contexts/ReturningNotificationsContext'
import { WatchlistProvider } from '../contexts/WatchlistContext'
import { getSeenReturning } from '../services/returningSeenStorage'
import type { ApiClient } from '../services/api'
import type { EpisodeProgressSummary, ReturningEpisode, WatchlistEntryResponse, WatchlistResponse } from '../types/api'

// Mock at the service layer (#287 convention): fake ApiClient via useApi,
// real WatchlistProvider on top.
const mockApi = {
  getWatchlists: vi.fn(),
  getWatchlistEntries: vi.fn(),
  getReturningEpisodes: vi.fn(),
  getWatchlistEntry: vi.fn(),
  bulkMarkSeason: vi.fn(),
  toggleEpisode: vi.fn(),
  getSeasons: vi.fn(),
  getSeasonDetail: vi.fn(),
}

vi.mock('../contexts/AuthContext', async importOriginal => ({
  ...(await importOriginal<typeof import('../contexts/AuthContext')>()),
  useApi: () => mockApi as unknown as ApiClient,
  useAuth: () => ({ user: { id: 1 } }),
}))

const watchlist: WatchlistResponse = {
  id: 1,
  name: 'My List',
  type: 'PERSONAL',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  members: [{ userId: 1, email: 'user@example.com', displayName: 'Test User', role: 'OWNER', joinedAt: '2026-01-01T00:00:00Z' }],
  isDefault: true,
}

const severanceEntry: WatchlistEntryResponse = {
  id: 10,
  watchlistId: 1,
  addedByUserId: 1,
  titleId: 55,
  externalId: '95396',
  externalSource: 'tmdb',
  name: 'Severance',
  type: 'TV',
  posterUrl: null,
  status: 'WATCHING',
  addedAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  startedAt: '2026-01-01T00:00:00Z',
  completedAt: null,
  episodeProgress: null,
  myRating: null,
  genreIds: [],
  providerIds: [],
}

const severanceReturning: ReturningEpisode = {
  entryId: 10,
  externalId: '95396',
  externalSource: 'tmdb',
  showName: 'Severance',
  posterUrl: null,
  seasonNumber: 2,
  episodeNumber: 4,
  episodeName: "Woe's Hollow",
  airDate: '2026-07-17',
  runtimeMinutes: 52,
}

// The returning data (and the nav badge's unseen count) now live in ReturningNotificationsProvider;
// HomePage reads them from context, so the panel tests render inside it.
function renderHome(extra?: ReactNode) {
  render(
    <MemoryRouter>
      <WatchlistProvider>
        <ReturningNotificationsProvider>
          <HomePage />
          {extra}
        </ReturningNotificationsProvider>
      </WatchlistProvider>
    </MemoryRouter>,
  )
}

function UnseenProbe() {
  const { unseenCount } = useReturningNotifications()
  return <span data-testid="unseen-count">{unseenCount}</span>
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  mockApi.getWatchlists.mockResolvedValue([watchlist])
  mockApi.getWatchlistEntries.mockResolvedValue([severanceEntry])
  mockApi.getReturningEpisodes.mockResolvedValue([])
  mockApi.getSeasons.mockResolvedValue([])
})

describe('HomePage — Returning this week (#321)', () => {
  it('lists a returning show with its episode and air date', async () => {
    mockApi.getReturningEpisodes.mockResolvedValue([severanceReturning])

    renderHome()

    expect(await screen.findByText('Returning this week')).toBeInTheDocument()
    expect(screen.getByText('S2E4 · Jul 17, 2026')).toBeInTheDocument()
  })

  it('hides the panel entirely when nothing is airing soon', async () => {
    mockApi.getReturningEpisodes.mockResolvedValue([])

    renderHome()

    // Wait for the page to settle, then assert the panel never appeared — an empty
    // "Returning this week" box is noise, so there is no empty state to render.
    expect(await screen.findByText('Continue watching')).toBeInTheDocument()
    expect(screen.queryByText('Returning this week')).not.toBeInTheDocument()
  })

  it('still renders the page when the returning fetch fails', async () => {
    mockApi.getReturningEpisodes.mockRejectedValue(new Error('boom'))

    renderHome()

    expect(await screen.findByText('Continue watching')).toBeInTheDocument()
    expect(screen.queryByText('Returning this week')).not.toBeInTheDocument()
    expect(screen.queryByText('Failed to load watchlist data.')).not.toBeInTheDocument()
  })

  it('links a returning row to the show', async () => {
    mockApi.getReturningEpisodes.mockResolvedValue([severanceReturning])

    renderHome()

    const row = await screen.findByText('S2E4 · Jul 17, 2026')
    expect(within(row.closest('li')!).getByRole('link', { name: 'Severance' }))
      .toHaveAttribute('href', '/library/10?wl=1')
  })

  it('asks the backend for a seven-day window', async () => {
    renderHome()

    await waitFor(() => {
      expect(mockApi.getReturningEpisodes).toHaveBeenCalledWith(1)
    })
  })

  it('clears the unseen indicator once the panel is viewed (#360)', async () => {
    mockApi.getReturningEpisodes.mockResolvedValue([severanceReturning])

    renderHome(<UnseenProbe />)

    // The panel rendering means Home has been viewed; HomePage marks the episode seen.
    await screen.findByText('Returning this week')
    await waitFor(() => {
      expect(screen.getByTestId('unseen-count')).toHaveTextContent('0')
    })
    // The per-device marker was persisted, so the nav badge stays cleared on the next load.
    expect(getSeenReturning(1)).toEqual(new Set(['10:2:4']))
  })
})

describe('HomePage tiles open from a real link (#451)', () => {
  const movie: WatchlistEntryResponse = {
    ...severanceEntry, id: 11, externalId: '603', name: 'The Matrix', type: 'MOVIE',
  }

  it('links each title to its own page, from rows that are still list items', async () => {
    mockApi.getWatchlistEntries.mockResolvedValue([severanceEntry, movie])
    renderHome()

    // Both titles are in "Continue watching" and "Recently added".
    const movieLinks = await screen.findAllByRole('link', { name: 'The Matrix' })
    expect(movieLinks.map(a => a.getAttribute('href'))).toEqual(Array(2).fill('/title/movie/tmdb/603'))
    const showLinks = screen.getAllByRole('link', { name: 'Severance' })
    expect(showLinks.map(a => a.getAttribute('href'))).toEqual(Array(2).fill('/library/10?wl=1'))
    expect(screen.getAllByRole('listitem')).toHaveLength(4)
    expect(nestedInteractive(document.body)).toEqual([])
  })
})

describe('HomePage up next (#455)', () => {
  const upTo = (nextEpisode: number): EpisodeProgressSummary => ({
    watchedCount: nextEpisode - 1, lastWatchedSeason: 1, lastWatchedEpisode: nextEpisode - 1,
    nextSeason: 1, nextEpisode, nextEpisodeName: `Episode ${nextEpisode}`,
    nextAirDate: '2020-01-01', nextRuntimeMinutes: 46, showStatus: null,
  })
  const started = { ...severanceEntry, episodeProgress: upTo(4) }
  const markButtons = () => screen.queryAllByRole('button', { name: /^Mark watched/ })

  beforeEach(() => {
    mockApi.getWatchlistEntries.mockResolvedValue([started])
    mockApi.getWatchlistEntry.mockResolvedValue({ ...severanceEntry, episodeProgress: upTo(5) })
    mockApi.bulkMarkSeason.mockResolvedValue(undefined)
    mockApi.toggleEpisode.mockResolvedValue({ watched: false })
  })

  it('marks the next episode in one tap, moves on, and can undo it', async () => {
    renderHome()

    fireEvent.click(await screen.findByRole('button', { name: 'Mark watched: Severance S1E4' }))

    expect(await screen.findByText('S1E5 · Episode 5 · 46m')).toBeInTheDocument()
    expect(mockApi.bulkMarkSeason).toHaveBeenCalledExactlyOnceWith(1, 10, 1, true, [4])

    mockApi.getWatchlistEntry.mockResolvedValue(started)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    expect(await screen.findByText('S1E4 · Episode 4 · 46m')).toBeInTheDocument()
    expect(mockApi.toggleEpisode).toHaveBeenCalledExactlyOnceWith(1, 10, 1, 4)
  })

  it('keeps the episode and says so when saving fails', async () => {
    mockApi.bulkMarkSeason.mockRejectedValue(new Error('network down'))
    renderHome()

    fireEvent.click(await screen.findByRole('button', { name: /^Mark watched/ }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t mark S1E4 watched')
    expect(screen.getByText(/^S1E4/)).toBeInTheDocument()
  })

  it('offers the first episode of a show that is not started', async () => {
    mockApi.getWatchlistEntries.mockResolvedValue([severanceEntry])
    mockApi.getSeasons.mockResolvedValue([{ seasonNumber: 1 }])
    mockApi.getSeasonDetail.mockResolvedValue({
      episodes: [{ episodeNumber: 1, name: 'Pilot', airDate: '2020-01-01', runtimeMinutes: 50 }],
    })
    renderHome()

    expect(await screen.findByRole('button', { name: 'Mark watched: Severance S1E1' })).toBeInTheDocument()
  })

  it('appears once per show, only under "Continue watching", and never for a movie', async () => {
    mockApi.getWatchlistEntries.mockResolvedValue([
      started,
      { ...severanceEntry, id: 11, name: 'The Matrix', type: 'MOVIE' },
      { ...started, id: 12, name: 'Dark', status: 'WANT_TO_WATCH' },
    ])
    renderHome()

    await screen.findAllByRole('link', { name: 'Dark' })
    expect(markButtons()).toHaveLength(1)
    expect(markButtons()[0].closest('article')).toHaveTextContent('Continue watching')
    expect(nestedInteractive(document.body)).toEqual([])
  })

  it('shows a viewer the episode without a button', async () => {
    mockApi.getWatchlists.mockResolvedValue([
      { ...watchlist, members: [{ ...watchlist.members[0], role: 'VIEWER' }] },
    ])
    renderHome()

    expect(await screen.findByText(/^S1E4/)).toBeInTheDocument()
    expect(markButtons()).toHaveLength(0)
  })
})
