import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import type { ReactNode } from 'react'
import HomePage from './HomePage'
import { pressEscapeInDialog } from '../test/dialog'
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
  getTonightCandidates: vi.fn(),
  updateWatchlistEntry: vi.fn(),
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
  runtimeMinutes: null,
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
    watchedCount: nextEpisode - 1, lastWatchedSeason: 1, lastWatchedEpisode: nextEpisode - 1, lastWatchedAt: null,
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

describe('HomePage content first (#456)', () => {
  const movie: WatchlistEntryResponse = {
    ...severanceEntry, id: 11, externalId: '603', name: 'The Matrix', type: 'MOVIE', status: 'WANT_TO_WATCH',
  }
  const headings = () => screen.getAllByRole('heading').map(h => h.textContent)

  it('leads with Continue watching, before what is returning', async () => {
    mockApi.getReturningEpisodes.mockResolvedValue([severanceReturning])
    renderHome()

    await screen.findByText('Returning this week')
    expect(headings()).toEqual(['Home', 'Continue watching', 'Returning this week', 'Recently added'])
  })

  it('links each count to its Library tab', async () => {
    mockApi.getWatchlistEntries.mockResolvedValue([
      severanceEntry, movie, { ...movie, id: 12 }, { ...movie, id: 13, status: 'WATCHED' },
    ])
    renderHome()

    expect(await screen.findByRole('link', { name: '2 Want to Watch' })).toHaveAttribute('href', '/library?status=WANT_TO_WATCH')
    expect(screen.getByRole('link', { name: '1 Watching' })).toHaveAttribute('href', '/library?status=WATCHING')
    expect(screen.getByRole('link', { name: '1 Watched' })).toHaveAttribute('href', '/library?status=WATCHED')
  })

  it('opens "Pick for tonight" and puts focus back on its button afterwards', async () => {
    mockApi.getTonightCandidates.mockResolvedValue([])
    mockApi.getWatchlistEntries.mockResolvedValue([movie])
    renderHome()

    const button = await screen.findByRole('button', { name: 'Pick for tonight' })
    fireEvent.click(button)
    expect(screen.getByRole('dialog', { name: 'Pick for tonight' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Pick a movie' })).toBeInTheDocument()

    await pressEscapeInDialog()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(button).toHaveFocus()
  })

  it('points an empty list to Discover, with nothing to pick from', async () => {
    mockApi.getWatchlistEntries.mockResolvedValue([])
    renderHome()

    expect(await screen.findByRole('link', { name: 'Find something in Discover' })).toHaveAttribute('href', '/discover')
    expect(screen.queryByRole('button', { name: 'Pick for tonight' })).not.toBeInTheDocument()
  })

  it('does not call the list empty when it failed to load', async () => {
    mockApi.getWatchlistEntries.mockRejectedValue(new Error('down'))
    renderHome()

    expect(await screen.findByText('Failed to load watchlist data.')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Find something in Discover' })).not.toBeInTheDocument()
    expect(screen.queryByText('Nothing in progress yet.')).not.toBeInTheDocument()
  })
})

describe('HomePage finished shows (#459)', () => {
  const progress = (nextEpisode: number | null, showStatus: string | null = null): EpisodeProgressSummary => ({
    watchedCount: nextEpisode ? nextEpisode - 1 : 9, lastWatchedSeason: 1, lastWatchedEpisode: nextEpisode ? nextEpisode - 1 : 9, lastWatchedAt: null,
    nextSeason: nextEpisode && 1, nextEpisode, nextEpisodeName: null,
    nextAirDate: nextEpisode ? '2020-01-01' : null, nextRuntimeMinutes: null, showStatus,
  })
  const last = { ...severanceEntry, updatedAt: '2026-02-01T00:00:00Z', episodeProgress: progress(9) }
  const others = [1, 2, 3, 4].map(n => ({
    ...severanceEntry, id: 20 + n, externalId: `${n}`, name: `Show ${n}`,
    updatedAt: `2026-01-0${9 - n}T00:00:00Z`, episodeProgress: progress(2),
  }))
  const OFFER = 'Finished Severance. Move to Watched?'
  const panel = (name: string) => screen.getByRole('heading', { name }).closest('article')!

  async function finishAndAccept() {
    renderHome()
    fireEvent.click(await screen.findByRole('button', { name: 'Mark watched: Severance S1E9' }))
    expect(await screen.findByText(OFFER)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))
  }

  beforeEach(() => {
    mockApi.getWatchlistEntries.mockResolvedValue([last, ...others])
    mockApi.getWatchlistEntry.mockResolvedValue({ ...last, episodeProgress: progress(null, 'Ended') })
    mockApi.getSeasons.mockResolvedValue([{ seasonNumber: 1, episodeCount: 9 }])
    mockApi.bulkMarkSeason.mockResolvedValue(undefined)
    mockApi.updateWatchlistEntry.mockReset().mockResolvedValue(undefined)
  })

  it('moves the show everywhere on the page', async () => {
    await finishAndAccept()

    expect(mockApi.updateWatchlistEntry).toHaveBeenCalledExactlyOnceWith(1, 10, 'WATCHED')
    expect(within(panel('Continue watching')).queryByRole('link', { name: 'Severance' })).toBeNull()
    expect(screen.getByRole('link', { name: '4 Watching' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '1 Watched' })).toBeInTheDocument()
    const recent = within(panel('Recently added')).getByRole('link', { name: 'Severance' }).closest('li')!
    expect(within(recent).getByText('Watched')).toBeInTheDocument()
    expect(screen.queryByText(OFFER)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('gives the show that takes its place an "Up next" too', async () => {
    renderHome()
    await screen.findByRole('button', { name: 'Mark watched: Show 3 S1E2' })
    expect(screen.queryByRole('button', { name: 'Mark watched: Show 4 S1E2' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Mark watched: Severance S1E9' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Move' }))

    expect(await screen.findByRole('button', { name: 'Mark watched: Show 4 S1E2' })).toBeInTheDocument()
  })

  it('puts it back and says so when moving fails', async () => {
    mockApi.updateWatchlistEntry.mockRejectedValue(new Error('network down'))

    await finishAndAccept()

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t move Severance to Watched. Please try again.')
    expect(within(panel('Continue watching')).getByRole('link', { name: 'Severance' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '5 Watching' })).toBeInTheDocument()
  })
})

describe('HomePage while loading (#468)', () => {
  it('shows rows shaped like the content, and says so once', async () => {
    mockApi.getWatchlistEntries.mockReturnValue(new Promise(() => {}))
    renderHome()

    expect(document.querySelectorAll('.placeholder.continue-list .title-row')).toHaveLength(4)
    expect(document.querySelectorAll('.placeholder.title-row-list:not(.continue-list) .title-row')).toHaveLength(4)
    expect(await screen.findByText('Loading…')).toBe(screen.getByRole('status'))
    expect(screen.queryByRole('button', { name: 'Pick for tonight' })).toBeNull()
  })

  it('leaves none behind once loaded', async () => {
    renderHome()
    expect((await screen.findAllByText('Severance')).length).toBeGreaterThan(0)
    expect(document.querySelector('.placeholder')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('HomePage "Continue watching" order (#492)', () => {
  const progress = (overrides: Partial<EpisodeProgressSummary> = {}): EpisodeProgressSummary => ({
    watchedCount: 1, lastWatchedSeason: 1, lastWatchedEpisode: 1, lastWatchedAt: null, nextSeason: 1, nextEpisode: 2,
    nextEpisodeName: null, nextAirDate: '2020-01-01', nextRuntimeMinutes: null, showStatus: null, ...overrides,
  })
  const watchedLately = {
    ...severanceEntry, id: 21, name: 'Watched lately', addedAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
    episodeProgress: progress({ lastWatchedAt: '2026-05-20T00:00:00Z' }),
  }
  const movedLately = {
    ...severanceEntry, id: 22, name: 'Moved lately', addedAt: '2026-02-01T00:00:00Z', updatedAt: '2026-05-10T00:00:00Z',
    episodeProgress: progress(),
  }
  const names = (panel: string) =>
    within(screen.getByRole('heading', { name: panel }).closest('article')!)
      .queryAllByRole('link').map(link => link.textContent)

  beforeEach(() => {
    mockApi.getWatchlistEntries.mockResolvedValue([movedLately, watchedLately])
    mockApi.bulkMarkSeason.mockReset().mockResolvedValue(undefined)
    mockApi.toggleEpisode.mockReset().mockResolvedValue({ watched: false })
  })

  afterEach(() => { vi.useRealTimers() })

  it('puts a show watched lately before one only moved to Watching lately', async () => {
    renderHome()

    await screen.findByRole('button', { name: /Moved lately/ })
    expect(names('Continue watching')).toEqual(['Watched lately', 'Moved lately'])
  })

  it('keeps the rows in place when an episode is marked, and when that is undone', async () => {
    renderHome()
    const before = ['Watched lately', 'Moved lately']

    // The most recent activity is now the second row's, and it has nothing left to watch
    mockApi.getWatchlistEntry.mockResolvedValue({
      ...movedLately, episodeProgress: progress({ lastWatchedAt: '2026-06-01T00:00:00Z', nextSeason: null, nextEpisode: null }),
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Mark watched: Moved lately S1E2' }))
    expect(await screen.findByText('All caught up')).toBeInTheDocument()
    expect(names('Continue watching')).toEqual(before)

    mockApi.getWatchlistEntry.mockResolvedValue(movedLately)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await screen.findByRole('button', { name: 'Mark watched: Moved lately S1E2' })).toBeInTheDocument()
    expect(names('Continue watching')).toEqual(before)
  })

  it('keeps the rows in place when an episode airs while the page is open', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 5, 1, 23, 59) })
    mockApi.getWatchlistEntries.mockResolvedValue([
      movedLately,
      { ...watchedLately, episodeProgress: progress({ lastWatchedAt: '2026-05-20T00:00:00Z', nextAirDate: '2026-06-02' }) },
    ])
    renderHome()
    await screen.findByText('Airs Jun 2, 2026')
    expect(names('Continue watching')).toEqual(['Moved lately', 'Watched lately'])

    vi.setSystemTime(new Date(2026, 5, 2, 0, 1))
    fireEvent.click(screen.getByRole('button', { name: 'Pick for tonight' }))

    // Rendered again: the episode counts as aired now
    expect(await screen.findByRole('button', { name: 'Mark watched: Watched lately S1E2' })).toBeInTheDocument()
    expect(names('Continue watching')).toEqual(['Moved lately', 'Watched lately'])
  })

  it('leaves the order of the other panels alone', async () => {
    const returningFor = (entryId: number, episodeNumber: number) => ({ ...severanceReturning, entryId, episodeNumber })
    mockApi.getReturningEpisodes.mockResolvedValue([returningFor(22, 1), returningFor(21, 2)])
    renderHome()

    await screen.findByRole('heading', { name: 'Returning this week' })
    await screen.findByRole('button', { name: /Moved lately/ })
    expect(names('Returning this week')).toEqual(['Moved lately', 'Watched lately'])
    expect(names('Recently added')).toEqual(['Moved lately', 'Watched lately'])
  })
})
