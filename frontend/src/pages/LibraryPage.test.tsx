import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import LibraryPage from './LibraryPage'
import { nestedInteractive } from '../test/nestedInteractive'
import { UNDO_WINDOW_MS } from '../hooks/useUndoableAction'
import { useWatchlists, WatchlistProvider } from '../contexts/WatchlistContext'
import type { ApiClient } from '../services/api'
import type { GenreCatalog, MemberRole, TitleRating, WatchlistEntryResponse, WatchlistResponse } from '../types/api'

// Mock at the service layer (#287 convention): fake ApiClient via useApi,
// fake signed-in user via useAuth, real WatchlistProvider on top.
const mockApi = {
  getWatchlists: vi.fn(),
  getWatchlistEntries: vi.fn(),
  createWatchlist: vi.fn(),
  rateTitle: vi.fn(),
  clearTitleRating: vi.fn(),
  removeFromWatchlist: vi.fn(),
  getGenres: vi.fn(),
  // The dice modal calls this on open (#359). A missing method throws synchronously inside
  // its effect and takes the whole render down, the same way an absent getGenres did in #382.
  getTonightPicks: vi.fn(),
  // The provider-badge effect (#392) calls both on mount; a missing method throws
  // synchronously the same way, same failure mode as getGenres/getTonightPicks above.
  getMe: vi.fn(),
  getWatchProviders: vi.fn(),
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

function makeEntry(
  myRating: TitleRating | null,
  overrides: Partial<WatchlistEntryResponse> = {},
): WatchlistEntryResponse {
  return {
    id: 10,
    watchlistId: 1,
    addedByUserId: 1,
    titleId: 55,
    externalId: '603',
    externalSource: 'tmdb',
    name: 'The Matrix',
    type: 'MOVIE',
    posterUrl: null,
    status: 'WATCHING', // the Library's default tab
    addedAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    startedAt: null,
    completedAt: null,
    episodeProgress: null,
    myRating,
    genreIds: [],
    providerIds: [],
    runtimeMinutes: null,
    ...overrides,
  }
}

async function renderLibrary(entry: WatchlistEntryResponse) {
  mockApi.getWatchlistEntries.mockResolvedValue([entry])
  render(
    <MemoryRouter>
      <WatchlistProvider>
        <LibraryPage />
      </WatchlistProvider>
    </MemoryRouter>,
  )
  await screen.findByText('The Matrix')
}

const thumbsUp = () => screen.getByRole('button', { name: 'Thumbs up — more like this' })
const activeThumbsUp = () => screen.getByRole('button', { name: 'Remove thumbs up' })

beforeEach(() => {
  vi.clearAllMocks()
  mockApi.getWatchlists.mockResolvedValue([watchlist])
  mockApi.rateTitle.mockResolvedValue(undefined)
  mockApi.clearTitleRating.mockResolvedValue(undefined)
  mockApi.getGenres.mockResolvedValue({ movie: [], tv: [] })
  mockApi.getTonightPicks.mockResolvedValue([])
  // No streaming services configured by default (#392) — badges hidden unless a test opts in
  mockApi.getMe.mockResolvedValue({ id: 1, email: 'user@example.com', displayName: 'Test User', watchRegion: null, watchProviderIds: null })
  mockApi.getWatchProviders.mockResolvedValue([])
})

describe('LibraryPage thumbs ratings (#273)', () => {
  it('flips the thumb optimistically and sends the rating', async () => {
    await renderLibrary(makeEntry(null))

    fireEvent.click(thumbsUp())

    // Pressed immediately, before the API call settles
    expect(activeThumbsUp()).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(mockApi.rateTitle).toHaveBeenCalledWith(55, 'UP'))
    expect(mockApi.clearTitleRating).not.toHaveBeenCalled()
  })

  it('reverts the thumb when the rating API call fails', async () => {
    mockApi.rateTitle.mockRejectedValue(new Error('network down'))
    await renderLibrary(makeEntry(null))

    fireEvent.click(thumbsUp())
    expect(activeThumbsUp()).toHaveAttribute('aria-pressed', 'true')

    await waitFor(() => expect(thumbsUp()).toHaveAttribute('aria-pressed', 'false'))
  })

  it('clears an active rating via DELETE when tapping the pressed thumb', async () => {
    await renderLibrary(makeEntry('UP'))

    fireEvent.click(activeThumbsUp())

    expect(thumbsUp()).toHaveAttribute('aria-pressed', 'false')
    await waitFor(() => expect(mockApi.clearTitleRating).toHaveBeenCalledWith(55))
    expect(mockApi.rateTitle).not.toHaveBeenCalled()
  })

  it('restores the rating when the clear API call fails', async () => {
    mockApi.clearTitleRating.mockRejectedValue(new Error('network down'))
    await renderLibrary(makeEntry('UP'))

    fireEvent.click(activeThumbsUp())
    expect(thumbsUp()).toHaveAttribute('aria-pressed', 'false')

    await waitFor(() => expect(activeThumbsUp()).toHaveAttribute('aria-pressed', 'true'))
  })
})

// ── Genre filter (#382) ─────────────────────────────────────

// "Action & Adventure" (TV 10759) is in the catalog but on no entry, so it is the guard
// that the panel offers only genres actually present in the list.
const CATALOG: GenreCatalog = {
  movie: [
    { id: 28, name: 'Action' },
    { id: 35, name: 'Comedy' },
    { id: 18, name: 'Drama' },
    { id: 10749, name: 'Romance' },
    { id: 878, name: 'Science Fiction' },
  ],
  tv: [{ id: 10759, name: 'Action & Adventure' }],
}

const GENRE_ENTRIES: WatchlistEntryResponse[] = [
  makeEntry(null, { id: 10, titleId: 55, name: 'The Matrix', genreIds: [28, 878] }),
  makeEntry(null, { id: 11, titleId: 56, name: 'Notting Hill', genreIds: [10749, 35] }),
  makeEntry(null, { id: 12, titleId: 57, name: 'Crazy Rich Asians', genreIds: [10749, 35, 18] }),
  // No genre data at all — nothing cached yet, or a genuinely empty genre_ids.
  makeEntry(null, { id: 13, titleId: 58, name: 'Top Gear', type: 'TV', genreIds: [] }),
  makeEntry(null, { id: 14, titleId: 59, name: 'Barbie', status: 'WANT_TO_WATCH', genreIds: [35, 10749] }),
  makeEntry(null, { id: 15, titleId: 60, name: 'Dune', status: 'WANT_TO_WATCH', genreIds: [878] }),
]

async function renderGenreLibrary(url = '/library') {
  mockApi.getWatchlistEntries.mockResolvedValue(GENRE_ENTRIES)
  mockApi.getGenres.mockResolvedValue(CATALOG)
  render(
    <MemoryRouter initialEntries={[url]}>
      <WatchlistProvider>
        <LibraryPage />
      </WatchlistProvider>
    </MemoryRouter>,
  )
  // The Genres trigger only renders once entries *and* the catalog have landed.
  await screen.findByRole('button', { name: /^Genres/ })
}

const genresTrigger = () => screen.getByRole('button', { name: /^Genres/ })

describe('LibraryPage genre filter (#382)', () => {
  it('shows only titles carrying every selected genre (AND, not OR)', async () => {
    await renderGenreLibrary('/library?genres=35,18')

    // Comedy AND Drama
    expect(screen.getByText('Crazy Rich Asians')).toBeInTheDocument()
    // Comedy but not Drama — an OR filter would have kept it
    expect(screen.queryByText('Notting Hill')).not.toBeInTheDocument()
    expect(screen.queryByText('The Matrix')).not.toBeInTheDocument()
  })

  it('excludes entries with no genre data while a filter is active', async () => {
    await renderGenreLibrary()
    expect(screen.getByText('Top Gear')).toBeInTheDocument()

    fireEvent.click(genresTrigger())
    fireEvent.click(screen.getByRole('checkbox', { name: 'Comedy' }))
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))

    await waitFor(() => expect(screen.queryByText('Top Gear')).not.toBeInTheDocument())
    expect(screen.getByText('Notting Hill')).toBeInTheDocument()
  })

  it('composes with the status tab and the title search', async () => {
    await renderGenreLibrary('/library?genres=35')

    // Watching + Comedy. Barbie is Comedy but WANT_TO_WATCH.
    expect(screen.getByText('Notting Hill')).toBeInTheDocument()
    expect(screen.getByText('Crazy Rich Asians')).toBeInTheDocument()
    expect(screen.queryByText('Barbie')).not.toBeInTheDocument()

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search your library' }), {
      target: { value: 'notting' },
    })

    expect(screen.getByText('Notting Hill')).toBeInTheDocument()
    expect(screen.queryByText('Crazy Rich Asians')).not.toBeInTheDocument()
  })

  // Regression guard for the setSearchParams merge: the old
  // setSearchParams({ status }) replaced the whole query string and dropped ?genres=.
  it('keeps the genre filter when switching status tabs', async () => {
    await renderGenreLibrary('/library?genres=35')

    fireEvent.click(screen.getByRole('button', { name: 'Want to Watch' }))

    // Comedy survived the tab switch: Barbie carries it, Dune does not.
    await screen.findByText('Barbie')
    expect(screen.queryByText('Dune')).not.toBeInTheDocument()
    expect(screen.getByLabelText('1 selected')).toBeInTheDocument()
  })

  it('round-trips the selection through the URL and badges the count', async () => {
    await renderGenreLibrary('/library?genres=35,18')

    expect(screen.getByLabelText('2 selected')).toHaveTextContent('2')

    fireEvent.click(genresTrigger())
    expect(screen.getByRole('checkbox', { name: 'Comedy' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Drama' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'Romance' })).not.toBeChecked()
  })

  it('offers only genres present in the loaded entries', async () => {
    await renderGenreLibrary()

    fireEvent.click(genresTrigger())

    expect(screen.getByRole('checkbox', { name: 'Action' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Science Fiction' })).toBeInTheDocument()
    // In the catalog, but on no entry in this list
    expect(screen.queryByRole('checkbox', { name: 'Action & Adventure' })).not.toBeInTheDocument()
  })

  it('ignores a selected genre that is absent from the list rather than filtering by it', async () => {
    // 10759 is a real catalog id but on no entry here — it must not silently empty the grid.
    await renderGenreLibrary('/library?genres=10759')

    expect(screen.getByText('The Matrix')).toBeInTheDocument()
    expect(screen.getByText('Top Gear')).toBeInTheDocument()
    expect(screen.queryByLabelText(/selected$/)).not.toBeInTheDocument()
  })

  it('hides the trigger entirely when the catalog cannot be loaded', async () => {
    mockApi.getWatchlistEntries.mockResolvedValue(GENRE_ENTRIES)
    mockApi.getGenres.mockRejectedValue(new Error('network down'))
    render(
      <MemoryRouter initialEntries={['/library']}>
        <WatchlistProvider>
          <LibraryPage />
        </WatchlistProvider>
      </MemoryRouter>,
    )

    // The page still renders its titles; only the filter is gone.
    await screen.findByText('The Matrix')
    expect(screen.queryByRole('button', { name: /^Genres/ })).not.toBeInTheDocument()
  })

  // Without its own branch the zero-match case falls through to "No titles in progress",
  // which blames the status tab for something only the genre filter can explain.
  it('explains an empty grid as a genre mismatch rather than an empty tab', async () => {
    // Science Fiction AND Romance — nothing on this list carries both.
    await renderGenreLibrary('/library?genres=878,10749')

    expect(screen.getByText('No titles here match those genres.')).toBeInTheDocument()
    expect(screen.queryByText(/No titles in progress/)).not.toBeInTheDocument()
  })

  it('drops the filter in one click via Clear', async () => {
    await renderGenreLibrary('/library?genres=35,18')
    expect(screen.queryByText('The Matrix')).not.toBeInTheDocument()

    fireEvent.click(genresTrigger())
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))

    await screen.findByText('The Matrix')
    expect(screen.queryByLabelText(/selected$/)).not.toBeInTheDocument()
  })
})

// ── Roll the dice inherits the filter (#383) ─────────────────
//
// Watching holds 3 movies and 1 show: The Matrix (Action, Sci-Fi), Notting Hill (Romance,
// Comedy), Crazy Rich Asians (Romance, Comedy, Drama) and Top Gear (no genre data).

const diceFab = () => screen.queryByRole('button', { name: /^Roll the dice/ })

async function openDice() {
  fireEvent.click(diceFab()!)
  const dialog = await screen.findByRole('dialog')
  // Opening fires the runtime-label call; let it settle before asserting on the grid
  await waitFor(() => expect(mockApi.getTonightPicks).toHaveBeenCalledWith(1, 600))
  return dialog
}

describe('LibraryPage roll the dice with a genre filter (#383)', () => {
  it('rolls only the titles matching the active filter', async () => {
    await renderGenreLibrary('/library?genres=35')

    const dialog = await openDice()

    expect(within(dialog).getByText('Comedy · 2 titles')).toBeInTheDocument()
    expect(within(dialog).getByText('Notting Hill')).toBeInTheDocument()
    expect(within(dialog).getByText('Crazy Rich Asians')).toBeInTheDocument()
    // On the tab, but not a comedy — pre-#383 the dice rolled it anyway
    expect(within(dialog).queryByText('The Matrix')).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Roll All (2 Titles)' })).toBeEnabled()
  })

  // Deliberate behavior change, flagged in the issue: canRoll counts the *narrowed* list, so
  // a filter that leaves one candidate per type hides the button rather than offering a roll
  // whose outcome is already known. Same class of change as #366 making every roll type-scoped.
  it('hides the dice when the filter drops the tab below two of a type', async () => {
    // Drama leaves exactly one Watching movie: Crazy Rich Asians
    await renderGenreLibrary('/library?genres=18')

    expect(screen.getByText('Crazy Rich Asians')).toBeInTheDocument()
    expect(diceFab()).not.toBeInTheDocument()
  })

  it('offers the whole tab and no caption when no filter is active', async () => {
    await renderGenreLibrary()

    const dialog = await openDice()

    expect(within(dialog).getByText('The Matrix')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Roll All (3 Titles)' })).toBeEnabled()
    expect(within(dialog).queryByText(/· \d+ titles?$/)).not.toBeInTheDocument()
  })
})

// ── Provider availability badges (#392) ───────────────────────

const NETFLIX = { id: 8, name: 'Netflix', logoUrl: 'https://img/netflix.jpg', displayPriority: 1 }
const HULU = { id: 15, name: 'Hulu', logoUrl: 'https://img/hulu.jpg', displayPriority: 2 }
const DISNEY = { id: 337, name: 'Disney Plus', logoUrl: 'https://img/disney.jpg', displayPriority: 3 }
const HBO = { id: 1899, name: 'Max', logoUrl: 'https://img/max.jpg', displayPriority: 4 }

function configureServices(watchProviderIds: number[]) {
  mockApi.getMe.mockResolvedValue({
    id: 1, email: 'user@example.com', displayName: 'Test User', watchRegion: 'US', watchProviderIds,
  })
  mockApi.getWatchProviders.mockResolvedValue([NETFLIX, HULU, DISNEY, HBO])
}

describe('LibraryPage provider badges (#392)', () => {
  it('renders a badge for a service the entry carries', async () => {
    configureServices([8])
    await renderLibrary(makeEntry(null, { providerIds: [8] }))

    const logo = await screen.findByAltText('Netflix')
    expect(logo).toHaveAttribute('src', 'https://img/netflix.jpg')
    expect(screen.getByRole('link', { name: 'JustWatch' })).toBeInTheDocument()
  })

  it('caps badges at 3, same as Discover', async () => {
    configureServices([8, 15, 337, 1899])
    mockApi.getWatchlistEntries.mockResolvedValue([makeEntry(null, { providerIds: [8, 15, 337, 1899] })])
    const { container } = render(
      <MemoryRouter>
        <WatchlistProvider>
          <LibraryPage />
        </WatchlistProvider>
      </MemoryRouter>,
    )
    await screen.findByText('The Matrix')

    await waitFor(() => expect(container.querySelectorAll('.provider-badge-logo')).toHaveLength(3))
  })

  it('shows no badges and no JustWatch attribution when the user has no services configured', async () => {
    // Default beforeEach state: getMe resolves with no watchRegion/watchProviderIds. Even
    // though the entry itself carries providerIds, the backend never populates that for an
    // unconfigured caller — this pins the client degrading the same way if it ever did.
    await renderLibrary(makeEntry(null, { providerIds: [8] }))

    await waitFor(() => expect(mockApi.getMe).toHaveBeenCalled())
    expect(document.querySelector('.provider-badge-logo')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'JustWatch' })).not.toBeInTheDocument()
  })

  it('shows no badges when the provider fetch fails, degrading rather than breaking the page', async () => {
    mockApi.getMe.mockResolvedValue({
      id: 1, email: 'user@example.com', displayName: 'Test User', watchRegion: 'US', watchProviderIds: [8],
    })
    mockApi.getWatchProviders.mockRejectedValue(new Error('network down'))

    await renderLibrary(makeEntry(null, { providerIds: [8] }))

    await waitFor(() => expect(mockApi.getWatchProviders).toHaveBeenCalled())
    expect(document.querySelector('.provider-badge-logo')).not.toBeInTheDocument()
  })

  it('ignores a provider id the badge lookup does not recognize', async () => {
    configureServices([8])
    await renderLibrary(makeEntry(null, { providerIds: [8, 999] }))

    await screen.findByAltText('Netflix')
    expect(document.querySelectorAll('.provider-badge-logo')).toHaveLength(1)
  })
})

// ── Provider-badge discoverability cues (#419) ─────────────────

describe('LibraryPage provider-badge discoverability (#419)', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('explains what a badge means alongside the attribution when services are configured', async () => {
    configureServices([8])
    await renderLibrary(makeEntry(null, { providerIds: [8] }))

    await screen.findByAltText('Netflix')
    expect(screen.getByText(/Logos show titles on your streaming services/)).toBeInTheDocument()
    // With services configured, the setup pointer must never appear
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })

  it('points to Profile when no services are configured', async () => {
    // Default beforeEach state: getMe resolves unconfigured
    await renderLibrary(makeEntry(null))

    const pointer = await screen.findByRole('note')
    expect(pointer).toHaveTextContent(/Set your streaming services on Profile/)
    expect(within(pointer).getByRole('link', { name: 'Profile' })).toHaveAttribute('href', '/profile')
    // The badge-meaning hint belongs to the context-on state, not this one
    expect(screen.queryByText(/Logos show titles on your streaming services/)).not.toBeInTheDocument()
  })

  it('dismisses the pointer and remembers it across renders', async () => {
    await renderLibrary(makeEntry(null))

    const pointer = await screen.findByRole('note')
    fireEvent.click(within(pointer).getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('note')).not.toBeInTheDocument()

    // Persisted, so a fresh mount (e.g. navigating back) keeps it hidden
    render(
      <MemoryRouter>
        <WatchlistProvider>
          <LibraryPage />
        </WatchlistProvider>
      </MemoryRouter>,
    )
    await waitFor(() => expect(mockApi.getMe).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })
})

describe('LibraryPage card status (#442)', () => {
  const STATUS_TEXT = /^(Want to Watch|Watching|Watched)$/
  const entries = [
    makeEntry(null, { id: 10, name: 'The Matrix', status: 'WATCHING' }),
    makeEntry(null, { id: 11, name: 'Dune', status: 'WANT_TO_WATCH' }),
    makeEntry(null, { id: 12, name: 'Severance', type: 'TV', status: 'WATCHED' }),
  ]

  // Scoped to the card: the tabs above the grid use the same words.
  async function findCard(name: string) {
    return within((await screen.findByText(name)).closest('article')!)
  }

  function renderTab(tab: string) {
    mockApi.getWatchlistEntries.mockResolvedValue(entries)
    render(
      <MemoryRouter initialEntries={[`/library?status=${tab}`]}>
        <WatchlistProvider>
          <LibraryPage />
        </WatchlistProvider>
      </MemoryRouter>,
    )
  }

  it.each([
    ['WATCHING', 'The Matrix'],
    ['WANT_TO_WATCH', 'Dune'],
    ['WATCHED', 'Severance'],
  ])('shows no status on cards in the %s tab', async (tab, name) => {
    renderTab(tab)
    const card = await findCard(name)

    expect(card.queryByText(STATUS_TEXT)).not.toBeInTheDocument()
    expect(card.queryByRole('button', { name: /^Status:/ })).not.toBeInTheDocument()
  })

  it('shows each status as a badge that is not a button in the All tab', async () => {
    renderTab('ALL')

    for (const [name, label] of [['The Matrix', 'Watching'], ['Dune', 'Want to Watch'], ['Severance', 'Watched']]) {
      const card = await findCard(name)
      expect(card.getByText(label).closest('button')).toBeNull()
      expect(card.queryByRole('button', { name: /^Status:/ })).not.toBeInTheDocument()
    }
  })

  it.each(['WATCHING', 'ALL'])('keeps Remove and the thumbs on cards in the %s tab', async tab => {
    renderTab(tab)
    const card = await findCard('The Matrix')

    expect(card.getByRole('button', { name: 'Remove' })).toBeInTheDocument()
    expect(card.getByRole('button', { name: 'Thumbs up — more like this' })).toBeInTheDocument()
  })
})

describe('LibraryPage undo a removal (#448)', () => {
  const severance = makeEntry(null, {
    id: 12,
    name: 'Severance',
    type: 'TV',
    genreIds: [18],
    episodeProgress: {
      watchedCount: 3, lastWatchedSeason: 1, lastWatchedEpisode: 3, lastWatchedAt: null, nextSeason: 1, nextEpisode: 4,
      nextEpisodeName: null, nextAirDate: null, nextRuntimeMinutes: null, showStatus: null,
    },
  })
  const matrix = makeEntry(null)

  beforeEach(() => {
    vi.useFakeTimers()
    mockApi.removeFromWatchlist.mockResolvedValue(undefined)
  })
  afterEach(() => { vi.useRealTimers() })

  async function renderTwo() {
    mockApi.getWatchlistEntries.mockResolvedValue([matrix, severance])
    const view = render(
      <MemoryRouter initialEntries={['/library?status=ALL']}>
        <WatchlistProvider>
          <LibraryPage />
        </WatchlistProvider>
      </MemoryRouter>,
    )
    // Flush the watchlist + entries promise chains without real timers
    await act(async () => {})
    await act(async () => {})
    return view
  }

  const card = (name: string) => within(screen.getByText(name).closest('article')!)
  const remove = (name: string) => fireEvent.click(card(name).getByRole('button', { name: 'Remove' }))

  it('hides the card and offers Undo without deleting anything yet', async () => {
    await renderTwo()

    remove('Severance')

    expect(screen.queryByText('Severance')).not.toBeInTheDocument()
    expect(screen.getByText('The Matrix')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Removed Severance')
    expect(mockApi.removeFromWatchlist).not.toHaveBeenCalled()
  })

  it('brings the card back with its status and progress on Undo', async () => {
    await renderTwo()
    remove('Severance')

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS * 2))

    expect(card('Severance').getByText('Watching')).toBeInTheDocument()
    expect(card('Severance').getByText('Up next: S1 E4')).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(mockApi.removeFromWatchlist).not.toHaveBeenCalled()
  })

  it('deletes the entry once the undo window closes', async () => {
    await renderTwo()
    remove('Severance')

    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS))

    expect(mockApi.removeFromWatchlist).toHaveBeenCalledExactlyOnceWith(1, 12)
    expect(screen.queryByText('Severance')).not.toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('brings the card back and shows an error when the removal fails', async () => {
    mockApi.removeFromWatchlist.mockRejectedValue(new Error('network down'))
    await renderTwo()
    remove('Severance')

    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS))

    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t remove Severance')
    expect(card('Severance').getByRole('button', { name: 'Remove' })).toBeEnabled()
  })

  it('finishes the removal when leaving the page', async () => {
    const { unmount } = await renderTwo()
    remove('Severance')

    unmount()

    expect(mockApi.removeFromWatchlist).toHaveBeenCalledExactlyOnceWith(1, 12)
  })

  it('finishes the removal on the original list when switching lists', async () => {
    mockApi.getWatchlists.mockResolvedValue([watchlist, { ...watchlist, id: 2, name: 'Other List', isDefault: false }])
    await renderTwo()
    remove('Severance')

    fireEvent.click(screen.getByRole('button', { name: /My List/ }))
    await act(async () => { fireEvent.click(screen.getByText('Other List')) })

    expect(mockApi.getWatchlistEntries).toHaveBeenLastCalledWith(2)
    expect(mockApi.removeFromWatchlist).toHaveBeenCalledExactlyOnceWith(1, 12)
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  })

  it('stops offering the hidden title’s genre', async () => {
    mockApi.getGenres.mockResolvedValue({ movie: [], tv: [{ id: 18, name: 'Drama' }] })
    await renderTwo()
    expect(screen.getByRole('button', { name: /genre/i })).toBeInTheDocument()

    remove('Severance')

    expect(screen.queryByRole('button', { name: /genre/i })).not.toBeInTheDocument()
  })
})

describe('LibraryPage roles (#449)', () => {
  function setRole(role: MemberRole) {
    mockApi.getWatchlists.mockResolvedValue([
      { ...watchlist, type: 'SHARED', members: [{ ...watchlist.members[0], role }] },
    ])
  }

  it('hides Remove from a viewer', async () => {
    setRole('VIEWER')
    await renderLibrary(makeEntry(null))

    expect(screen.queryByRole('button', { name: 'Remove' })).not.toBeInTheDocument()
  })

  it('lets a viewer rate', async () => {
    setRole('VIEWER')
    await renderLibrary(makeEntry(null))

    fireEvent.click(thumbsUp())

    await waitFor(() => expect(mockApi.rateTitle).toHaveBeenCalledWith(55, 'UP'))
    expect(activeThumbsUp()).toBeInTheDocument()
  })

  it.each<MemberRole>(['OWNER', 'EDITOR'])('shows Remove to an %s', async role => {
    setRole(role)
    await renderLibrary(makeEntry(null))

    expect(screen.getByRole('button', { name: 'Remove' })).toBeEnabled()
  })

  it.each([
    ['ALL', 'This watchlist is empty.'],
    ['WATCHING', 'No titles in progress.'],
  ])("doesn't tell a viewer to edit an empty %s tab", async (tab, message) => {
    setRole('VIEWER')
    mockApi.getWatchlistEntries.mockResolvedValue([])
    render(
      <MemoryRouter initialEntries={[`/library?status=${tab}`]}>
        <WatchlistProvider>
          <LibraryPage />
        </WatchlistProvider>
      </MemoryRouter>,
    )

    // An exact match: editors get a second sentence saying what to do next.
    expect(await screen.findByText(message)).toBeInTheDocument()
  })
})

describe('LibraryPage titles open from a real link (#451)', () => {
  const show = makeEntry(null, { id: 20, externalId: '95396', name: 'Severance', type: 'TV' })

  const LocationProbe = () => <span data-testid="location">{useLocation().pathname}</span>

  async function renderTab(entries: WatchlistEntryResponse[]) {
    mockApi.getWatchlistEntries.mockResolvedValue(entries)
    const view = render(
      <MemoryRouter initialEntries={['/library?status=ALL']}>
        <WatchlistProvider>
          <LibraryPage />
          <LocationProbe />
        </WatchlistProvider>
      </MemoryRouter>,
    )
    await screen.findByText(entries[0].name!)
    return view
  }

  it('reaches a movie by keyboard', async () => {
    await renderTab([makeEntry(null)])

    const link = screen.getByRole('link', { name: 'The Matrix' })
    expect(link).toHaveAttribute('href', '/title/movie/tmdb/603')
    link.focus()
    expect(link).toHaveFocus()
  })

  it('links a show and its episodes to the tracker, keeping the list and tab', async () => {
    await renderTab([show])

    for (const name of ['Severance', 'Episodes']) {
      expect(screen.getByRole('link', { name })).toHaveAttribute('href', '/library/20?wl=1&status=ALL')
    }
  })

  it('nests no control in another', async () => {
    const { container } = await renderTab([makeEntry(null), show])

    expect(nestedInteractive(container)).toEqual([])
  })

  it('does not open the title when rating or removing it', async () => {
    await renderTab([makeEntry(null)])

    fireEvent.click(thumbsUp())
    await waitFor(() => expect(mockApi.rateTitle).toHaveBeenCalledWith(55, 'UP'))
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(screen.getByText('Removed The Matrix')).toBeInTheDocument()

    expect(screen.getByTestId('location')).toHaveTextContent('/library')
  })
})

describe('LibraryPage field names (#452)', () => {
  it('names the new-list field', async () => {
    await renderLibrary(makeEntry(null))

    fireEvent.click(screen.getByRole('button', { name: 'My List' }))
    fireEvent.click(screen.getByRole('button', { name: '+ New list' }))

    expect(screen.getByRole('textbox', { name: 'New list name' })).toBeInTheDocument()
  })
})

describe('LibraryPage sorting (#461)', () => {
  const SORTABLE = [
    { name: 'Heat', addedAt: '2026-03-04T00:00:00Z', updatedAt: '2026-03-04T00:00:00Z', runtimeMinutes: 170, genreIds: [28] },
    { name: 'Alien', addedAt: '2026-03-03T00:00:00Z', updatedAt: '2026-05-01T00:00:00Z', runtimeMinutes: null, genreIds: [28] },
    { name: 'Clue', addedAt: '2026-03-02T00:00:00Z', updatedAt: '2026-04-01T00:00:00Z', runtimeMinutes: 94, genreIds: [35] },
    { name: 'Big', addedAt: '2026-03-01T00:00:00Z', updatedAt: '2026-06-01T00:00:00Z', runtimeMinutes: 104, genreIds: [28] },
  ]
  // The same four titles under each status, so every tab has something to order
  const entries = (['WANT_TO_WATCH', 'WATCHING', 'WATCHED'] as const).flatMap((status, s) =>
    SORTABLE.map((fields, i) => makeEntry(null, { ...fields, status, id: 100 * s + i, titleId: 100 * s + i })))

  const LocationProbe = () => <span data-testid="search">{useLocation().search}</span>

  async function renderSorted(search = '') {
    mockApi.getWatchlistEntries.mockResolvedValue(entries)
    mockApi.getGenres.mockResolvedValue(CATALOG)
    render(
      <MemoryRouter initialEntries={[`/library${search}`]}>
        <WatchlistProvider>
          <LibraryPage />
          <LocationProbe />
        </WatchlistProvider>
      </MemoryRouter>,
    )
    await screen.findByRole('button', { name: /^Genres/ })
  }

  const sortMenu = () => screen.getByRole('combobox', { name: 'Sort' })
  const choose = (value: string) => fireEvent.change(sortMenu(), { target: { value } })
  const names = () => [...document.querySelectorAll('.title-name')].map(el => el.textContent)

  it('starts with recently added, the order entries arrive in', async () => {
    await renderSorted()

    expect(names()).toEqual(['Heat', 'Alien', 'Clue', 'Big'])
    expect(sortMenu()).toHaveDisplayValue('Recently added')
  })

  it.each([
    ['added', 'Recently added', ['Heat', 'Alien', 'Clue', 'Big']],
    ['updated', 'Recently updated', ['Big', 'Alien', 'Clue', 'Heat']],
    ['name', 'A–Z', ['Alien', 'Big', 'Clue', 'Heat']],
    ['shortest', 'Shortest', ['Clue', 'Big', 'Heat', 'Alien']],
  ])('orders every tab by %s and shows the choice', async (value, label, expected) => {
    await renderSorted('?sort=name')

    choose(value)

    for (const tab of ['Want to Watch', 'Watching', 'Watched']) {
      fireEvent.click(screen.getByRole('button', { name: tab }))
      expect(names()).toEqual(expected)
      expect(sortMenu()).toHaveDisplayValue(label)
    }
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    expect(names()).toEqual(expected.flatMap(name => [name, name, name]))
  })

  it('combines with the genre filter and search', async () => {
    await renderSorted('?genres=28&sort=shortest')
    expect(names()).toEqual(['Big', 'Heat', 'Alien'])

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search your library' }), { target: { value: 'i' } })

    expect(names()).toEqual(['Big', 'Alien'])
  })

  it('keeps the choice in the URL next to the other filters, and the default out of it', async () => {
    await renderSorted('?status=WATCHED&genres=28')

    choose('name')
    expect(screen.getByTestId('search')).toHaveTextContent('?status=WATCHED&genres=28&sort=name')

    choose('added')
    expect(screen.getByTestId('search')).toHaveTextContent(/^\?status=WATCHED&genres=28$/)
  })

  it('falls back to recently added for an unknown sort', async () => {
    await renderSorted('?sort=nonsense')

    expect(names()).toEqual(['Heat', 'Alien', 'Clue', 'Big'])
    expect(sortMenu()).toHaveDisplayValue('Recently added')
  })

  it('offers no sort for an empty list', async () => {
    mockApi.getWatchlistEntries.mockResolvedValue([])
    render(
      <MemoryRouter>
        <WatchlistProvider>
          <LibraryPage />
        </WatchlistProvider>
      </MemoryRouter>,
    )
    await screen.findByText(/No titles in progress/)

    expect(screen.queryByRole('combobox', { name: 'Sort' })).not.toBeInTheDocument()
  })
})

// fireEvent.click doesn't focus the button, and neither does a real click in Safari, so
// these cover the openers focusing themselves.
describe('LibraryPage dialogs return focus (#453)', () => {
  it('returns focus to the dice button', async () => {
    mockApi.getWatchlistEntries.mockResolvedValue([
      makeEntry(null), makeEntry(null, { id: 11, titleId: 56, name: 'Heat' }),
    ])
    render(
      <MemoryRouter>
        <WatchlistProvider>
          <LibraryPage />
        </WatchlistProvider>
      </MemoryRouter>,
    )
    await screen.findByText('Heat')
    const dialog = await openDice()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(diceFab()).toHaveFocus()
  })

  it('returns focus to Manage', async () => {
    await renderLibrary(makeEntry(null))
    const manage = screen.getByRole('button', { name: 'Manage list' })
    fireEvent.click(manage)

    fireEvent.click(screen.getByRole('button', { name: 'Close' }))

    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument()
    expect(manage).toHaveFocus()
  })
})

describe('LibraryPage compact header (#460)', () => {
  const other: WatchlistResponse = { ...watchlist, id: 2, name: 'Other List', isDefault: false }
  const switcher = (name: string) =>
    within(screen.getByRole('heading', { level: 1 })).getByRole('button', { name })
  const tabs = () => within(screen.getByRole('group', { name: 'Status' }))

  it('shows the list name once, as the heading that opens the switcher', async () => {
    await renderLibrary(makeEntry(null))

    expect(screen.getAllByText('My List')).toHaveLength(1)
    expect(switcher('My List')).toHaveAttribute('aria-expanded', 'false')
  })

  it('switches lists from the heading', async () => {
    mockApi.getWatchlists.mockResolvedValue([watchlist, other])
    await renderLibrary(makeEntry(null))

    fireEvent.click(switcher('My List'))
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Other List' })) })

    expect(switcher('Other List')).toBeInTheDocument()
    expect(mockApi.getWatchlistEntries).toHaveBeenLastCalledWith(2)
  })

  it('creates a list, keeping the switcher in place while the lists refresh', async () => {
    await renderLibrary(makeEntry(null))
    let finishRefresh: (lists: WatchlistResponse[]) => void = () => {}
    mockApi.getWatchlists.mockReturnValue(new Promise(resolve => { finishRefresh = resolve }))
    mockApi.createWatchlist.mockResolvedValue(other)

    fireEvent.click(switcher('My List'))
    fireEvent.click(screen.getByRole('button', { name: '+ New list' }))
    fireEvent.change(screen.getByRole('textbox', { name: 'New list name' }), { target: { value: 'Other List' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Create' })) })

    expect(switcher('My List')).toBeInTheDocument()

    await act(async () => finishRefresh([watchlist, other]))

    expect(mockApi.createWatchlist).toHaveBeenCalledExactlyOnceWith('Other List')
    expect(switcher('Other List')).toBeInTheDocument()
  })

  it('keeps a plain heading when there are no lists', async () => {
    mockApi.getWatchlists.mockResolvedValue([])
    render(<MemoryRouter><WatchlistProvider><LibraryPage /></WatchlistProvider></MemoryRouter>)
    await act(async () => {})

    expect(screen.getByRole('heading', { level: 1, name: 'Your watchlist' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Manage list' })).not.toBeInTheDocument()
  })

  it('opens list management from an icon', async () => {
    await renderLibrary(makeEntry(null))
    const manage = screen.getByRole('button', { name: 'Manage list' })
    expect(manage).toHaveTextContent('')
    expect(manage.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')

    fireEvent.click(manage)

    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('marks only the selected tab as pressed', async () => {
    await renderLibrary(makeEntry(null))
    const pressed = () => tabs().getAllByRole('button', { pressed: true }).map(b => b.textContent)
    expect(tabs().getAllByRole('button')).toHaveLength(4)
    expect(pressed()).toEqual(['Watching'])

    fireEvent.click(tabs().getByRole('button', { name: 'All' }))

    expect(pressed()).toEqual(['All'])
  })

  // jsdom has no layout, so give the row and its tabs sizes: 100px tabs in a 200px row.
  describe('with tabs wider than the row', () => {
    beforeEach(() => {
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const row = this.closest('[aria-label="Status"]')
        if (!row) return new DOMRect()
        if (this === row) return new DOMRect(20, 0, 200, 44)
        const index = [...row.children].indexOf(this)
        return new DOMRect(20 + index * 100 - row.scrollLeft, 0, 100, 34)
      })
    })
    afterEach(() => vi.restoreAllMocks())

    it('centers the selected tab on load', async () => {
      await renderLibrary(makeEntry(null)) // Watching, the third tab

      expect(screen.getByRole('group', { name: 'Status' }).scrollLeft).toBe(150)
    })

    it('centers a newly selected tab', async () => {
      await renderLibrary(makeEntry(null))

      fireEvent.click(tabs().getByRole('button', { name: 'Want to Watch' }))

      expect(screen.getByRole('group', { name: 'Status' }).scrollLeft).toBe(50)
    })
  })
})

describe('LibraryPage while loading (#468)', () => {
  const second: WatchlistResponse = { ...watchlist, id: 2, name: 'Family', type: 'SHARED', isDefault: false }
  const never = () => new Promise<never>(() => {})
  const grid = () => document.querySelector('.placeholder-grid')

  function Switcher() {
    const { selectWatchlist, refreshWatchlists } = useWatchlists()
    return (
      <>
        <button onClick={() => selectWatchlist(2)}>Go to list 2</button>
        <button onClick={() => void refreshWatchlists()}>Refresh</button>
      </>
    )
  }

  function renderWithSwitcher() {
    render(
      <MemoryRouter>
        <WatchlistProvider>
          <Switcher />
          <LibraryPage />
        </WatchlistProvider>
      </MemoryRouter>,
    )
  }

  it('shows a poster grid, and says so once', async () => {
    mockApi.getWatchlistEntries.mockImplementation(never)
    renderWithSwitcher()

    expect(grid()).toBeInTheDocument()
    expect(await screen.findByText('Loading…')).toBe(screen.getByRole('status'))
  })

  it('replaces the previous list’s cards while another list loads', async () => {
    mockApi.getWatchlists.mockResolvedValue([watchlist, second])
    mockApi.getWatchlistEntries.mockImplementation((id: number) => (id === 1 ? Promise.resolve([makeEntry(null)]) : never()))
    renderWithSwitcher()
    await screen.findByText('The Matrix')
    expect(grid()).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Go to list 2' }))

    expect(screen.queryByText('The Matrix')).toBeNull()
    expect(grid()).toBeInTheDocument()
  })

  it('shows the error, not the previous list’s cards, when another list fails to load', async () => {
    mockApi.getWatchlists.mockResolvedValue([watchlist, second])
    mockApi.getWatchlistEntries.mockImplementation((id: number) => (
      id === 1 ? Promise.resolve([makeEntry(null)]) : Promise.reject(new Error('down'))))
    renderWithSwitcher()
    await screen.findByText('The Matrix')

    fireEvent.click(screen.getByRole('button', { name: 'Go to list 2' }))

    expect(await screen.findByText('Failed to load your library. Please try again.')).toBeInTheDocument()
    expect(screen.queryByText('The Matrix')).toBeNull()
    expect(grid()).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('keeps the cards while the lists themselves refresh', async () => {
    mockApi.getWatchlistEntries.mockResolvedValue([makeEntry(null)])
    renderWithSwitcher()
    await screen.findByText('The Matrix')
    mockApi.getWatchlists.mockImplementation(never)

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))

    expect(screen.getByText('The Matrix')).toBeInTheDocument()
    expect(grid()).toBeNull()
  })
})
