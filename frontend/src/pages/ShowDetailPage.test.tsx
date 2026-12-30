import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import ShowDetailPage from './ShowDetailPage'
import { UNDO_WINDOW_MS } from '../hooks/useUndoableAction'
import { FINISHED_OFFER_MS } from '../hooks/useUpNext'
import { WatchlistProvider } from '../contexts/WatchlistContext'
import type { ApiClient } from '../services/api'
import type {
  EpisodeDetail,
  EpisodeProgress,
  MemberRole,
  TitleDetailResponse,
  TitleSearchResponse,
  WatchProvider,
  WatchlistEntryResponse,
  WatchlistResponse,
} from '../types/api'

// Mock at the service layer (#287 convention): fake ApiClient via useApi, fake
// signed-in user via useAuth (this page reads it for canEdit), real
// WatchlistProvider on top of the same fake.
const mockApi = {
  getWatchlists: vi.fn(),
  getWatchlistEntries: vi.fn(),
  getTitleDetail: vi.fn(),
  getSeasons: vi.fn(),
  getSeasonDetail: vi.fn(),
  getEpisodeProgress: vi.fn(),
  getRecommendations: vi.fn(),
  findOrCreateTitle: vi.fn(),
  addToWatchlist: vi.fn(),
  updateWatchlistEntry: vi.fn(),
  bulkMarkSeason: vi.fn(),
  markEpisodes: vi.fn(),
  toggleEpisode: vi.fn(),
  rateTitle: vi.fn(),
  getWatchlistEntry: vi.fn(),
}

vi.mock('../contexts/AuthContext', async importOriginal => ({
  ...(await importOriginal<typeof import('../contexts/AuthContext')>()),
  useApi: () => mockApi as unknown as ApiClient,
  useAuth: () => ({
    token: 'test-token',
    user: { id: 1, name: 'Test User', email: 'user@example.com' },
    api: null,
    sessionExpired: false,
    handleCredential: vi.fn(),
    signOut: vi.fn(),
  }),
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

const entry: WatchlistEntryResponse = {
  id: 10,
  watchlistId: 1,
  addedByUserId: 1,
  titleId: 7,
  externalId: '1399',
  externalSource: 'tmdb',
  name: 'Game of Thrones',
  type: 'TV',
  posterUrl: null,
  status: 'WATCHING',
  addedAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  startedAt: null,
  completedAt: null,
  episodeProgress: null,
  myRating: null,
  genreIds: [],
  providerIds: [],
  runtimeMinutes: null,
}

// The overview is load-bearing: without it (and with no cast) More Like This
// becomes the panel's lone section, which renders as a plain heading and fires
// the fetch trigger immediately — laziness would be untestable.
const detail: TitleDetailResponse = {
  externalId: '1399',
  externalSource: 'tmdb',
  type: 'TV',
  name: 'Game of Thrones',
  overview: 'Seven noble families fight for control of Westeros.',
  releaseDate: '2011-04-17',
  posterUrl: null,
  status: 'Ended',
  genres: ['Drama'],
  voteAverage: 8.4,
  voteCount: 20000,
  runtimeMinutes: null,
  seasonCount: 8,
  seasons: null,
  watchRegion: 'US',
  watchProviders: [],
  titleId: 7,
  myRating: null,
  cast: [],
  trailerUrl: null,
}

function makeRec(externalId: string, name: string): TitleSearchResponse {
  return {
    externalId,
    externalSource: 'tmdb',
    type: 'TV',
    name,
    overview: null,
    releaseDate: null,
    posterUrl: null,
  }
}

const houseOfDragon = makeRec('94997', 'House of the Dragon')
const rings = makeRec('84773', 'The Rings of Power')

// One provider with a logo and one without, so the conditional <img> is
// exercised in both directions (#390).
const providers: WatchProvider[] = [
  { id: 384, name: 'Max', logoUrl: 'https://image.tmdb.org/t/p/original/max.jpg', displayPriority: 0 },
  { id: 15, name: 'Hulu', logoUrl: null, displayPriority: 1 },
]

/** An episode's row, which is one checkbox (#457). */
const episodeRow = (n: number) => screen.getByRole('checkbox', { name: new RegExp(`^${n}\\. `) })

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/library/10?wl=1']}>
      <WatchlistProvider>
        <Routes>
          <Route path="/library/:entryId" element={<ShowDetailPage />} />
        </Routes>
      </WatchlistProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mockApi.getWatchlists.mockResolvedValue([watchlist])
  mockApi.getWatchlistEntries.mockResolvedValue([entry])
  mockApi.getTitleDetail.mockResolvedValue(detail)
  mockApi.getSeasons.mockResolvedValue([])
  mockApi.getSeasonDetail.mockResolvedValue({ seasonNumber: 1, name: 'Season 1', overview: null, posterUrl: null, episodes: [] })
  mockApi.getEpisodeProgress.mockResolvedValue([])
  mockApi.getRecommendations.mockResolvedValue([])
  mockApi.getWatchlistEntry.mockResolvedValue(entry)
})

describe('ShowDetailPage "Where to watch" (#390)', () => {
  it('renders the providers and the JustWatch attribution for a streaming show', async () => {
    // Spread the shared fixture so the load-bearing overview survives (see above).
    mockApi.getTitleDetail.mockResolvedValue({ ...detail, watchProviders: providers })
    const { container } = renderPage()

    expect(await screen.findByRole('heading', { name: 'Where to watch' })).toBeInTheDocument()
    expect(screen.getByText('Max')).toBeInTheDocument()
    expect(screen.getByText('Hulu')).toBeInTheDocument()
    // Only the provider that has one renders a logo.
    expect(container.querySelectorAll('.provider-badge-logo')).toHaveLength(1)
    expect(screen.getByRole('link', { name: 'JustWatch' })).toHaveAttribute(
      'href',
      'https://www.justwatch.com',
    )
    // The panel rides the detail call the page already makes (#390).
    expect(mockApi.getTitleDetail).toHaveBeenCalledTimes(1)
  })

  it('omits the panel entirely when the show has no flatrate providers', async () => {
    // The shared fixture already carries watchProviders: [].
    renderPage()
    await screen.findByRole('heading', { name: 'Game of Thrones' })

    expect(screen.queryByRole('heading', { name: 'Where to watch' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'JustWatch' })).not.toBeInTheDocument()
  })
})

describe('ShowDetailPage "More Like This" (#363)', () => {
  it('does not fetch recommendations until the tab is opened, then renders them', async () => {
    mockApi.getRecommendations.mockResolvedValue([houseOfDragon, rings])
    renderPage()

    // The show lands but the recommendations are not fetched yet — lazy.
    await screen.findByRole('heading', { name: 'Game of Thrones' })
    expect(mockApi.getRecommendations).not.toHaveBeenCalled()
    expect(screen.queryByText('House of the Dragon')).not.toBeInTheDocument()

    fireEvent.click(await screen.findByRole('tab', { name: 'More Like This' }))

    expect(await screen.findByText('House of the Dragon')).toBeInTheDocument()
    expect(screen.getByText('The Rings of Power')).toBeInTheDocument()
    expect(mockApi.getRecommendations).toHaveBeenCalledWith('TV', '1399')
  })

  it('shows an empty-state message when there are no recommendations', async () => {
    mockApi.getRecommendations.mockResolvedValue([])
    renderPage()
    await screen.findByRole('heading', { name: 'Game of Thrones' })

    fireEvent.click(await screen.findByRole('tab', { name: 'More Like This' }))

    expect(await screen.findByText('No similar titles to show.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add to watchlist' })).not.toBeInTheDocument()
  })

  it('resolves then adds a recommendation, and the add survives reconcile', async () => {
    mockApi.getRecommendations.mockResolvedValue([houseOfDragon])
    mockApi.findOrCreateTitle.mockResolvedValue(42)
    mockApi.addToWatchlist.mockResolvedValue({ id: 9, status: 'WANT_TO_WATCH' })
    renderPage()
    await screen.findByRole('heading', { name: 'Game of Thrones' })

    fireEvent.click(await screen.findByRole('tab', { name: 'More Like This' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Add to watchlist' }))

    await waitFor(() => expect(mockApi.findOrCreateTitle).toHaveBeenCalledWith(houseOfDragon))
    expect(mockApi.addToWatchlist).toHaveBeenCalledWith(1, 42, 'WANT_TO_WATCH')
    await screen.findByRole('button', { name: /^Status: Want to Watch/ })
  })
})

describe('ShowDetailPage January 1 release (#437)', () => {
  // Any zone west of UTC shows the bug; without it this passes on a UTC machine.
  beforeEach(() => vi.stubEnv('TZ', 'America/Denver'))
  afterEach(() => vi.unstubAllEnvs())

  it('renders the year in the release date', async () => {
    mockApi.getTitleDetail.mockResolvedValue({ ...detail, releaseDate: '2011-01-01' })
    renderPage()

    // The heading can paint from the entry before the detail call lands.
    expect(await screen.findByText('2011')).toBeInTheDocument()
  })
})

describe('ShowDetailPage status control (#442)', () => {
  const chip = (label: string) => screen.queryByRole('button', { name: `Status: ${label}. Tap to change.` })
  const findChip = (label: string) => screen.findByRole('button', { name: `Status: ${label}. Tap to change.` })
  const ERROR = 'Failed to update status. Try again.'

  async function pick(from: string, to: string) {
    fireEvent.click(await findChip(from))
    fireEvent.click(screen.getByRole('button', { name: to }))
  }

  beforeEach(() => {
    mockApi.updateWatchlistEntry.mockImplementation(
      async (_wl: number, _id: number, status: WatchlistEntryResponse['status']) => ({ ...entry, status }),
    )
  })

  it('shows the current status and opens the picker', async () => {
    renderPage()

    fireEvent.click(await findChip('Watching'))

    expect(screen.getByRole('button', { name: '✓ Watching' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Want to Watch' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Watched' })).toBeInTheDocument()
  })

  it('updates at once and stays disabled until the change is saved', async () => {
    let save!: () => void
    mockApi.updateWatchlistEntry.mockReturnValue(
      new Promise(resolve => { save = () => resolve({ ...entry, status: 'WATCHED' }) }),
    )
    renderPage()

    await pick('Watching', 'Watched')

    expect(chip('Watched')).toBeDisabled()
    expect(mockApi.updateWatchlistEntry).toHaveBeenCalledWith(1, 10, 'WATCHED')

    save()
    await waitFor(() => expect(chip('Watched')).toBeEnabled())
  })

  it('sends nothing when the current status is picked again', async () => {
    renderPage()

    await pick('Watching', '✓ Watching')

    expect(chip('Watching')).toBeEnabled()
    expect(mockApi.updateWatchlistEntry).not.toHaveBeenCalled()
  })

  it('reverts and shows an error when the change fails, then clears it on the next try', async () => {
    mockApi.updateWatchlistEntry.mockRejectedValueOnce(new Error('network down'))
    renderPage()

    await pick('Watching', 'Watched')

    expect(await screen.findByText(ERROR)).toBeInTheDocument()
    expect(chip('Watching')).toBeEnabled()

    await pick('Watching', 'Watched')

    expect(screen.queryByText(ERROR)).not.toBeInTheDocument()
    await waitFor(() => expect(chip('Watched')).toBeEnabled())
  })

  it('shows a viewer the status without a button', async () => {
    mockApi.getWatchlists.mockResolvedValue([
      { ...watchlist, type: 'SHARED', members: [{ ...watchlist.members[0], role: 'VIEWER' }] },
    ])
    renderPage()

    expect(await screen.findByText('Watching')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Status:/ })).not.toBeInTheDocument()
  })

  // Three loading effects depend on `entry`; writing the new status into it
  // would refetch all of them and send the season selector back to its default.
  it('keeps the selected season and reloads nothing after a change', async () => {
    mockApi.getSeasons.mockResolvedValue([1, 2].map(n => ({
      seasonNumber: n, name: `Season ${n}`, episodeCount: 10, posterUrl: null, airDate: null,
    })))
    renderPage()
    const select = await screen.findByRole('combobox', { name: 'Select season' })
    fireEvent.change(select, { target: { value: '2' } })
    await waitFor(() => expect(mockApi.getSeasonDetail).toHaveBeenCalledWith(7, 2))

    await pick('Watching', 'Watched')
    await waitFor(() => expect(chip('Watched')).toBeEnabled())

    expect(screen.getByRole('combobox', { name: 'Select season' })).toHaveValue('2')
    expect(mockApi.getSeasons).toHaveBeenCalledTimes(1)
    expect(mockApi.getTitleDetail).toHaveBeenCalledTimes(1)
  })
})

describe('ShowDetailPage dismissing the status options (#445)', () => {
  const findChip = () => screen.findByRole('button', { name: 'Status: Watching. Tap to change.' })
  const option = () => screen.queryByRole('button', { name: 'Want to Watch' })

  it.each([
    ['tapping outside', () => fireEvent.click(screen.getByTestId('status-picker-backdrop'))],
    ['pressing Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
  ])('collapses to the unchanged status on %s', async (_how, dismiss) => {
    renderPage()
    fireEvent.click(await findChip())
    expect(option()).toBeInTheDocument()

    dismiss()

    expect(await findChip()).toBeEnabled()
    expect(option()).not.toBeInTheDocument()
    expect(mockApi.updateWatchlistEntry).not.toHaveBeenCalled()
  })
})

describe('ShowDetailPage season controls and undo (#448)', () => {
  const AIRED = '2020-01-01'
  const UNAIRED = '2999-01-01'
  const WATCHED_AT = '2026-02-03T04:05:06Z'

  const episode = (episodeNumber: number, airDate: string): EpisodeDetail => ({
    episodeNumber, name: `Episode ${episodeNumber}`, overview: null, airDate, stillUrl: null, runtimeMinutes: null,
  })
  const watchedRow = (seasonNumber: number, episodeNumber: number): EpisodeProgress => ({
    id: seasonNumber * 100 + episodeNumber, watchlistEntryId: 10, seasonNumber, episodeNumber, watched: true, watchedAt: WATCHED_AT,
  })

  const markAll = () => screen.queryByRole('button', { name: 'Mark all watched' })
  const unmarkAll = () => screen.queryByRole('button', { name: 'Mark all unwatched' })
  const undo = () => screen.queryByRole('button', { name: 'Undo' })
  const isWatched = (n: number) => episodeRow(n).getAttribute('aria-checked') === 'true'

  // Season 1 has three episodes by default, season 2 has two watched ones
  async function renderSeason(watched: number[], airDates = [AIRED, AIRED, AIRED]) {
    const rows = [...watched.map(n => watchedRow(1, n)), watchedRow(2, 1), watchedRow(2, 2)]
    mockApi.getSeasons.mockResolvedValue([1, 2].map(n => ({
      seasonNumber: n, name: `Season ${n}`, episodeCount: n === 1 ? airDates.length : 2, posterUrl: null, airDate: null,
    })))
    mockApi.getSeasonDetail.mockImplementation(async (_title: number, season: number) => ({
      seasonNumber: season,
      name: `Season ${season}`,
      overview: null,
      posterUrl: null,
      episodes: season === 1 ? airDates.map((d, i) => episode(i + 1, d)) : [episode(1, AIRED), episode(2, AIRED)],
    }))
    mockApi.getEpisodeProgress.mockImplementation(async (_wl: number, _id: number, season?: number) =>
      rows.filter(r => season == null || r.seasonNumber === season))
    const view = renderPage()
    // Entry, seasons and episodes load one after the other
    for (let i = 0; i < 4; i++) await act(async () => {})
    expect(screen.getByText('1. Episode 1')).toBeInTheDocument()
    return view
  }

  beforeEach(() => {
    vi.useFakeTimers()
    mockApi.bulkMarkSeason.mockResolvedValue(undefined)
  })
  afterEach(() => { vi.useRealTimers() })

  it.each([
    ['nothing is watched', [], [AIRED, AIRED, AIRED], true, false],
    ['some are watched', [1], [AIRED, AIRED, AIRED], true, true],
    ['all are watched', [1, 2, 3], [AIRED, AIRED, AIRED], false, true],
    ['every aired episode is watched', [1, 2], [AIRED, AIRED, UNAIRED], false, true],
    ['nothing has aired', [], [UNAIRED, UNAIRED, UNAIRED], false, false],
  ])('shows only the controls that apply when %s', async (_name, watched, airDates, canMark, canUnmark) => {
    await renderSeason(watched, airDates)

    expect(markAll() != null).toBe(canMark)
    expect(unmarkAll() != null).toBe(canUnmark)
  })

  it('clears the season on screen and offers Undo without saving yet', async () => {
    await renderSeason([1, 3])
    expect(screen.getByText('4 / 5 episodes (80%)')).toBeInTheDocument()

    fireEvent.click(unmarkAll()!)

    expect([1, 2, 3].map(isWatched)).toEqual([false, false, false])
    expect(screen.getByText('0 / 3 watched')).toBeInTheDocument()
    expect(screen.getByText('2 / 5 episodes (40%)')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Marked Season 1 unwatched')
    expect(mockApi.bulkMarkSeason).not.toHaveBeenCalled()
  })

  it('restores exactly the episodes that were watched, sending nothing', async () => {
    await renderSeason([1, 3])
    fireEvent.click(unmarkAll()!)

    fireEvent.click(undo()!)
    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS * 2))

    expect([1, 2, 3].map(isWatched)).toEqual([true, false, true])
    expect(screen.getByText('4 / 5 episodes (80%)')).toBeInTheDocument()
    expect(mockApi.bulkMarkSeason).not.toHaveBeenCalled()
    expect(mockApi.toggleEpisode).not.toHaveBeenCalled()
  })

  it('saves once the undo window closes and stays cleared', async () => {
    await renderSeason([1, 3])
    fireEvent.click(unmarkAll()!)

    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS))

    expect(mockApi.bulkMarkSeason).toHaveBeenCalledExactlyOnceWith(1, 10, 1, false, [1, 2, 3])
    expect([1, 2, 3].map(isWatched)).toEqual([false, false, false])
    expect(markAll()).toBeEnabled()
    expect(undo()).not.toBeInTheDocument()
  })

  it('restores the episodes and shows an error when saving fails', async () => {
    mockApi.bulkMarkSeason.mockRejectedValue(new Error('network down'))
    await renderSeason([1, 3])
    fireEvent.click(unmarkAll()!)

    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS))

    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t mark Season 1 unwatched')
    expect([1, 2, 3].map(isWatched)).toEqual([true, false, true])
  })

  it('saves when leaving the page', async () => {
    const { unmount } = await renderSeason([1, 3])
    fireEvent.click(unmarkAll()!)

    unmount()

    expect(mockApi.bulkMarkSeason).toHaveBeenCalledExactlyOnceWith(1, 10, 1, false, [1, 2, 3])
  })

  it('saves the right season when changing season, leaving the new one alone', async () => {
    await renderSeason([1, 3])
    fireEvent.click(unmarkAll()!)

    fireEvent.change(screen.getByRole('combobox', { name: 'Select season' }), { target: { value: '2' } })
    await act(async () => {})
    await act(async () => {})

    expect(mockApi.bulkMarkSeason).toHaveBeenCalledExactlyOnceWith(1, 10, 1, false, [1, 2, 3])
    expect(undo()).not.toBeInTheDocument()
    expect([1, 2].map(isWatched)).toEqual([true, true])
    expect(screen.getByText('2 / 5 episodes (40%)')).toBeInTheDocument()
  })

  it('keeps a second season cleared when saving the first finishes', async () => {
    let save!: () => void
    mockApi.bulkMarkSeason.mockReturnValue(new Promise<void>(resolve => { save = resolve }))
    await renderSeason([1, 3])
    fireEvent.click(unmarkAll()!)
    fireEvent.change(screen.getByRole('combobox', { name: 'Select season' }), { target: { value: '2' } })
    await act(async () => {})
    await act(async () => {})
    fireEvent.click(unmarkAll()!)

    await act(async () => save())

    expect([1, 2].map(isWatched)).toEqual([false, false])
    expect(undo()).toBeInTheDocument()
  })

  // The server flips whatever it has, so a tick sent before the clear would
  // unwatch the episode instead.
  it('saves the clear before ticking an episode', async () => {
    let save!: () => void
    mockApi.bulkMarkSeason.mockReturnValue(new Promise<void>(resolve => { save = resolve }))
    mockApi.toggleEpisode.mockResolvedValue(watchedRow(1, 1))
    await renderSeason([1, 3])
    fireEvent.click(unmarkAll()!)

    await act(async () => {
      fireEvent.click(episodeRow(1))
    })
    expect(mockApi.bulkMarkSeason).toHaveBeenCalledTimes(1)
    expect(mockApi.toggleEpisode).not.toHaveBeenCalled()

    await act(async () => save())
    expect(mockApi.toggleEpisode).toHaveBeenCalledExactlyOnceWith(1, 10, 1, 1)
    expect([1, 2, 3].map(isWatched)).toEqual([true, false, false])
  })

  it('drops the tick when the clear before it fails', async () => {
    mockApi.bulkMarkSeason.mockRejectedValue(new Error('network down'))
    await renderSeason([1, 3])
    fireEvent.click(unmarkAll()!)

    await act(async () => {
      fireEvent.click(episodeRow(1))
    })

    expect(mockApi.toggleEpisode).not.toHaveBeenCalled()
    expect([1, 2, 3].map(isWatched)).toEqual([true, false, true])
    expect(screen.getByRole('alert')).toBeInTheDocument()
  })

  // It can land where "Mark all unwatched" just was, so a double tap would
  // otherwise replace every original watched date.
  it('disables "Mark all watched" while Undo is showing', async () => {
    await renderSeason([1, 2, 3])

    fireEvent.click(unmarkAll()!)
    expect(markAll()).toBeDisabled()

    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS))
    expect(markAll()).toBeEnabled()
  })
})

describe('ShowDetailPage role check (#449)', () => {
  // List 1 is selected (it's the default); the page is opened with ?wl=2.
  function renderSharedList(selectedRole: MemberRole, sharedRole: MemberRole) {
    const member = watchlist.members[0]
    mockApi.getWatchlists.mockResolvedValue([
      { ...watchlist, members: [{ ...member, role: selectedRole }] },
      { ...watchlist, id: 2, name: 'Family', type: 'SHARED', isDefault: false, members: [{ ...member, role: sharedRole }] },
    ])
    render(
      <MemoryRouter initialEntries={['/library/10?wl=2']}>
        <WatchlistProvider>
          <Routes>
            <Route path="/library/:entryId" element={<ShowDetailPage />} />
          </Routes>
        </WatchlistProvider>
      </MemoryRouter>,
    )
  }

  it('is read-only when the ?wl= list is view-only, whatever the selected list allows', async () => {
    renderSharedList('OWNER', 'VIEWER')

    expect(await screen.findByText('Watching')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('button', { name: /^Status:/ })).not.toBeInTheDocument())
  })

  it('is editable when the ?wl= list is, whatever the selected list allows', async () => {
    renderSharedList('VIEWER', 'EDITOR')

    expect(await screen.findByRole('button', { name: /^Status: Watching/ })).toBeEnabled()
  })

  it('tells a viewer why, and gives read-only "More Like This" cards', async () => {
    mockApi.getRecommendations.mockResolvedValue([houseOfDragon])
    renderSharedList('OWNER', 'VIEWER')

    expect(await screen.findByText('You can only view this list.')).toBeInTheDocument()
    fireEvent.click(await screen.findByRole('tab', { name: 'More Like This' }))

    expect(await screen.findByText('House of the Dragon')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add to watchlist' })).not.toBeInTheDocument()
  })

  it('shows an editor no note', async () => {
    renderSharedList('VIEWER', 'EDITOR')

    await screen.findByRole('button', { name: /^Status: Watching/ })
    expect(screen.queryByText(/You can only view this list/)).not.toBeInTheDocument()
  })
})

describe('ShowDetailPage up next (#455)', () => {
  // A small stand-in for the server: one season of four, "next" is after the furthest watched
  let watched: Set<number>
  let role: MemberRole
  const row = (episodeNumber: number): EpisodeProgress => ({
    id: episodeNumber, watchlistEntryId: 10, seasonNumber: 1, episodeNumber, watched: watched.has(episodeNumber), watchedAt: null,
  })
  const serverEntry = (): WatchlistEntryResponse => {
    const last = Math.max(...watched)
    if (watched.size === 0) return entry
    const next = last < 4 ? last + 1 : null
    return {
      ...entry,
      episodeProgress: {
        watchedCount: watched.size, lastWatchedSeason: 1, lastWatchedEpisode: last, lastWatchedAt: null,
        nextSeason: next && 1, nextEpisode: next, nextEpisodeName: next ? `Episode ${next}` : null,
        nextAirDate: next ? '2020-01-01' : null, nextRuntimeMinutes: null, showStatus: null,
      },
    }
  }

  const markNext = (n: number) => screen.queryByRole('button', { name: `Mark watched: Game of Thrones S1E${n}` })
  const isWatched = (n: number) => episodeRow(n).getAttribute('aria-checked') === 'true'
  const click = (el: HTMLElement) => act(async () => { fireEvent.click(el) })

  async function renderShow(...initiallyWatched: number[]) {
    watched = new Set(initiallyWatched)
    renderPage()
    for (let i = 0; i < 6; i++) await act(async () => {})
  }

  beforeEach(() => {
    vi.useFakeTimers()
    role = 'OWNER'
    mockApi.getWatchlists.mockImplementation(async () => [
      { ...watchlist, members: [{ ...watchlist.members[0], role }] },
    ])
    mockApi.getWatchlistEntries.mockImplementation(async () => [serverEntry()])
    mockApi.getWatchlistEntry.mockImplementation(async () => serverEntry())
    mockApi.getSeasons.mockResolvedValue([
      { seasonNumber: 1, name: 'Season 1', episodeCount: 4, posterUrl: null, airDate: null },
    ])
    mockApi.getSeasonDetail.mockResolvedValue({
      seasonNumber: 1, name: 'Season 1', overview: null, posterUrl: null,
      episodes: [1, 2, 3, 4].map(n => ({
        episodeNumber: n, name: `Episode ${n}`, overview: null, airDate: '2020-01-01', stillUrl: null, runtimeMinutes: null,
      })),
    })
    mockApi.getEpisodeProgress.mockImplementation(async () => [...watched].map(row))
    mockApi.bulkMarkSeason.mockImplementation(async (_wl, _id, _season, value: boolean, numbers: number[]) => {
      if (value) numbers.forEach(n => watched.add(n))
      else watched.clear()
    })
    mockApi.toggleEpisode.mockImplementation(async (_wl, _id, _season, n: number) => {
      if (!watched.delete(n)) watched.add(n)
      return row(n)
    })
  })
  afterEach(() => { vi.useRealTimers() })

  it('updates the episode list and progress bar after marking and after Undo', async () => {
    await renderShow(1)
    expect(screen.getByText('1 / 4 episodes (25%)')).toBeInTheDocument()

    await click(markNext(2)!)
    expect(isWatched(2)).toBe(true)
    expect(screen.getByText('2 / 4 episodes (50%)')).toBeInTheDocument()
    expect(markNext(3)).toBeInTheDocument()

    await click(screen.getByRole('button', { name: 'Undo' }))
    expect(isWatched(2)).toBe(false)
    expect(screen.getByText('1 / 4 episodes (25%)')).toBeInTheDocument()
    expect(markNext(2)).toBeInTheDocument()
    // Nothing on the page was loaded again
    expect(mockApi.getSeasons).toHaveBeenCalledTimes(1)
  })

  it('says the viewer is caught up after the last episode', async () => {
    await renderShow(1, 2, 3)

    await click(markNext(4)!)

    expect(screen.getByText('All caught up')).toBeInTheDocument()
  })

  it('starts a show from its first episode without loading the seasons twice', async () => {
    await renderShow()

    await click(markNext(1)!)

    expect(markNext(2)).toBeInTheDocument()
    expect(mockApi.getSeasons).toHaveBeenCalledTimes(1)
  })

  it('follows changes made in the episode list', async () => {
    await renderShow(1)

    await click(episodeRow(2))
    expect(markNext(3)).toBeInTheDocument()

    await click(screen.getByRole('button', { name: 'Mark all watched' }))
    expect(screen.getByText('All caught up')).toBeInTheDocument()
  })

  // Undo is a toggle, so it would mark an episode that was unticked by hand.
  it('withdraws Undo when the list is changed by hand', async () => {
    await renderShow(1)
    await click(markNext(2)!)

    await click(episodeRow(2))

    expect(isWatched(2)).toBe(false)
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('withdraws Undo when the whole season is marked', async () => {
    await renderShow(1)
    await click(markNext(2)!)

    await click(screen.getByRole('button', { name: 'Mark all watched' }))

    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('saves a held "Mark all unwatched" before marking', async () => {
    await renderShow(1, 2)
    await click(screen.getByRole('button', { name: 'Mark all unwatched' }))

    await click(markNext(3)!)

    expect(mockApi.bulkMarkSeason.mock.calls.map(c => c[3])).toEqual([false, true])
    expect([1, 2, 3].map(isWatched)).toEqual([false, false, true])
  })

  it('goes back to the first episode once a cleared season is saved', async () => {
    await renderShow(1, 2)
    await click(screen.getByRole('button', { name: 'Mark all unwatched' }))

    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS))

    expect(markNext(1)).toBeInTheDocument()
  })

  // Both would write the same episode, and the checkbox is a toggle.
  it('locks the list while saving, and the button while a tick is saving', async () => {
    await renderShow(1)
    let finish!: () => void
    mockApi.bulkMarkSeason.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
    await click(markNext(2)!)
    expect(episodeRow(2)).toHaveAttribute('aria-disabled', 'true')
    await click(episodeRow(2))
    expect(mockApi.toggleEpisode).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Mark all watched' })).toBeDisabled()
    watched.add(2)
    await act(async () => finish())
    expect(episodeRow(2)).not.toHaveAttribute('aria-disabled', 'true')

    await act(() => vi.advanceTimersByTimeAsync(1000))
    mockApi.toggleEpisode.mockReturnValueOnce(new Promise(() => {}))
    await click(episodeRow(3))
    expect(markNext(3)).toBeDisabled()
  })

  it('shows a viewer the next episode without a button', async () => {
    role = 'VIEWER'
    await renderShow(1)

    expect(screen.getByText('S1E2 · Episode 2')).toBeInTheDocument()
    expect(markNext(2)).toBeNull()
  })
})

describe('ShowDetailPage episodes first (#457)', () => {
  const AIRED = '2020-01-01'
  const UNAIRED = '2999-01-01'
  let role: MemberRole
  let watched: Set<number>
  let airDates: string[]

  const row = (seasonNumber: number, episodeNumber: number): EpisodeProgress => ({
    id: episodeNumber, watchlistEntryId: 10, seasonNumber, episodeNumber, watched: watched.has(episodeNumber), watchedAt: null,
  })
  const shown = () => screen.getAllByText(/^\d+\. Episode \d+$/).map(el => parseInt(el.textContent!))
  const click = (el: HTMLElement) => act(async () => { fireEvent.click(el) })
  const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => {}) }

  /** Season 1 has the given episodes watched; season 2 has the same number, none watched. */
  async function renderShow(
    { count = 3, seen = [], entry: overrides = {} }:
    { count?: number; seen?: number[]; entry?: Partial<WatchlistEntryResponse> } = {},
  ) {
    watched = new Set(seen)
    if (airDates.length === 0) airDates = Array.from({ length: count }, () => AIRED)
    mockApi.getWatchlistEntries.mockResolvedValue([{ ...entry, ...overrides }])
    mockApi.getSeasons.mockResolvedValue([1, 2].map(n => ({
      seasonNumber: n, name: `Season ${n}`, episodeCount: count, posterUrl: null, airDate: null,
    })))
    const view = renderPage()
    await settle()
    return view
  }

  beforeEach(() => {
    role = 'OWNER'
    airDates = []
    mockApi.getWatchlists.mockImplementation(async () => [
      { ...watchlist, members: [{ ...watchlist.members[0], role }] },
    ])
    mockApi.getTitleDetail.mockResolvedValue({ ...detail, watchProviders: providers, trailerUrl: 'https://example.com/t' })
    mockApi.getSeasonDetail.mockImplementation(async (_title: number, season: number) => ({
      seasonNumber: season, name: `Season ${season}`, overview: null, posterUrl: null,
      episodes: airDates.map((airDate, i) => ({
        episodeNumber: i + 1, name: `Episode ${i + 1}`, overview: null, airDate, stillUrl: null, runtimeMinutes: null,
      })),
    }))
    mockApi.getEpisodeProgress.mockImplementation(async (_wl, _id, season = 1) =>
      season === 1 ? [...watched].map(n => row(1, n)) : [])
    mockApi.toggleEpisode.mockImplementation(async (_wl, _id, season: number, n: number) => {
      if (!watched.delete(n)) watched.add(n)
      return row(season, n)
    })
  })

  describe('order', () => {
    /** The page's sections, top to bottom. */
    function order() {
      const sections: [string, HTMLElement][] = [
        ['episodes', screen.getByRole('combobox', { name: 'Select season' })],
        ['overview', screen.getByRole('tab', { name: 'Overview' })],
        ['where to watch', screen.getByRole('heading', { name: 'Where to watch' })],
      ]
      return sections
        .sort(([, a], [, b]) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
        .map(([name]) => name)
    }
    const EPISODES_FIRST = ['episodes', 'overview', 'where to watch']
    const DETAILS_FIRST = ['overview', 'where to watch', 'episodes']
    const started = {
      watchedCount: 1, lastWatchedSeason: 1, lastWatchedEpisode: 1, lastWatchedAt: null, nextSeason: 1, nextEpisode: 2,
      nextEpisodeName: 'Episode 2', nextAirDate: AIRED, nextRuntimeMinutes: null, showStatus: null,
    }

    it.each([
      ['Watching', { status: 'WATCHING' as const }],
      ['Watched', { status: 'WATCHED' as const }],
      ['Want to Watch but already started', { status: 'WANT_TO_WATCH' as const, episodeProgress: started }],
    ])('puts episodes before the details for a show that is %s', async (_name, overrides) => {
      await renderShow({ entry: overrides })

      expect(order()).toEqual(EPISODES_FIRST)
    })

    it('puts the details first for an unstarted Want to Watch show', async () => {
      await renderShow({ entry: { status: 'WANT_TO_WATCH' } })

      expect(order()).toEqual(DETAILS_FIRST)
    })

    it('keeps the order it opened with after an episode is ticked and the status changes', async () => {
      await renderShow({ entry: { status: 'WANT_TO_WATCH' } })

      await click(episodeRow(1))
      await click(screen.getByRole('button', { name: /^Status: Want to Watch/ }))
      await click(screen.getByRole('button', { name: 'Watching' }))

      expect(screen.getByRole('button', { name: /^Status: Watching/ })).toBeInTheDocument()
      expect(order()).toEqual(DETAILS_FIRST)
    })
  })

  it('shows the genres and trailer with the overview, not in the header', async () => {
    await renderShow()

    const overview = screen.getByRole('tab', { name: 'Overview' }).closest('section')!
    expect(within(overview).getByText('Drama')).toBeInTheDocument()
    expect(within(overview).getByRole('link', { name: /Watch trailer/ })).toHaveAttribute('href', 'https://example.com/t')
    expect(screen.getAllByText('Drama')).toHaveLength(1)
    expect(screen.getAllByRole('link', { name: /Watch trailer/ })).toHaveLength(1)
  })

  describe('rows', () => {
    it.each([
      ['name', '2. Episode 2'],
      ['date', 'Jan 2, 2020'],
    ])('toggles an episode when its %s is tapped', async (_what, text) => {
      airDates = [AIRED, '2020-01-02', AIRED]
      await renderShow()

      await click(screen.getByText(text))
      expect(mockApi.toggleEpisode).toHaveBeenCalledExactlyOnceWith(1, 10, 1, 2)
      expect(episodeRow(2)).toBeChecked()

      await click(screen.getByText(text))
      expect(episodeRow(2)).not.toBeChecked()
    })

    it('makes each row one control, named by its episode and with its state', async () => {
      // Nothing before an unwatched episode, so no row has the extra "up to here" button (#458)
      const { container } = await renderShow({ seen: [1, 2] })

      expect(screen.getAllByRole('checkbox')).toHaveLength(3)
      expect(screen.getByRole('checkbox', { name: '1. Episode 1 Jan 1, 2020' })).toBeChecked()
      expect(screen.getByRole('checkbox', { name: '3. Episode 3 Jan 1, 2020' })).not.toBeChecked()
      const list = container.querySelector('.episode-list')!
      expect(list.querySelectorAll('button, input, a, [tabindex]')).toHaveLength(3)
    })

    it('ignores taps on an unaired episode', async () => {
      airDates = [AIRED, UNAIRED]
      await renderShow({ count: 2 })

      await click(screen.getByText('2. Episode 2'))

      expect(mockApi.toggleEpisode).not.toHaveBeenCalled()
      expect(episodeRow(2)).toBeDisabled()
      expect(episodeRow(2)).toHaveAccessibleDescription('Not aired yet')
    })

    it('still lets an unaired episode be unmarked', async () => {
      airDates = [AIRED, UNAIRED]
      await renderShow({ count: 2, seen: [2] })

      await click(screen.getByText('2. Episode 2'))

      expect(episodeRow(2)).not.toBeChecked()
    })

    it("ignores taps on a viewer's rows but still shows what is watched", async () => {
      role = 'VIEWER'
      await renderShow({ seen: [1] })

      await click(screen.getByText('1. Episode 1'))
      await click(screen.getByText('2. Episode 2'))

      expect(mockApi.toggleEpisode).not.toHaveBeenCalled()
      expect(episodeRow(1)).toBeChecked()
      expect(episodeRow(1)).toBeDisabled()
    })

    // A disabled control loses keyboard focus, sending the user back to the top of the page.
    it('keeps focus while saving, and ignores a second press', async () => {
      await renderShow()
      let save!: () => void
      mockApi.toggleEpisode.mockReturnValueOnce(new Promise(resolve => {
        save = () => { watched.add(2); resolve(row(1, 2)) }
      }))
      episodeRow(2).focus()

      await click(episodeRow(2))
      expect(episodeRow(2)).toHaveAttribute('aria-disabled', 'true')
      expect(episodeRow(2)).toBeEnabled()
      await click(episodeRow(2))
      expect(mockApi.toggleEpisode).toHaveBeenCalledTimes(1)

      await act(async () => save())
      expect(episodeRow(2)).toHaveFocus()
      expect(episodeRow(2)).toBeChecked()
      expect(episodeRow(2)).not.toHaveAttribute('aria-disabled', 'true')
    })
  })

  describe('long seasons', () => {
    const showAll = () => screen.queryByRole('button', { name: /^Show all \d+ episodes$/ })
    const upTo = (n: number) => Array.from({ length: n }, (_, i) => i + 1)

    it('shows a season of 8 in full', async () => {
      await renderShow({ count: 8, seen: [1, 2, 3, 4] })

      expect(shown()).toEqual(upTo(8))
      expect(showAll()).toBeNull()
    })

    it('shows the episodes around the next one, and the rest on request', async () => {
      await renderShow({ count: 22, seen: upTo(9) })
      expect(shown()).toEqual([9, 10, 11, 12, 13, 14])
      // The counts and the bulk buttons still cover the whole season
      expect(screen.getByText('9 / 22 watched')).toBeInTheDocument()

      await click(screen.getByRole('button', { name: 'Show all 22 episodes' }))

      expect(shown()).toEqual(upTo(22))
      expect(showAll()).toBeNull()
      // The button is gone, so focus moves to the list instead of being lost
      expect(screen.getByRole('group', { name: 'Season 1 episodes' })).toHaveFocus()
    })

    it('keeps the rows in place while ticking, and the next episode in view', async () => {
      await renderShow({ count: 22, seen: upTo(9) })

      for (const n of [10, 11, 12, 13]) await click(episodeRow(n))
      expect(shown()).toEqual([9, 10, 11, 12, 13, 14])

      await click(episodeRow(14))
      expect(shown()).toEqual([9, 10, 11, 12, 13, 14, 15])
    })

    it('collapses again after changing season', async () => {
      await renderShow({ count: 22, seen: upTo(9) })
      await click(showAll()!)
      const select = screen.getByRole('combobox', { name: 'Select season' })

      fireEvent.change(select, { target: { value: '2' } })
      await settle()
      expect(shown()).toEqual(upTo(6))

      fireEvent.change(select, { target: { value: '1' } })
      await settle()
      expect(shown()).toEqual([9, 10, 11, 12, 13, 14])
    })
  })

  it('puts "TV Show" in line with the year and score', async () => {
    await renderShow()

    expect(screen.getByText('TV Show').parentElement).toBe(screen.getByText('★ 8.4').parentElement)
  })

  // The list is right below the thumbs, so reloading it would be plain to see.
  it('keeps the season and reloads nothing when the show is rated', async () => {
    mockApi.rateTitle.mockResolvedValue(undefined)
    await renderShow()
    fireEvent.change(screen.getByRole('combobox', { name: 'Select season' }), { target: { value: '2' } })
    await settle()
    const loads = mockApi.getSeasonDetail.mock.calls.length

    await click(screen.getByRole('button', { name: /^Thumbs up/ }))
    await settle()

    expect(screen.getByRole('button', { name: 'Remove thumbs up' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Select season' })).toHaveValue('2')
    expect(mockApi.getSeasonDetail).toHaveBeenCalledTimes(loads)
  })
})

describe('ShowDetailPage finished shows (#459)', () => {
  // A small stand-in for the server: an ended show with one season of three
  let watched: Set<number>
  let base: WatchlistEntryResponse
  let role: MemberRole
  const row = (episodeNumber: number): EpisodeProgress => ({
    id: episodeNumber, watchlistEntryId: 10, seasonNumber: 1, episodeNumber, watched: watched.has(episodeNumber), watchedAt: null,
  })
  const serverEntry = (): WatchlistEntryResponse => {
    if (watched.size === 0) return base
    const last = Math.max(...watched)
    const next = last < 3 ? last + 1 : null
    return {
      ...base,
      episodeProgress: {
        watchedCount: watched.size, lastWatchedSeason: 1, lastWatchedEpisode: last, lastWatchedAt: null,
        nextSeason: next && 1, nextEpisode: next, nextEpisodeName: null, nextAirDate: next ? '2020-01-01' : null,
        nextRuntimeMinutes: null, showStatus: next ? null : 'Ended',
      },
    }
  }
  const OFFER = 'Finished Game of Thrones. Move to Watched?'
  const click = (el: HTMLElement) => act(async () => { fireEvent.click(el) })
  const statusChip = (label: string) => screen.queryByRole('button', { name: `Status: ${label}. Tap to change.` })
  const tick = (n: number) => click(episodeRow(n))
  const accept = () => click(screen.getByRole('button', { name: 'Move' }))

  async function renderShow(...initiallyWatched: number[]) {
    watched = new Set(initiallyWatched)
    renderPage()
    for (let i = 0; i < 6; i++) await act(async () => {})
  }

  beforeEach(() => {
    vi.useFakeTimers()
    base = entry
    role = 'OWNER'
    mockApi.getWatchlists.mockImplementation(async () => [
      { ...watchlist, members: [{ ...watchlist.members[0], role }] },
    ])
    mockApi.getWatchlistEntries.mockImplementation(async () => [serverEntry()])
    mockApi.getWatchlistEntry.mockImplementation(async () => serverEntry())
    mockApi.updateWatchlistEntry.mockReset().mockResolvedValue(undefined)
    mockApi.getSeasons.mockResolvedValue([
      { seasonNumber: 1, name: 'Season 1', episodeCount: 3, posterUrl: null, airDate: null },
    ])
    mockApi.getSeasonDetail.mockResolvedValue({
      seasonNumber: 1, name: 'Season 1', overview: null, posterUrl: null,
      episodes: [1, 2, 3].map(n => ({
        episodeNumber: n, name: `Episode ${n}`, overview: null, airDate: '2020-01-01', stillUrl: null, runtimeMinutes: null,
      })),
    })
    mockApi.getEpisodeProgress.mockImplementation(async () => [...watched].map(row))
    mockApi.bulkMarkSeason.mockImplementation(async (_wl, _id, _season, value: boolean, numbers: number[]) => {
      if (value) numbers.forEach(n => watched.add(n))
      else watched.clear()
    })
    mockApi.toggleEpisode.mockImplementation(async (_wl, _id, _season, n: number) => {
      if (!watched.delete(n)) watched.add(n)
      return row(n)
    })
  })
  afterEach(() => { vi.useRealTimers() })

  it.each([
    ['a tick', [1, 2], () => tick(3)],
    ['filling the last gap', [1, 3], () => tick(2)],
    ['"Mark watched"', [1, 2], () => click(screen.getByRole('button', { name: /^Mark watched/ }))],
    ['"Mark all watched"', [1], () => click(screen.getByRole('button', { name: 'Mark all watched' }))],
  ])('offers to move the show after %s completes it', async (_how, before, finish) => {
    await renderShow(...before)
    expect(screen.queryByText(OFFER)).toBeNull()

    await finish()

    expect(screen.getByText(OFFER)).toBeInTheDocument()
  })

  it('moves it in one tap, without reloading the episodes', async () => {
    await renderShow(1, 2)
    await tick(3)
    const seasonLoads = mockApi.getSeasonDetail.mock.calls.length

    await accept()

    expect(mockApi.updateWatchlistEntry).toHaveBeenCalledExactlyOnceWith(1, 10, 'WATCHED')
    expect(statusChip('Watched')).toBeInTheDocument()
    expect(screen.queryByText(OFFER)).toBeNull()
    expect(mockApi.getSeasonDetail).toHaveBeenCalledTimes(seasonLoads)
  })

  // Undo would leave a Watched show with its finale unwatched.
  it('takes Undo away once accepted', async () => {
    await renderShow(1, 2)
    await click(screen.getByRole('button', { name: /^Mark watched/ }))
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()

    await accept()

    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    expect(watched.size).toBe(3)
  })

  it('goes back to the old status and says so when moving fails', async () => {
    mockApi.updateWatchlistEntry.mockRejectedValue(new Error('network down'))
    await renderShow(1, 2)
    await tick(3)

    await accept()

    expect(statusChip('Watching')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t move Game of Thrones to Watched. Please try again.')
  })

  it('changes nothing when ignored', async () => {
    await renderShow(1, 2)
    await tick(3)
    expect(screen.getByText(OFFER)).toBeInTheDocument()

    await act(() => vi.advanceTimersByTimeAsync(FINISHED_OFFER_MS))

    expect(screen.queryByText(OFFER)).toBeNull()
    expect(statusChip('Watching')).toBeInTheDocument()
    expect(mockApi.updateWatchlistEntry).not.toHaveBeenCalled()
  })

  it('withdraws the offer while an episode is being unticked', async () => {
    await renderShow(1, 2)
    await tick(3)
    expect(screen.getByText(OFFER)).toBeInTheDocument()
    mockApi.toggleEpisode.mockReturnValue(new Promise(() => {}))

    await tick(3)

    expect(screen.queryByText(OFFER)).toBeNull()
  })

  it('withdraws the offer when the season is marked unwatched', async () => {
    await renderShow(1, 2)
    await tick(3)
    expect(screen.getByText(OFFER)).toBeInTheDocument()

    await click(screen.getByRole('button', { name: 'Mark all unwatched' }))

    expect(screen.queryByText(OFFER)).toBeNull()
  })

  it('withdraws the offer when the status is changed by hand', async () => {
    await renderShow(1, 2)
    await tick(3)
    expect(screen.getByText(OFFER)).toBeInTheDocument()

    await click(statusChip('Watching')!)
    await click(screen.getByRole('button', { name: 'Want to Watch' }))

    expect(screen.queryByText(OFFER)).toBeNull()
  })

  it('offers nothing for a show that is already Watched', async () => {
    base = { ...entry, status: 'WATCHED' }
    await renderShow(1, 2)

    await tick(3)

    expect(screen.queryByText(OFFER)).toBeNull()
  })

  it('offers nothing when a finished show is only opened, or to a viewer', async () => {
    role = 'VIEWER'
    await renderShow(1, 2, 3)

    expect(screen.getByText('Series complete')).toBeInTheDocument()
    await tick(3)
    expect(mockApi.toggleEpisode).not.toHaveBeenCalled()
    expect(screen.queryByText(OFFER)).toBeNull()
  })
})

describe('ShowDetailPage mark watched up to here (#458)', () => {
  // A small stand-in for the server: three seasons of three, opened on season 3
  let watched: Map<string, string>
  let role: MemberRole
  let airDates: Record<string, string>
  let status: WatchlistEntryResponse['status']

  const SEEN_AT = '2026-01-01T00:00:00Z'
  const key = (s: number, e: number) => `${s}-${e}`
  const row = (s: number, e: number): EpisodeProgress => ({
    id: s * 10 + e, watchlistEntryId: 10, seasonNumber: s, episodeNumber: e,
    watched: watched.has(key(s, e)), watchedAt: watched.get(key(s, e)) ?? null,
  })
  const parse = (k: string) => k.split('-').map(Number) as [number, number]
  const order = ([s, e]: [number, number]) => s * 10 + e
  const serverEntry = (): WatchlistEntryResponse => {
    if (watched.size === 0) return { ...entry, status }
    const [s, e] = [...watched.keys()].map(parse).sort((a, b) => order(b) - order(a))[0]
    const next = e < 3 ? [s, e + 1] : s < 3 ? [s + 1, 1] : null
    return {
      ...entry,
      status,
      episodeProgress: {
        watchedCount: watched.size, lastWatchedSeason: s, lastWatchedEpisode: e, lastWatchedAt: null,
        nextSeason: next && next[0], nextEpisode: next && next[1], nextEpisodeName: null,
        nextAirDate: next ? '2020-01-01' : null, nextRuntimeMinutes: null, showStatus: next ? null : 'Ended',
      },
    }
  }

  const click = (el: HTMLElement) => act(async () => { fireEvent.click(el) })
  const settle = async () => { for (let i = 0; i < 6; i++) await act(async () => {}) }
  const upTo = (code: string) => screen.queryByRole('button', { name: `Mark watched up to ${code}` })
  const confirm = (label: string) => screen.queryByRole('button', { name: label })
  const undo = () => screen.queryByRole('button', { name: 'Undo' })
  const isWatched = (n: number) => episodeRow(n).getAttribute('aria-checked') === 'true'
  const overall = () => screen.getByText(/episodes \(\d+%\)$/).textContent

  async function openSeason(n: number) {
    fireEvent.change(screen.getByRole('combobox', { name: 'Select season' }), { target: { value: String(n) } })
    await settle()
  }
  async function renderShow({ seen = [], season = 3 }: { seen?: string[]; season?: number } = {}) {
    watched = new Map(seen.map(k => [k, SEEN_AT]))
    renderPage()
    await settle()
    await openSeason(season)
  }
  async function open(code: string) {
    await click(upTo(code)!)
    await settle()
  }

  beforeEach(() => {
    vi.useFakeTimers()
    role = 'OWNER'
    airDates = {}
    status = 'WATCHING'
    mockApi.getWatchlists.mockImplementation(async () => [
      { ...watchlist, members: [{ ...watchlist.members[0], role }] },
    ])
    mockApi.getWatchlistEntries.mockImplementation(async () => [serverEntry()])
    mockApi.getWatchlistEntry.mockImplementation(async () => serverEntry())
    mockApi.getSeasons.mockResolvedValue([1, 2, 3].map(n => ({
      seasonNumber: n, name: `Season ${n}`, episodeCount: 3, posterUrl: null, airDate: null,
    })))
    mockApi.getSeasonDetail.mockReset().mockImplementation(async (_title: number, s: number) => ({
      seasonNumber: s, name: `Season ${s}`, overview: null, posterUrl: null,
      episodes: [1, 2, 3].map(n => ({
        episodeNumber: n, name: `Episode ${n}`, overview: null, airDate: airDates[key(s, n)] ?? '2020-01-01',
        stillUrl: null, runtimeMinutes: null,
      })),
    }))
    mockApi.getEpisodeProgress.mockImplementation(async (_wl, _id, s?: number) =>
      [...watched.keys()].map(parse).filter(([n]) => s == null || n === s).map(([n, e]) => row(n, e)))
    mockApi.bulkMarkSeason.mockReset().mockImplementation(async (_wl, _id, s: number) => {
      for (const e of [1, 2, 3]) watched.delete(key(s, e))
    })
    mockApi.toggleEpisode.mockReset().mockImplementation(async (_wl, _id, s: number, e: number) => {
      if (!watched.delete(key(s, e))) watched.set(key(s, e), 'now')
      return row(s, e)
    })
    mockApi.markEpisodes.mockReset().mockImplementation(
      async (_wl, _id, value: boolean, seasons: { seasonNumber: number; episodeNumbers: number[] }[]) => {
        const changed: EpisodeProgress[] = []
        for (const { seasonNumber, episodeNumbers } of seasons) {
          for (const e of episodeNumbers) {
            const k = key(seasonNumber, e)
            if (watched.has(k) === value) continue
            if (value) watched.set(k, 'now')
            else watched.delete(k)
            changed.push(row(seasonNumber, e))
          }
        }
        return changed
      })
  })
  afterEach(() => { vi.useRealTimers() })

  it('marks earlier seasons and this one up to the episode, in one request', async () => {
    await renderShow({ seen: ['1-1'] })
    await open('S3E2')

    expect(screen.getByRole('dialog', { name: 'Mark watched up to S3E2' })).toBeInTheDocument()
    await click(confirm('Mark 7 episodes watched')!)

    expect(mockApi.markEpisodes).toHaveBeenCalledExactlyOnceWith(1, 10, true, [
      { seasonNumber: 1, episodeNumbers: [2, 3] },
      { seasonNumber: 2, episodeNumbers: [1, 2, 3] },
      { seasonNumber: 3, episodeNumbers: [1, 2] },
    ])
    expect(screen.queryByRole('dialog')).toBeNull()
    expect([1, 2, 3].map(isWatched)).toEqual([true, true, false])
    expect(overall()).toBe('8 / 9 episodes (89%)')
    expect(screen.getByText('Marked 7 episodes watched')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Mark watched: Game of Thrones S3E3' })).toBeInTheDocument()
  })

  it('counts and sends no unaired episodes', async () => {
    airDates = { '2-3': '2999-01-01' }
    await renderShow({ seen: ['1-1', '1-2', '1-3', '2-1'] })
    await open('S3E1')

    await click(confirm('Mark 2 episodes watched')!)

    expect(mockApi.markEpisodes.mock.calls[0][3]).toEqual([
      { seasonNumber: 2, episodeNumbers: [2] }, { seasonNumber: 3, episodeNumbers: [1] },
    ])
  })

  it('changes nothing when the dialog is cancelled, and returns focus', async () => {
    await renderShow()
    await open('S3E2')

    await click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    expect(mockApi.markEpisodes).not.toHaveBeenCalled()
    expect(upTo('S3E2')).toHaveFocus()
  })

  // Marking takes the button away, and focus must not go with it.
  it('moves focus to the list once the button is gone', async () => {
    await renderShow()
    await open('S3E2')

    await click(confirm('Mark 8 episodes watched')!)

    expect(upTo('S3E2')).toBeNull()
    expect(screen.getByRole('group', { name: 'Season 3 episodes' })).toHaveFocus()
  })

  it('waits for the count, and offers nothing if the seasons fail to load', async () => {
    await renderShow()
    let fail!: (e: Error) => void
    mockApi.getSeasonDetail.mockReturnValueOnce(new Promise((_, reject) => { fail = reject }))
    await click(upTo('S3E2')!)

    expect(screen.getByText('Counting episodes…')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /episodes? watched$/ })).toBeNull()

    await act(async () => fail(new Error('down')))
    expect(screen.getByText('Couldn’t load the earlier episodes. Please try again.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /episodes? watched$/ })).toBeNull()
  })

  it('says so when everything turns out to be watched', async () => {
    // The season list can count more episodes than the season has
    mockApi.getSeasons.mockResolvedValue([1, 3].map(n => ({
      seasonNumber: n, name: `Season ${n}`, episodeCount: 4, posterUrl: null, airDate: null,
    })))
    await renderShow({ seen: ['1-1', '1-2', '1-3', '3-1'] })
    await open('S3E1')

    expect(screen.getByText('Everything up to here is already watched.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /episodes? watched$/ })).toBeNull()
  })

  describe('where the button shows', () => {
    it('is on every aired row with an unwatched episode before it', async () => {
      airDates = { '1-3': '2999-01-01' }
      await renderShow({ season: 1 })

      // On the first, ticking it does the same
      expect(upTo('S1E1')).toBeNull()
      expect(upTo('S1E2')).toBeInTheDocument()
      expect(upTo('S1E3')).toBeNull()

      await openSeason(2)
      expect(upTo('S2E1')).toBeInTheDocument()
    })

    it('is not needed when everything before is watched', async () => {
      await renderShow({ seen: ['1-1', '1-2', '1-3'], season: 2 })

      expect(upTo('S2E1')).toBeNull()
      expect(upTo('S2E2')).toBeInTheDocument()
    })

    it('is hidden from viewers', async () => {
      role = 'VIEWER'
      await renderShow()

      expect(episodeRow(2)).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /^Mark watched up to/ })).toBeNull()
    })
  })

  describe('undo and failure', () => {
    it('restores exactly the earlier state', async () => {
      const seen = ['1-1', '2-2', '3-1']
      await renderShow({ seen })
      const before = overall()
      await open('S3E3')
      await click(confirm('Mark 6 episodes watched')!)
      expect(watched.size).toBe(9)

      await click(undo()!)

      expect([...watched]).toEqual(seen.map(k => [k, SEEN_AT]))
      expect([1, 2, 3].map(isWatched)).toEqual([true, false, false])
      expect(overall()).toBe(before)
      expect(undo()).toBeNull()
      expect(screen.getByRole('button', { name: 'Mark watched: Game of Thrones S3E2' })).toBeInTheDocument()
    })

    // Someone else on a shared list may have marked some since the page loaded
    it('undoes only what this changed', async () => {
      await renderShow({ season: 1 })
      watched.set('1-1', SEEN_AT)
      await open('S1E2')
      await click(confirm('Mark 2 episodes watched')!)
      expect(screen.getByText('Marked 1 episode watched')).toBeInTheDocument()
      expect([1, 2].map(isWatched)).toEqual([true, true])

      await click(undo()!)

      expect([...watched.keys()]).toEqual(['1-1'])
      expect([1, 2].map(isWatched)).toEqual([true, false])
    })

    it('changes nothing and says so when saving fails', async () => {
      await renderShow({ seen: ['1-1'] })
      await open('S3E2')
      mockApi.markEpisodes.mockRejectedValueOnce(new Error('down'))

      await click(confirm('Mark 7 episodes watched')!)

      expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t mark the episodes watched. Please try again.')
      expect(overall()).toBe('1 / 9 episodes (11%)')
      expect(isWatched(1)).toBe(false)
      expect(undo()).toBeNull()
      expect(upTo('S3E2')).toBeInTheDocument()
    })

    it('keeps showing the episodes as watched when Undo fails', async () => {
      await renderShow()
      await open('S3E2')
      await click(confirm('Mark 8 episodes watched')!)
      mockApi.markEpisodes.mockRejectedValueOnce(new Error('down'))

      await click(undo()!)

      expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t undo. The episodes are still marked watched.')
      expect(overall()).toBe('8 / 9 episodes (89%)')
    })

    it('withdraws Undo when an episode is changed by hand', async () => {
      await renderShow()
      await open('S3E2')
      await click(confirm('Mark 8 episodes watched')!)

      await click(episodeRow(1))

      expect(isWatched(1)).toBe(false)
      expect(undo()).toBeNull()
    })
  })

  it('locks the other episode controls while saving', async () => {
    await renderShow({ seen: ['3-1'] })
    await open('S3E3')
    let save!: () => void
    mockApi.markEpisodes.mockReturnValueOnce(new Promise(resolve => { save = () => resolve([]) }))
    await click(confirm('Mark 8 episodes watched')!)

    await click(episodeRow(2))
    await click(upTo('S3E3')!)
    expect(mockApi.toggleEpisode).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('button', { name: 'Mark all watched' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Mark all unwatched' })).toBeDisabled()
    expect(screen.getByRole('button', { name: /^Mark watched: / })).toBeDisabled()

    await act(async () => save())
    expect(episodeRow(2)).not.toHaveAttribute('aria-disabled')
  })

  describe('with a held "Mark all unwatched"', () => {
    const calls: string[] = []
    beforeEach(() => {
      calls.length = 0
      const clear = mockApi.bulkMarkSeason.getMockImplementation()!
      const mark = mockApi.markEpisodes.getMockImplementation()!
      mockApi.bulkMarkSeason.mockImplementation(async (...args) => { calls.push('clear'); return clear(...args) })
      mockApi.markEpisodes.mockImplementation(async (...args) => { calls.push('mark'); return mark(...args) })
    })

    it('saves that first, and marks the cleared episodes again', async () => {
      await renderShow({ seen: ['3-1', '3-2'] })
      await click(screen.getByRole('button', { name: 'Mark all unwatched' }))
      await open('S3E2')

      await click(confirm('Mark 8 episodes watched')!)

      expect(calls).toEqual(['clear', 'mark'])
      expect([1, 2, 3].map(isWatched)).toEqual([true, true, false])
    })

    it('marks nothing if that fails, since the count was wrong', async () => {
      await renderShow({ seen: ['3-1', '3-2'] })
      await click(screen.getByRole('button', { name: 'Mark all unwatched' }))
      await open('S3E2')
      mockApi.bulkMarkSeason.mockRejectedValueOnce(new Error('down'))

      await click(confirm('Mark 8 episodes watched')!)

      expect(mockApi.markEpisodes).not.toHaveBeenCalled()
      expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t mark Season 3 unwatched. Please try again.')
      expect(episodeRow(1)).not.toHaveAttribute('aria-disabled')
    })
  })

  it('offers to move the show to Watched when this finishes it', async () => {
    await renderShow({ seen: ['1-1'] })
    await open('S3E3')

    await click(confirm('Mark 8 episodes watched')!)
    await settle()

    expect(screen.getByText('Finished Game of Thrones. Move to Watched?')).toBeInTheDocument()
  })
})

describe('ShowDetailPage add confirmation (#462)', () => {
  it('names and changes the list in the address, not the selected one', async () => {
    mockApi.findOrCreateTitle.mockResolvedValue(42)
    mockApi.addToWatchlist.mockResolvedValue({ id: 9, status: 'WANT_TO_WATCH' })
    mockApi.updateWatchlistEntry.mockResolvedValue(undefined)
    // List 2 is selected; the page is open on list 1 through ?wl=
    localStorage.setItem('wewatch_selected_watchlist', '2')
    mockApi.getWatchlists.mockResolvedValue([watchlist, { ...watchlist, id: 2, name: 'Family', isDefault: false }])
    mockApi.getRecommendations.mockResolvedValue([houseOfDragon])
    renderPage()
    fireEvent.click(await screen.findByRole('tab', { name: 'More Like This' }))

    fireEvent.click(await screen.findByRole('button', { name: 'Add to watchlist' }))
    expect(await screen.findByText('Added House of the Dragon to My List · Want to Watch')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Change status of House of the Dragon' })).getByRole('button', { name: 'Watching' }))

    expect(await screen.findByText('Added House of the Dragon to My List · Watching')).toBeInTheDocument()
    expect(mockApi.updateWatchlistEntry).toHaveBeenCalledExactlyOnceWith(1, 9, 'WATCHING')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})

describe('ShowDetailPage poster size (#464)', () => {
  it('uses the large desktop size', async () => {
    mockApi.getWatchlistEntries.mockResolvedValue([{ ...entry, posterUrl: 'https://image.tmdb.org/t/p/w500/got.jpg' }])
    renderPage()

    expect(await screen.findByRole('img', { name: 'Game of Thrones' })).toHaveClass('title-detail-poster')
  })
})

describe('ShowDetailPage while loading (#468)', () => {
  const never = () => new Promise<never>(() => {})
  const makeEpisode = (n: number): EpisodeDetail => ({
    episodeNumber: n, name: `Episode ${n}`, overview: null, airDate: '2011-04-17', runtimeMinutes: 50, stillUrl: null,
  } as EpisodeDetail)
  const season = (n: number, count: number) => ({
    seasonNumber: n, name: `Season ${n}`, overview: null, posterUrl: null,
    episodes: Array.from({ length: count }, (_, i) => makeEpisode(i + 1)),
  })
  const counts: Record<number, number> = { 1: 3, 2: 5, 3: 20 }
  const seasonList = Object.entries(counts).map(([n, episodeCount]) => ({
    seasonNumber: Number(n), name: `Season ${n}`, episodeCount, posterUrl: null, airDate: null,
  }))
  const rows = () => document.querySelectorAll('.placeholder-episodes .episode-row')

  beforeEach(() => {
    mockApi.getSeasons.mockResolvedValue(seasonList)
    mockApi.getSeasonDetail.mockImplementation((_: number, n: number) => Promise.resolve(season(n, counts[n])))
  })

  it('shows the page’s shapes with a working way back', () => {
    mockApi.getWatchlistEntries.mockImplementation(never)
    renderPage()

    expect(document.querySelector('.placeholder-header')).toBeInTheDocument()
    expect(rows().length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Back to Library' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Show details' })).toBeInTheDocument()
  })

  it('keeps one status from the entry to the episodes, with no empty state between', async () => {
    let entries!: (e: WatchlistEntryResponse[]) => void
    let seasons!: (s: typeof seasonList) => void
    let episodes!: (s: ReturnType<typeof season>) => void
    mockApi.getWatchlistEntries.mockReturnValue(new Promise(resolve => { entries = resolve }))
    mockApi.getSeasons.mockReturnValue(new Promise(resolve => { seasons = resolve }))
    mockApi.getSeasonDetail.mockReturnValue(new Promise(resolve => { episodes = resolve }))
    const seen: string[] = []
    const observer = new MutationObserver(() => { seen.push(document.body.textContent ?? '') })
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    renderPage()
    const status = await screen.findByText('Loading…')
    const back = screen.getByRole('button', { name: 'Back to Library' })
    back.focus()

    await act(async () => entries([entry]))
    expect(back).toHaveFocus()
    expect(screen.getByRole('heading', { name: 'Game of Thrones' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toBe(status)

    await act(async () => seasons(seasonList))
    expect(screen.getByRole('combobox', { name: 'Select season' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toBe(status)
    expect(rows()).toHaveLength(3)
    expect(document.querySelector('.placeholder.up-next')).toBeInTheDocument()

    await act(async () => episodes(season(1, 3)))
    expect(episodeRow(1)).toBeInTheDocument()
    expect(screen.queryByRole('status')).toBeNull()
    expect(document.querySelector('.placeholder')).toBeNull()
    observer.disconnect()
    expect(seen.filter(text => /No season data|No episodes found/.test(text))).toEqual([])
  })

  it.each([
    [2, 5, false],
    [3, 6, true],
  ])('holds the size of season %i while it loads', async (n, count, showAll) => {
    renderPage()
    await screen.findByRole('checkbox', { name: /^1\. / })
    mockApi.getSeasonDetail.mockImplementation(never)
    const select = screen.getByRole('combobox', { name: 'Select season' })
    select.focus()

    fireEvent.change(select, { target: { value: String(n) } })

    expect(rows()).toHaveLength(count)
    expect(document.querySelector('.placeholder-episodes .show-all-episodes-btn') !== null).toBe(showAll)
    expect(document.querySelector('.bulk-season-actions .placeholder')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(select).toHaveFocus()
  })

  it('waits for the new answer when coming back to a season before the other loads', async () => {
    renderPage()
    await screen.findByRole('checkbox', { name: /^1\. / })
    mockApi.getSeasonDetail.mockImplementation(never)
    const select = screen.getByRole('combobox', { name: 'Select season' })

    fireEvent.change(select, { target: { value: '2' } })
    fireEvent.change(select, { target: { value: '1' } })

    expect(rows()).toHaveLength(3)
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('holds the overview’s place until it loads', async () => {
    mockApi.getTitleDetail.mockImplementation(never)
    renderPage()
    await screen.findByRole('checkbox', { name: /^1\. / })
    expect(document.querySelector('.placeholder-panel')).toBeInTheDocument()
  })

  it('gives the space back when the overview fails to load', async () => {
    mockApi.getTitleDetail.mockRejectedValue(new Error('down'))
    renderPage()
    await screen.findByRole('checkbox', { name: /^1\. / })
    expect(document.querySelector('.placeholder')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('shows a grid while "More Like This" loads', async () => {
    mockApi.getRecommendations.mockImplementation(never)
    renderPage()
    fireEvent.click(await screen.findByRole('tab', { name: 'More Like This' }))
    expect(document.querySelector('.placeholder-grid')).toBeInTheDocument()
  })
})
