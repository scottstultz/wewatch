import { useLayoutEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import TitleDetailPage from './TitleDetailPage'
import { useWatchlists, WatchlistProvider } from '../contexts/WatchlistContext'
import type { ApiClient } from '../services/api'
import type { MemberRole, TitleDetailResponse, TitleSearchResponse, WatchlistEntryResponse, WatchlistMemberResponse, WatchlistResponse } from '../types/api'

// Mock at the service layer (#287 convention): the page gets a fake ApiClient
// through useApi; the real WatchlistProvider runs on top of the same fake.
const mockApi = {
  getTitleDetail: vi.fn(),
  getWatchlists: vi.fn(),
  getWatchlistEntries: vi.fn(),
  getRecommendations: vi.fn(),
  findOrCreateTitle: vi.fn(),
  addToWatchlist: vi.fn(),
  updateWatchlistEntry: vi.fn(),
  rateTitle: vi.fn(),
}

vi.mock('../contexts/AuthContext', async importOriginal => ({
  ...(await importOriginal<typeof import('../contexts/AuthContext')>()),
  useApi: () => mockApi as unknown as ApiClient,
  // useCanEdit (#449) looks this user up in the list's members.
  useAuth: () => ({ user: { id: 1, name: 'Test User', email: 'user@example.com' } }),
}))

const watchlist: WatchlistResponse = {
  id: 1,
  name: 'My List',
  type: 'PERSONAL',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  members: [],
  isDefault: true,
}

const matrixEntry: WatchlistEntryResponse = {
  id: 9,
  watchlistId: 1,
  addedByUserId: null,
  titleId: 42,
  externalId: '603',
  externalSource: 'tmdb',
  name: 'The Matrix',
  type: 'MOVIE',
  posterUrl: null,
  status: 'WATCHED',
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

function makeDetail(overrides: Partial<TitleDetailResponse> = {}): TitleDetailResponse {
  return {
    externalId: '603',
    externalSource: 'tmdb',
    type: 'MOVIE',
    name: 'The Matrix',
    overview: 'A computer hacker learns the truth.',
    releaseDate: '1999-03-31',
    posterUrl: null,
    status: 'Released',
    genres: ['Action'],
    voteAverage: 8.2,
    voteCount: 25000,
    runtimeMinutes: 136,
    seasonCount: null,
    seasons: null,
    watchRegion: 'US',
    watchProviders: [],
    titleId: null,
    myRating: null,
    cast: [],
    trailerUrl: null,
    ...overrides,
  }
}

function renderPage(path = '/title/movie/tmdb/603') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <WatchlistProvider>
        <Routes>
          <Route path="/title/:type/:source/:externalId" element={<TitleDetailPage />} />
        </Routes>
      </WatchlistProvider>
    </MemoryRouter>,
  )
}

function makeRec(externalId: string, name: string): TitleSearchResponse {
  return {
    externalId,
    externalSource: 'tmdb',
    type: 'MOVIE',
    name,
    overview: null,
    releaseDate: null,
    posterUrl: null,
  }
}

const reloaded = makeRec('604', 'The Matrix Reloaded')
const revolutions = makeRec('605', 'The Matrix Revolutions')

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  mockApi.getTitleDetail.mockResolvedValue(makeDetail())
  mockApi.getWatchlists.mockResolvedValue([watchlist])
  mockApi.getWatchlistEntries.mockResolvedValue([])
  mockApi.getRecommendations.mockResolvedValue([])
})

describe('TitleDetailPage "More Like This" (#358)', () => {
  it('does not fetch recommendations until the tab is opened, then renders them', async () => {
    mockApi.getRecommendations.mockResolvedValue([reloaded, revolutions])
    renderPage()

    // The detail lands but the recommendations are not fetched yet — lazy.
    await screen.findByRole('heading', { name: 'The Matrix' })
    expect(mockApi.getRecommendations).not.toHaveBeenCalled()
    expect(screen.queryByText('The Matrix Reloaded')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: 'More Like This' }))

    expect(await screen.findByText('The Matrix Reloaded')).toBeInTheDocument()
    expect(screen.getByText('The Matrix Revolutions')).toBeInTheDocument()
    expect(mockApi.getRecommendations).toHaveBeenCalledWith('MOVIE', '603')
  })

  it('shows an empty-state message when there are no recommendations', async () => {
    mockApi.getRecommendations.mockResolvedValue([])
    renderPage()
    await screen.findByRole('heading', { name: 'The Matrix' })

    fireEvent.click(screen.getByRole('tab', { name: 'More Like This' }))

    expect(await screen.findByText('No similar titles to show.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add to watchlist' })).not.toBeInTheDocument()
  })

  it('resolves then adds a recommendation, and the add survives reconcile', async () => {
    mockApi.getRecommendations.mockResolvedValue([reloaded])
    mockApi.findOrCreateTitle.mockResolvedValue(42)
    mockApi.addToWatchlist.mockResolvedValue({ id: 9, status: 'WANT_TO_WATCH' })
    renderPage()
    await screen.findByRole('heading', { name: 'The Matrix' })

    fireEvent.click(screen.getByRole('tab', { name: 'More Like This' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Add to watchlist' }))

    await waitFor(() => expect(mockApi.findOrCreateTitle).toHaveBeenCalledWith(reloaded))
    expect(mockApi.addToWatchlist).toHaveBeenCalledWith(1, 42, 'WANT_TO_WATCH')
    await screen.findByRole('button', { name: /^Status: Want to Watch/ })
  })

  it('holds the recommendation tiles back until the watchlist has reconciled (#305)', async () => {
    let resolveEntries: (entries: WatchlistEntryResponse[]) => void = () => {}
    mockApi.getWatchlistEntries.mockReturnValue(
      new Promise<WatchlistEntryResponse[]>(resolve => { resolveEntries = resolve }),
    )
    mockApi.getRecommendations.mockResolvedValue([reloaded])
    renderPage()

    // The hero paints and the tab is present, but its grid waits on the reconcile.
    await screen.findByRole('heading', { name: 'The Matrix' })
    fireEvent.click(screen.getByRole('tab', { name: 'More Like This' }))
    expect(screen.queryByText('The Matrix Reloaded')).not.toBeInTheDocument()

    resolveEntries([])

    expect(await screen.findByText('The Matrix Reloaded')).toBeInTheDocument()
  })
})

describe('TitleDetailPage "More Like This" same-route navigation (#406)', () => {
  const reloadedDetail = makeDetail({
    externalId: '604',
    name: 'The Matrix Reloaded',
    overview: 'Neo and the rebels race against time.',
  })
  const anotherRec = makeRec('700', 'The Animatrix')

  it('resets the tab/scroll and refetches recommendations for the newly opened title', async () => {
    mockApi.getTitleDetail.mockImplementation((_source: string, externalId: string) =>
      Promise.resolve(externalId === '604' ? reloadedDetail : makeDetail()),
    )
    mockApi.getRecommendations.mockImplementation((_type: string, externalId: string) =>
      Promise.resolve(externalId === '603' ? [reloaded, revolutions] : [anotherRec]),
    )
    const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    renderPage()

    await screen.findByRole('heading', { name: 'The Matrix' })
    fireEvent.click(screen.getByRole('tab', { name: 'More Like This' }))
    await screen.findByText('The Matrix Reloaded')
    scrollSpy.mockClear()

    fireEvent.click(screen.getByRole('link', { name: 'The Matrix Reloaded' }))

    // Navigated to the clicked title's own detail page.
    await screen.findByRole('heading', { name: 'The Matrix Reloaded' })
    expect(mockApi.getTitleDetail).toHaveBeenLastCalledWith('tmdb', '604', 'MOVIE')
    expect(scrollSpy).toHaveBeenCalledWith(0, 0)

    // The previous title's recommendation grid is gone rather than left stale —
    // the panel resets to its default tab instead of staying on More Like This.
    expect(screen.queryByText('The Matrix Revolutions')).not.toBeInTheDocument()
    expect(mockApi.getRecommendations).toHaveBeenCalledTimes(1)

    // Reopening the tab fetches recommendations for the *new* title, not the
    // ones held over from the title navigated away from.
    fireEvent.click(screen.getByRole('tab', { name: 'More Like This' }))
    expect(await screen.findByText('The Animatrix')).toBeInTheDocument()
    expect(mockApi.getRecommendations).toHaveBeenLastCalledWith('MOVIE', '604')
  })
})

describe('TitleDetailPage runtime (#311)', () => {
  it('shows a movie runtime formatted as hours and minutes', async () => {
    renderPage()

    expect(await screen.findByText('2h 16m')).toBeInTheDocument()
  })

  it('drops the minutes segment for a whole-hour runtime', async () => {
    mockApi.getTitleDetail.mockResolvedValue(makeDetail({ runtimeMinutes: 120 }))
    renderPage()

    expect(await screen.findByText('2h')).toBeInTheDocument()
  })

  it('omits the runtime when TMDB has none', async () => {
    mockApi.getTitleDetail.mockResolvedValue(makeDetail({ runtimeMinutes: null }))
    renderPage()

    // Wait for the title to paint, then confirm no runtime chip rendered
    expect(await screen.findByRole('heading', { name: 'The Matrix' })).toBeInTheDocument()
    expect(screen.queryByText(/\dh/)).not.toBeInTheDocument()
    expect(screen.queryByText(/\dm$/)).not.toBeInTheDocument()
  })
})

describe('TitleDetailPage trailer link (#340)', () => {
  it('links out to the trailer in a new tab', async () => {
    mockApi.getTitleDetail.mockResolvedValue(
      makeDetail({ trailerUrl: 'https://www.youtube.com/watch?v=m8e-FF8MsqU' }),
    )
    renderPage()

    const link = await screen.findByRole('link', { name: /watch trailer/i })
    expect(link).toHaveAttribute('href', 'https://www.youtube.com/watch?v=m8e-FF8MsqU')
    expect(link).toHaveAttribute('target', '_blank')
    // Without noopener the opened tab gets a handle back to this one
    expect(link.getAttribute('rel')).toContain('noopener')
  })

  it('renders no link when TMDB has no trailer', async () => {
    mockApi.getTitleDetail.mockResolvedValue(makeDetail({ trailerUrl: null }))
    renderPage()

    // Wait for the detail to land, then confirm there is no dead affordance
    expect(await screen.findByRole('heading', { name: 'The Matrix' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /watch trailer/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/watch trailer/i)).not.toBeInTheDocument()
  })
})

describe('TitleDetailPage January 1 release (#437)', () => {
  // Any zone west of UTC shows the bug; without it this passes on a UTC machine.
  beforeEach(() => vi.stubEnv('TZ', 'America/Denver'))
  afterEach(() => vi.unstubAllEnvs())

  it('renders the year in the release date', async () => {
    mockApi.getTitleDetail.mockResolvedValue(makeDetail({ releaseDate: '2011-01-01' }))
    renderPage()

    await screen.findByRole('heading', { name: 'The Matrix' })
    expect(screen.getByText('2011')).toBeInTheDocument()
  })
})

describe('TitleDetailPage watchlist lookup placeholder (#441)', () => {
  const secondList: WatchlistResponse = { ...watchlist, id: 2, name: 'Family', type: 'SHARED', isDefault: false }

  const never = () => new Promise<never>(() => {})
  const placeholder = () => document.querySelector<HTMLElement>('.title-detail-status-placeholder')
  const addButton = () => screen.queryByRole('button', { name: 'Want to Watch' })

  function expectOnlyPlaceholder() {
    expect(placeholder()).toBeInTheDocument()
    expect(screen.queryByText('Add to watchlist as:')).not.toBeInTheDocument()
    expect(addButton()).not.toBeInTheDocument()
    expect(screen.queryByText('Adding to:')).not.toBeInTheDocument()
  }

  // Switches lists from outside the page, because the page's own selector is
  // hidden mid-lookup.
  // onSwitch runs in the same commit as the new selection, before the page's own
  // effects can react to it. (<Profiler> misses that commit: React doesn't
  // report one caused only by a context change below it.)
  function ListSwitcher({ onSwitch }: { onSwitch?: () => void }) {
    const { selectWatchlist, selectedWatchlistId } = useWatchlists()
    useLayoutEffect(() => { onSwitch?.() }, [onSwitch, selectedWatchlistId])
    return (
      <>
        <button onClick={() => selectWatchlist(1)}>Go to list 1</button>
        <button onClick={() => selectWatchlist(2)}>Go to list 2</button>
      </>
    )
  }

  function renderWithSwitcher(onSwitch?: () => void) {
    return render(
      <MemoryRouter initialEntries={['/title/movie/tmdb/603']}>
        <WatchlistProvider>
          <ListSwitcher onSwitch={onSwitch} />
          <Routes>
            <Route path="/title/:type/:source/:externalId" element={<TitleDetailPage />} />
          </Routes>
        </WatchlistProvider>
      </MemoryRouter>,
    )
  }

  beforeEach(() => {
    mockApi.getWatchlists.mockResolvedValue([watchlist, secondList])
  })

  it('shows only the placeholder while the entries lookup is running', async () => {
    mockApi.getWatchlistEntries.mockImplementation(never)
    renderPage()
    await screen.findByRole('heading', { name: 'The Matrix' })
    await waitFor(() => expect(mockApi.getWatchlistEntries).toHaveBeenCalled())

    expectOnlyPlaceholder()
  })

  it('shows only the placeholder while the watchlists themselves are loading', async () => {
    mockApi.getWatchlists.mockImplementation(never)
    renderPage()
    await screen.findByRole('heading', { name: 'The Matrix' })

    expectOnlyPlaceholder()
  })

  it('never renders the add buttons after a switch, not even for one commit', async () => {
    mockApi.getWatchlistEntries.mockImplementation((id: number) => (id === 1 ? Promise.resolve([]) : never()))
    const addShownAtSwitch: boolean[] = []
    renderWithSwitcher(() => { addShownAtSwitch.push(addButton() !== null) })
    await waitFor(() => expect(addButton()).toBeEnabled())
    addShownAtSwitch.length = 0

    fireEvent.click(screen.getByRole('button', { name: 'Go to list 2' }))

    expectOnlyPlaceholder()
    expect(addShownAtSwitch).toEqual([false])
  })

  it('does not reuse the earlier answer when switching away and back mid-lookup', async () => {
    mockApi.getWatchlistEntries.mockImplementation(never)
    mockApi.getWatchlistEntries.mockResolvedValueOnce([matrixEntry])
    renderWithSwitcher()
    await screen.findByRole('button', { name: /^Status: Watched/ })

    fireEvent.click(screen.getByRole('button', { name: 'Go to list 2' }))
    fireEvent.click(screen.getByRole('button', { name: 'Go to list 1' }))

    expect(mockApi.getWatchlistEntries).toHaveBeenCalledTimes(3)
    expectOnlyPlaceholder()
  })

  it('settles on the status pill for a title on the list', async () => {
    mockApi.getWatchlistEntries.mockResolvedValue([matrixEntry])
    renderPage()

    expect(await screen.findByRole('button', { name: /^Status: Watched/ })).toBeInTheDocument()
    expect(placeholder()).not.toBeInTheDocument()
    expect(addButton()).not.toBeInTheDocument()
  })

  it('settles on the add buttons and list selector for a title not on the list', async () => {
    renderPage()

    await waitFor(() => expect(addButton()).toBeEnabled())
    expect(screen.getByText('Adding to:')).toBeInTheDocument()
    expect(placeholder()).not.toBeInTheDocument()
  })

  it('does not leave the placeholder up for a user with no watchlist', async () => {
    mockApi.getWatchlists.mockResolvedValue([])
    renderPage()
    await screen.findByRole('heading', { name: 'The Matrix' })

    await waitFor(() => expect(placeholder()).not.toBeInTheDocument())
    expect(addButton()).toBeDisabled()
    expect(mockApi.getWatchlistEntries).not.toHaveBeenCalled()
  })

  it('falls back to the add buttons when the lookup fails', async () => {
    mockApi.getWatchlistEntries.mockRejectedValue(new Error('boom'))
    renderPage()

    await waitFor(() => expect(addButton()).toBeEnabled())
    expect(placeholder()).not.toBeInTheDocument()
  })
})

describe('TitleDetailPage dismissing the status options (#445)', () => {
  const findChip = () => screen.findByRole('button', { name: /^Status: Watched/ })
  const option = () => screen.queryByRole('button', { name: 'Want to Watch' })

  it.each([
    ['tapping outside', () => fireEvent.click(screen.getByTestId('status-picker-backdrop'))],
    ['pressing Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
  ])('collapses to the unchanged status on %s', async (_how, dismiss) => {
    mockApi.getWatchlistEntries.mockResolvedValue([matrixEntry])
    renderPage()
    fireEvent.click(await findChip())
    expect(option()).toBeInTheDocument()

    dismiss()

    expect(await findChip()).toBeInTheDocument()
    expect(option()).not.toBeInTheDocument()
    expect(mockApi.updateWatchlistEntry).not.toHaveBeenCalled()
  })

  it('keeps the add options open for a title not on the list', async () => {
    renderPage()
    await waitFor(() => expect(option()).toBeEnabled())

    expect(screen.queryByTestId('status-picker-backdrop')).not.toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })

    expect(option()).toBeInTheDocument()
  })
})

describe('TitleDetailPage roles (#449)', () => {
  const member: WatchlistMemberResponse = {
    userId: 1, email: 'user@example.com', displayName: 'Test User', role: 'OWNER', joinedAt: '2026-01-01T00:00:00Z',
  }
  const NOTE = 'You can only view this list. Choose another list to add titles.'

  // The shared list comes first so it is the default selection.
  function givenSharedList(role: MemberRole) {
    mockApi.getWatchlists.mockResolvedValue([
      { ...watchlist, id: 2, name: 'Family', type: 'SHARED', members: [{ ...member, role }] },
      { ...watchlist, isDefault: false, members: [member] },
    ])
  }

  const statusButton = () => screen.queryByRole('button', { name: /^Status:/ })

  it('shows a viewer the status without a button, and says why', async () => {
    givenSharedList('VIEWER')
    mockApi.getWatchlistEntries.mockResolvedValue([matrixEntry])
    renderPage()

    expect(await screen.findByText('Watched')).toBeInTheDocument()
    expect(statusButton()).not.toBeInTheDocument()
    expect(screen.getByText('You can only view this list.')).toBeInTheDocument()
  })

  it('offers a viewer another list instead of adding, and adding works once it is chosen', async () => {
    givenSharedList('VIEWER')
    renderPage()

    expect(await screen.findByText(NOTE)).toBeInTheDocument()
    expect(screen.queryByText('Add to watchlist as:')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Want to Watch' })).not.toBeInTheDocument()
    expect(screen.queryByText('Adding to:')).not.toBeInTheDocument()

    fireEvent.change(screen.getByRole('combobox', { name: 'Viewing:' }), { target: { value: '1' } })

    expect(await screen.findByRole('button', { name: 'Want to Watch' })).toBeEnabled()
    expect(screen.getByText('Adding to:')).toBeInTheDocument()
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument()
  })

  it('gives a viewer read-only "More Like This" cards', async () => {
    givenSharedList('VIEWER')
    mockApi.getRecommendations.mockResolvedValue([reloaded])
    renderPage()
    await screen.findByText(NOTE)

    fireEvent.click(screen.getByRole('tab', { name: 'More Like This' }))

    expect(await screen.findByText('The Matrix Reloaded')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add to watchlist' })).not.toBeInTheDocument()
  })

  it('lets a viewer rate', async () => {
    givenSharedList('VIEWER')
    mockApi.getTitleDetail.mockResolvedValue(makeDetail({ titleId: 42 }))
    renderPage()

    fireEvent.click(await screen.findByRole('button', { name: 'Thumbs up — more like this' }))

    await waitFor(() => expect(mockApi.rateTitle).toHaveBeenCalledWith(42, 'UP'))
  })

  it.each<MemberRole>(['OWNER', 'EDITOR'])('shows an %s the controls and no note', async role => {
    givenSharedList(role)
    renderPage()

    expect(await screen.findByRole('button', { name: 'Want to Watch' })).toBeEnabled()
    expect(screen.getByText('Adding to:')).toBeInTheDocument()
    expect(screen.queryByText(/You can only view this list/)).not.toBeInTheDocument()
  })
})

describe('TitleDetailPage add confirmation (#462)', () => {
  beforeEach(() => {
    mockApi.findOrCreateTitle.mockResolvedValue(42)
    mockApi.addToWatchlist.mockResolvedValue({ id: 9, status: 'WANT_TO_WATCH' })
    mockApi.updateWatchlistEntry.mockResolvedValue(undefined)
    mockApi.getRecommendations.mockResolvedValue([reloaded])
  })

  async function openMoreLikeThis() {
    renderPage()
    await screen.findByRole('heading', { name: 'The Matrix' })
    fireEvent.click(screen.getByRole('tab', { name: 'More Like This' }))
    return screen.findByRole('button', { name: 'Add to watchlist' })
  }

  it('says where a "More Like This" title was added, and changes its status', async () => {
    fireEvent.click(await openMoreLikeThis())
    expect(await screen.findByText('Added The Matrix Reloaded to My List · Want to Watch')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Change status of The Matrix Reloaded' })).getByRole('button', { name: 'Watching' }))

    expect(await screen.findByText('Added The Matrix Reloaded to My List · Watching')).toBeInTheDocument()
    expect(mockApi.updateWatchlistEntry).toHaveBeenCalledExactlyOnceWith(1, 9, 'WATCHING')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  // The page shows its own status, which Change wouldn't update
  it('takes the message away when the added title is opened', async () => {
    fireEvent.click(await openMoreLikeThis())
    await screen.findByText('Added The Matrix Reloaded to My List · Want to Watch')

    fireEvent.click(screen.getByRole('link', { name: 'The Matrix Reloaded' }))

    await waitFor(() => expect(screen.queryByText(/^Added The Matrix Reloaded/)).not.toBeInTheDocument())
  })
})

describe('TitleDetailPage poster size (#464)', () => {
  it.each([
    ['poster', 'https://image.tmdb.org/t/p/w500/matrix.jpg'],
    ['"no poster" box', null],
  ])('uses the large desktop size for the %s', async (_name, posterUrl) => {
    mockApi.getTitleDetail.mockResolvedValue(makeDetail({ posterUrl }))
    renderPage()

    await screen.findByText('2h 16m')
    expect(document.querySelector('.show-detail-poster')).toHaveClass('title-detail-poster')
  })
})

describe('TitleDetailPage while loading (#468)', () => {
  const never = () => new Promise<never>(() => {})

  it('holds the place of the name, poster and overview, and says so once', async () => {
    mockApi.getTitleDetail.mockImplementation(never)
    mockApi.getWatchlistEntries.mockImplementation(never)
    const { container } = renderPage()

    expect(container.querySelector('.show-detail-poster.placeholder-poster')).toBeInTheDocument()
    expect(container.querySelector('h1 .placeholder')).toBeInTheDocument()
    expect(container.querySelector('.placeholder-panel')).toBeInTheDocument()
    expect(await screen.findByText('Loading…')).toBe(screen.getByRole('status'))
    expect(screen.getByRole('heading', { level: 1, name: 'Title details' })).toBeInTheDocument()
  })

  it('shows what came with the link instead of a placeholder', () => {
    mockApi.getTitleDetail.mockImplementation(never)
    const title = { ...makeRec('603', 'The Matrix'), posterUrl: 'https://img/matrix.jpg' }
    const { container } = render(
      <MemoryRouter initialEntries={[{ pathname: '/title/movie/tmdb/603', state: { title } }]}>
        <WatchlistProvider>
          <Routes><Route path="/title/:type/:source/:externalId" element={<TitleDetailPage />} /></Routes>
        </WatchlistProvider>
      </MemoryRouter>,
    )

    expect(screen.getByRole('heading', { level: 1, name: 'The Matrix' })).toBeInTheDocument()
    expect(container.querySelector('img.show-detail-poster')).toBeInTheDocument()
    expect(container.querySelector('.placeholder-poster')).toBeNull()
    expect(container.querySelector('h1 .placeholder')).toBeNull()
    expect(container.querySelector('.placeholder-panel')).toBeInTheDocument()
  })

  it('leaves none behind once loaded, even without a poster', async () => {
    const { container } = renderPage()
    await waitFor(() => expect(container.querySelector('.placeholder')).toBeNull())
    expect(container.querySelector('.placeholder-poster')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('shows a grid while "More Like This" loads', async () => {
    mockApi.getRecommendations.mockImplementation(never)
    const { container } = renderPage()
    fireEvent.click(await screen.findByRole('tab', { name: 'More Like This' }))

    expect(container.querySelector('.placeholder-grid')).toBeInTheDocument()
    expect(await screen.findByText('Loading…')).toBe(screen.getByRole('status'))
  })
})

describe('TitleDetailPage switching lists (#473)', () => {
  const familyList: WatchlistResponse = { ...watchlist, id: 2, name: 'Family', type: 'SHARED', isDefault: false }
  const reloadedEntry: WatchlistEntryResponse = { ...matrixEntry, id: 70, externalId: '604', name: 'The Matrix Reloaded', status: 'WATCHED' }
  const revolutionsEntry: WatchlistEntryResponse = { ...matrixEntry, id: 80, watchlistId: 2, externalId: '605', name: 'The Matrix Revolutions', status: 'WATCHING' }

  const switchTo = (id: number) =>
    fireEvent.change(screen.getByRole('combobox', { name: 'Adding to:' }), { target: { value: String(id) } })
  const card = (name: string) => within(screen.getByRole('link', { name }).closest('article')!)
  const heroAdd = () => screen.queryByRole('button', { name: 'Want to Watch' })

  /** A promise for a mock to return, settled later by the test. */
  function hold<T>() {
    let resolve: (value: T) => void = () => {}
    let reject: (error: Error) => void = () => {}
    const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
    return {
      promise,
      resolve: (value: T) => act(async () => { resolve(value) }),
      reject: () => act(async () => { reject(new Error('network down')) }),
    }
  }

  beforeEach(() => {
    mockApi.getWatchlists.mockResolvedValue([watchlist, familyList])
    mockApi.getRecommendations.mockResolvedValue([reloaded, revolutions])
    mockApi.findOrCreateTitle.mockResolvedValue(42)
    mockApi.addToWatchlist.mockResolvedValue({ id: 90, status: 'WANT_TO_WATCH' })
  })

  it('shows "More Like This" only with the new list\'s statuses, once they load', async () => {
    const family = hold<WatchlistEntryResponse[]>()
    mockApi.getWatchlistEntries.mockImplementation((id: number) =>
      id === 1 ? Promise.resolve([reloadedEntry]) : family.promise)
    renderPage()
    fireEvent.click(await screen.findByRole('tab', { name: 'More Like This' }))
    await screen.findByRole('link', { name: 'The Matrix Reloaded' })
    expect(card('The Matrix Reloaded').getByRole('button', { name: /^Status: Watched/ })).toBeInTheDocument()

    switchTo(2)
    expect(screen.queryByRole('link', { name: 'The Matrix Reloaded' })).not.toBeInTheDocument()

    await family.resolve([revolutionsEntry])
    expect(card('The Matrix Revolutions').getByRole('button', { name: /^Status: Watching/ })).toBeInTheDocument()

    fireEvent.click(card('The Matrix Reloaded').getByRole('button', { name: 'Add to watchlist' }))
    await card('The Matrix Reloaded').findByRole('button', { name: /^Status: Want to Watch/ })
    expect(mockApi.addToWatchlist).toHaveBeenCalledExactlyOnceWith(2, 42, 'WANT_TO_WATCH')
  })

  it.each(['resolve', 'reject'] as const)('ignores its own add when it settles after a switch (%s)', async how => {
    const add = hold<{ id: number; status: string }>()
    mockApi.addToWatchlist.mockReturnValue(add.promise)
    renderPage()
    await waitFor(() => expect(heroAdd()).toBeEnabled())
    fireEvent.click(heroAdd()!)
    await waitFor(() => expect(mockApi.addToWatchlist).toHaveBeenCalled())

    switchTo(2)
    await waitFor(() => expect(heroAdd()).toBeEnabled())
    await (how === 'resolve' ? add.resolve({ id: 90, status: 'WANT_TO_WATCH' }) : add.reject())

    expect(heroAdd()).toBeEnabled()
    expect(screen.queryByRole('button', { name: /^Status:/ })).not.toBeInTheDocument()
    expect(screen.queryByText('Failed to add. Try again.')).not.toBeInTheDocument()
  })

  it('ignores its own failed status change after a switch', async () => {
    const change = hold<void>()
    mockApi.updateWatchlistEntry.mockReturnValue(change.promise)
    mockApi.getWatchlistEntries.mockImplementation((id: number) => Promise.resolve(id === 1 ? [matrixEntry] : []))
    // The page's own picker is hidden for a title on the list
    function Switcher() {
      const { selectWatchlist } = useWatchlists()
      return <button onClick={() => selectWatchlist(2)}>Go to Family</button>
    }
    render(
      <MemoryRouter initialEntries={['/title/movie/tmdb/603']}>
        <WatchlistProvider>
          <Switcher />
          <Routes>
            <Route path="/title/:type/:source/:externalId" element={<TitleDetailPage />} />
          </Routes>
        </WatchlistProvider>
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByRole('button', { name: /^Status: Watched/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Watching' }))
    fireEvent.click(screen.getByRole('button', { name: 'Go to Family' }))
    await waitFor(() => expect(heroAdd()).toBeEnabled())
    await change.reject()

    expect(heroAdd()).toBeEnabled()
    expect(screen.queryByRole('button', { name: /^Status:/ })).not.toBeInTheDocument()
  })
})
