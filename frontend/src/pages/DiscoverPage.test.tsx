import { useLayoutEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import DiscoverPage from './DiscoverPage'
import { useWatchlists, WatchlistProvider } from '../contexts/WatchlistContext'
import type { ApiClient } from '../services/api'
import type { MemberRole, GenreCatalog, SuggestionShelf, TitleSearchResponse, WatchlistMemberResponse, WatchlistResponse } from '../types/api'

// Mock at the service layer (#287 convention): the page gets a fake ApiClient
// through useApi; the real WatchlistProvider runs on top of the same fake.
const mockApi = {
  getMe: vi.fn(),
  getWatchProviders: vi.fn(),
  getWatchlists: vi.fn(),
  getWatchlistEntries: vi.fn(),
  getSuggestions: vi.fn(),
  dismissSuggestion: vi.fn(),
  undoDismissSuggestion: vi.fn(),
  searchTitles: vi.fn(),
  getGenres: vi.fn(),
  browseByGenre: vi.fn(),
  findOrCreateTitle: vi.fn(),
  addToWatchlist: vi.fn(),
  updateWatchlistEntry: vi.fn(),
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

function makeTitle(
  externalId: string,
  name: string,
  overrides: Partial<TitleSearchResponse> = {},
): TitleSearchResponse {
  return {
    externalId,
    externalSource: 'tmdb',
    type: 'TV',
    name,
    overview: null,
    releaseDate: null,
    posterUrl: null,
    ...overrides,
  }
}

// TMDB's real split: Comedy (35) is in both catalogs, Romance and Science Fiction
// are movie-only, and TV's nearest equivalent is a different genre with a
// different id (#384)
const genreCatalog: GenreCatalog = {
  movie: [
    { id: 35, name: 'Comedy' },
    { id: 10749, name: 'Romance' },
    { id: 878, name: 'Science Fiction' },
  ],
  tv: [
    { id: 35, name: 'Comedy' },
    { id: 10765, name: 'Sci-Fi & Fantasy' },
  ],
}

const severance = makeTitle('101', 'Severance')
const dark = makeTitle('102', 'Dark')

const shelf: SuggestionShelf = {
  reason: 'Because you like Sci-Fi',
  titles: [severance, dark],
  kind: 'GENRE_PROFILE',
  providerFiltered: false,
}

function renderPage() {
  return render(
    <MemoryRouter>
      <WatchlistProvider>
        <DiscoverPage />
      </WatchlistProvider>
    </MemoryRouter>,
  )
}

async function renderWithShelves() {
  renderPage()
  await screen.findByText('Severance')
}

function dismiss(name: string) {
  fireEvent.click(screen.getByRole('button', { name: `Not interested in ${name}` }))
}

beforeEach(() => {
  vi.clearAllMocks()
  mockApi.getMe.mockResolvedValue({
    id: 1,
    email: 'user@example.com',
    displayName: 'Test User',
    watchRegion: null,
    watchProviderIds: null,
  })
  mockApi.getWatchlists.mockResolvedValue([watchlist])
  mockApi.getWatchlistEntries.mockResolvedValue([])
  mockApi.getSuggestions.mockResolvedValue([shelf])
  mockApi.dismissSuggestion.mockResolvedValue(undefined)
  mockApi.undoDismissSuggestion.mockResolvedValue(undefined)
  mockApi.searchTitles.mockResolvedValue({ titles: [], people: [] })
  // Without these two the page's own effects throw synchronously and every test in
  // this file dies on "api.getGenres is not a function" (the #382 failure mode)
  mockApi.getGenres.mockResolvedValue(genreCatalog)
  mockApi.browseByGenre.mockResolvedValue([])
})

afterEach(() => {
  vi.useRealTimers()
})

describe('DiscoverPage suggestion dismissal (#268)', () => {
  it('removes the tile optimistically and records the dismissal', async () => {
    await renderWithShelves()

    dismiss('Severance')

    // Gone immediately, before the API call settles
    expect(screen.queryByText('Severance')).not.toBeInTheDocument()
    expect(screen.getByText('Dark')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(/won’t suggest “Severance” again/)
    await waitFor(() => expect(mockApi.dismissSuggestion).toHaveBeenCalledWith('101'))
  })

  it('restores the tile and reverses the dismissal on Undo', async () => {
    await renderWithShelves()
    dismiss('Severance')

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    expect(screen.getByText('Severance')).toBeInTheDocument()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    await waitFor(() => expect(mockApi.undoDismissSuggestion).toHaveBeenCalledWith('101'))
  })

  it('reverts the removal when the dismissal API call fails', async () => {
    mockApi.dismissSuggestion.mockRejectedValue(new Error('network down'))
    await renderWithShelves()

    dismiss('Severance')
    expect(screen.queryByText('Severance')).not.toBeInTheDocument()

    // The dismissal never landed — the tile and snackbar roll back
    await waitFor(() => expect(screen.getByText('Severance')).toBeInTheDocument())
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  it('hides the tile again when the undo API call fails', async () => {
    mockApi.undoDismissSuggestion.mockRejectedValue(new Error('network down'))
    await renderWithShelves()
    dismiss('Severance')

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(screen.getByText('Severance')).toBeInTheDocument()

    // The dismissal still stands server-side
    await waitFor(() => expect(screen.queryByText('Severance')).not.toBeInTheDocument())
  })

  it('hides the undo snackbar after 6 seconds', async () => {
    vi.useFakeTimers()
    renderPage()
    // Flush the provider + suggestions promise chains without real timers
    await act(async () => {})
    await act(async () => {})
    expect(screen.getByText('Severance')).toBeInTheDocument()

    dismiss('Severance')
    expect(screen.getByRole('status')).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(6000)
    })

    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    expect(screen.queryByText('Severance')).not.toBeInTheDocument()
    expect(mockApi.dismissSuggestion).toHaveBeenCalledWith('101')
  })
})

describe('DiscoverPage "what can we both watch" shelf (#322)', () => {
  const bothWatch: SuggestionShelf = {
    reason: 'What you can both watch',
    titles: [makeTitle('201', 'The Bear')],
    kind: 'BOTH_WATCH',
    providerFiltered: true,
  }

  it('leads the page, ahead of shelves the backend built first', async () => {
    // The backend builds BOTH_WATCH after FRANCHISE and returns it in build order;
    // the page is what puts the household's question at the top
    const franchise: SuggestionShelf = {
      reason: 'Next in the Dune Collection',
      titles: [makeTitle('301', 'Dune: Part Two')],
      kind: 'FRANCHISE',
      providerFiltered: false,
    }
    mockApi.getSuggestions.mockResolvedValue([franchise, bothWatch, shelf])

    renderPage()
    await screen.findByText('The Bear')

    const headings = screen
      .getAllByText(/What you can both watch|Next in the Dune Collection|Because you like Sci-Fi/)
      .map(el => el.textContent)
    expect(headings[0]).toContain('What you can both watch')
    expect(headings[1]).toContain('Next in the Dune Collection')
  })

  it('says the titles are on shared services, not "your" services', async () => {
    mockApi.getSuggestions.mockResolvedValue([bothWatch, shelf])

    renderPage()
    await screen.findByText('The Bear')

    expect(screen.getByText('On services you share')).toBeInTheDocument()
    expect(screen.queryByText('On your services')).not.toBeInTheDocument()
  })
})

describe('DiscoverPage "People" row on actor search (#356)', () => {
  function person(id: number, name: string, profileUrl: string | null = null) {
    return { id, name, profileUrl }
  }

  function renderSearch() {
    return render(
      <MemoryRouter initialEntries={['/?q=leo']}>
        <WatchlistProvider>
          <DiscoverPage />
        </WatchlistProvider>
      </MemoryRouter>,
    )
  }

  it('shows a People row above the title results, linking to the person page', async () => {
    mockApi.searchTitles.mockResolvedValue({
      titles: [makeTitle('27205', 'Inception')],
      people: [person(6193, 'Leonardo DiCaprio', 'https://img/leo.jpg')],
    })

    const { container } = renderSearch()

    const link = await screen.findByRole('link', { name: /Leonardo DiCaprio/ })
    expect(link).toHaveAttribute('href', '/person/6193')

    // People row is rendered before the title grid in the DOM.
    const peopleRow = container.querySelector('.people-row')!
    const titleGrid = container.querySelector('.title-grid')!
    expect(peopleRow).toBeTruthy()
    expect(titleGrid).toBeTruthy()
    expect(peopleRow.compareDocumentPosition(titleGrid))
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('renders at most 4 person tiles even when more come back (CSS caps to 2 on mobile)', async () => {
    mockApi.searchTitles.mockResolvedValue({
      titles: [],
      people: [
        person(1, 'Actor One'),
        person(2, 'Actor Two'),
        person(3, 'Actor Three'),
        person(4, 'Actor Four'),
        person(5, 'Actor Five'),
        person(6, 'Actor Six'),
      ],
    })

    const { container } = renderSearch()

    await screen.findByText('Actor One')
    expect(container.querySelectorAll('.people-row-item')).toHaveLength(4)
    // The 2-vs-4 split is a CSS media query, not asserted here.
    expect(screen.queryByText('Actor Five')).not.toBeInTheDocument()
  })
})

describe('DiscoverPage genre browse (#384)', () => {
  const romcom = makeTitle('501', 'Notting Hill', { type: 'MOVIE', genreIds: [35, 10749] })
  const comedy = makeTitle('502', 'Groundhog Day', { type: 'MOVIE', genreIds: [35] })

  function renderAt(path: string) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <WatchlistProvider>
          <DiscoverPage />
        </WatchlistProvider>
      </MemoryRouter>,
    )
  }

  // The catalog fetch is what makes the trigger appear, so every flow waits on it.
  // The name regex covers all three trigger labels (#398): "Genres" with nothing
  // selected, "Movies • Comedy" / "TV • 3 Genres" once something is.
  async function openPanel() {
    fireEvent.click(await screen.findByRole('button', { name: /^(Genres|Movies •|TV •)/ }))
  }

  function tick(name: string) {
    fireEvent.click(screen.getByRole('checkbox', { name }))
  }

  it('issues one browse request on Apply, not one per checkbox', async () => {
    mockApi.browseByGenre.mockResolvedValue([romcom])
    renderAt('/')
    await openPanel()

    tick('Comedy')
    tick('Romance')
    // Deferred commit (#382): ticking a box must not query. This is the assertion
    // that keeps a five-genre selection from costing five TMDB round trips.
    expect(mockApi.browseByGenre).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))

    await screen.findByText('Notting Hill')
    expect(mockApi.browseByGenre).toHaveBeenCalledTimes(1)
    expect(mockApi.browseByGenre).toHaveBeenCalledWith(1, 'MOVIE', [35, 10749], 1)
  })

  it('renders the browse grid instead of the shelves, and never fetches both', async () => {
    mockApi.browseByGenre.mockResolvedValue([romcom])

    renderAt('/?genres=35,10749&medium=MOVIE')

    await screen.findByText('Notting Hill')
    // The shelves' own titles are gone, and the shelf compute was never asked for:
    // it costs a compute and records impressions that sink those titles tomorrow
    expect(screen.queryByText('Severance')).not.toBeInTheDocument()
    expect(mockApi.getSuggestions).not.toHaveBeenCalled()
  })

  it('goes back to the shelves when the genres are cleared', async () => {
    mockApi.browseByGenre.mockResolvedValue([romcom])
    renderAt('/?genres=35&medium=MOVIE')
    await screen.findByText('Notting Hill')

    await openPanel()
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))

    await screen.findByText('Severance')
    expect(screen.queryByText('Notting Hill')).not.toBeInTheDocument()
  })

  it('appends the next page on Load more and stops at the depth cap', async () => {
    mockApi.browseByGenre.mockImplementation((_wl: number, _type: string, _ids: number[], page: number) =>
      Promise.resolve([makeTitle(`p${page}`, `Page ${page} Title`, { type: 'MOVIE' })]))

    renderAt('/?genres=35&medium=MOVIE')
    await screen.findByText('Page 1 Title')

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    await screen.findByText('Page 2 Title')
    // Appends, doesn't replace
    expect(screen.getByText('Page 1 Title')).toBeInTheDocument()
    expect(mockApi.browseByGenre).toHaveBeenLastCalledWith(1, 'MOVIE', [35], 2)

    // Pages 3–6, then the button is gone: the endpoint rejects page 7, so asking
    // for it would be a guaranteed 400
    for (const page of [3, 4, 5, 6]) {
      fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
      await screen.findByText(`Page ${page} Title`)
    }
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
    expect(mockApi.browseByGenre).toHaveBeenCalledTimes(6)
  })

  it('hides Load more when a page comes back empty', async () => {
    mockApi.browseByGenre.mockImplementation((_wl: number, _type: string, _ids: number[], page: number) =>
      Promise.resolve(page === 1 ? [romcom] : []))

    renderAt('/?genres=35&medium=MOVIE')
    await screen.findByText('Notting Hill')

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))

    // A narrow AND runs out of TMDB pages long before the cap
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument())
    expect(screen.getByText('Notting Hill')).toBeInTheDocument()
  })

  it('re-queries the other medium and offers that catalog’s real genre names, only on Apply (#398)', async () => {
    mockApi.browseByGenre.mockResolvedValue([romcom])
    renderAt('/?genres=35&medium=MOVIE')
    await screen.findByText('Notting Hill')
    expect(mockApi.browseByGenre).toHaveBeenCalledTimes(1)

    await openPanel()
    fireEvent.click(screen.getByRole('button', { name: 'TV' }))

    // TMDB's TV catalog, not the movie one: "Sci-Fi & Fantasy" (10765) rather than
    // "Science Fiction" (878). Mapping between them is exactly what the switch avoids.
    expect(screen.getByRole('checkbox', { name: 'Sci-Fi & Fantasy' })).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Science Fiction' })).not.toBeInTheDocument()
    // Comedy (35) is shared, so it survives the switch checked — nothing to drop
    expect(screen.getByRole('checkbox', { name: 'Comedy' })).toBeChecked()
    // The medium toggle is under the same deferred-commit rule as a checkbox
    // (#382): clicking it alone must not re-fire the request.
    expect(mockApi.browseByGenre).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))

    await waitFor(() =>
      expect(mockApi.browseByGenre).toHaveBeenLastCalledWith(1, 'TV', [35], 1))
  })

  it('drops a drafted genre that doesn’t exist in the other medium and names it in a notice', async () => {
    mockApi.browseByGenre.mockResolvedValue([romcom])
    renderAt('/?genres=35,10749&medium=MOVIE')
    await screen.findByText('Notting Hill')

    await openPanel()
    expect(screen.getByRole('checkbox', { name: 'Romance' })).toBeChecked()

    fireEvent.click(screen.getByRole('button', { name: 'TV' }))

    // Romance (10749) has no TV equivalent — TMDB doesn't publish a Romance ↔
    // Sci-Fi & Fantasy style mapping, so it's dropped rather than guessed at.
    expect(screen.queryByRole('checkbox', { name: 'Romance' })).not.toBeInTheDocument()
    expect(screen.getByText(/Kept Comedy · Romance isn’t a TV genre/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))

    await waitFor(() =>
      expect(mockApi.browseByGenre).toHaveBeenLastCalledWith(1, 'TV', [35], 1))
  })

  it('explains itself when every selected genre belongs to the other medium', async () => {
    // Romance is movie-only; TMDB's TV catalog has no equivalent at all
    renderAt('/?genres=10749&medium=TV')

    expect(await screen.findByText(/aren’t in TMDB’s TV catalog/)).toBeInTheDocument()
    expect(mockApi.browseByGenre).not.toHaveBeenCalled()
    // Not silently the shelves either — something was asked for and wasn't answered
    expect(screen.queryByText('Severance')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Clear genres' }))
    await screen.findByText('Severance')
  })

  it('scopes the search to the selected medium and filters by genre client-side (#398)', async () => {
    mockApi.searchTitles.mockResolvedValue({
      titles: [romcom, comedy],
      people: [],
    })

    renderAt('/?q=love&genres=35,10749&medium=MOVIE')

    // Both are comedies; only one is also a romance
    await screen.findByText('Notting Hill')
    expect(screen.queryByText('Groundhog Day')).not.toBeInTheDocument()
    // A committed selection scopes the search server-side to its medium (#398) —
    // the old client-only AND was inconsistent per genre (Comedy, shared, left both
    // mediums in; Science Fiction, movie-only, silently dropped every TV result)
    expect(mockApi.searchTitles).toHaveBeenCalledWith('love', 'MOVIE')
    expect(mockApi.browseByGenre).not.toHaveBeenCalled()
  })

  it('says "no results in those genres", naming the medium, rather than showing an empty page', async () => {
    mockApi.searchTitles.mockResolvedValue({ titles: [comedy], people: [] })

    renderAt('/?q=day&genres=35,10749&medium=MOVIE')

    expect(await screen.findByText(/No movie results for “day” in Comedy \+ Romance/))
      .toBeInTheDocument()

    // One click out of the dead end, and the unfiltered result — including the
    // People row it would otherwise skip — is back
    fireEvent.click(screen.getByRole('button', { name: 'Search everything' }))
    await screen.findByText('Groundhog Day')
  })

  it('keeps ?genres= while typing in the search box', async () => {
    mockApi.browseByGenre.mockResolvedValue([romcom])
    mockApi.searchTitles.mockResolvedValue({ titles: [romcom], people: [] })
    renderAt('/?genres=35,10749&medium=MOVIE')
    await screen.findByText('Notting Hill')

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search movies' }), { target: { value: 'love' } })

    // The genre scope survives: writing ?q= used to replace the whole query string
    // and drop the selection on every keystroke
    await waitFor(() => expect(mockApi.searchTitles).toHaveBeenCalledWith('love', 'MOVIE'))
    expect(screen.getByRole('button', { name: /Movies • 2 Genres/ })).toBeInTheDocument()
  })

  // ⚠️ This pins the #305 *property*, not the `browseSeeded` flag: the seed rides the
  // same Promise.all that produces the titles, so tiles structurally cannot paint
  // first and the test still passes with the gate deleted (verified). Same shape as
  // #363 — the gate stays as belt-and-braces, but don't read this as covering it.
  it('holds the tiles until the watchlist reconcile has landed (#305)', async () => {
    let resolveEntries: (entries: never[]) => void = () => {}
    mockApi.browseByGenre.mockResolvedValue([romcom])
    mockApi.getWatchlistEntries.mockImplementation(() =>
      new Promise(resolve => { resolveEntries = resolve as (entries: never[]) => void }))

    renderAt('/?genres=35&medium=MOVIE')

    // The browse response has landed but the entries haven't: painting now would let
    // the later reconcile revert an optimistic add to "+"
    await waitFor(() => expect(mockApi.browseByGenre).toHaveBeenCalled())
    expect(screen.queryByText('Notting Hill')).not.toBeInTheDocument()

    resolveEntries([])
    await screen.findByText('Notting Hill')
  })

  it('leaves the shelves and the search alone when no genres are selected', async () => {
    mockApi.searchTitles.mockResolvedValue({ titles: [comedy], people: [] })

    renderAt('/')
    await screen.findByText('Severance')
    expect(mockApi.browseByGenre).not.toHaveBeenCalled()

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search movies and TV shows' }), { target: { value: 'day' } })

    await screen.findByText('Groundhog Day')
    expect(mockApi.browseByGenre).not.toHaveBeenCalled()
  })
})

// ── Provider-badge discoverability cues (#419) ─────────────────

const NETFLIX = { id: 8, name: 'Netflix', logoUrl: 'https://img/netflix.jpg', displayPriority: 1 }

function configureServices() {
  mockApi.getMe.mockResolvedValue({
    id: 1,
    email: 'user@example.com',
    displayName: 'Test User',
    watchRegion: 'US',
    watchProviderIds: [8],
  })
  mockApi.getWatchProviders.mockResolvedValue([NETFLIX])
}

describe('DiscoverPage provider-badge discoverability (#419)', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('explains what a badge means alongside the attribution when services are configured', async () => {
    configureServices()
    await renderWithShelves()

    await screen.findByText(/Logos show titles on your streaming services/)
    expect(screen.getByRole('link', { name: 'JustWatch' })).toBeInTheDocument()
    // With services configured, the setup pointer must never appear
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })

  it('points to Profile when no services are configured', async () => {
    // Default beforeEach state: getMe resolves unconfigured
    await renderWithShelves()

    const pointer = await screen.findByRole('note')
    expect(pointer).toHaveTextContent(/Set your streaming services on Profile/)
    expect(within(pointer).getByRole('link', { name: 'Profile' })).toHaveAttribute('href', '/profile')
    expect(screen.queryByText(/Logos show titles on your streaming services/)).not.toBeInTheDocument()
  })

  it('dismisses the pointer and remembers it across renders', async () => {
    await renderWithShelves()

    const pointer = await screen.findByRole('note')
    fireEvent.click(within(pointer).getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('note')).not.toBeInTheDocument()

    // Persisted, so a fresh mount keeps it hidden
    renderPage()
    await waitFor(() => expect(mockApi.getMe).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('note')).not.toBeInTheDocument()
  })
})

describe('DiscoverPage roles (#449)', () => {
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

  it('gives a viewer read-only cards, and says why', async () => {
    givenSharedList('VIEWER')
    await renderWithShelves()

    expect(await screen.findByText(NOTE)).toBeInTheDocument()
    expect(screen.getByText('Viewing:')).toBeInTheDocument()
    expect(screen.queryByText('Adding to:')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add to watchlist' })).not.toBeInTheDocument()
  })

  it('names the search box and the list picker (#452)', async () => {
    givenSharedList('EDITOR')
    await renderWithShelves()

    expect(await screen.findByRole('combobox', { name: 'Adding to:' })).toBeInTheDocument()
    expect(screen.getByRole('searchbox', { name: 'Search movies and TV shows' })).toBeInTheDocument()
  })

  it('shows an editor the controls and no note', async () => {
    givenSharedList('EDITOR')
    await renderWithShelves()

    expect(await screen.findByText('Adding to:')).toBeInTheDocument()
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Add to watchlist' }).length).toBeGreaterThan(0)
  })

  it('gives a viewer read-only search results', async () => {
    givenSharedList('VIEWER')
    mockApi.searchTitles.mockResolvedValue({ titles: [makeTitle('201', 'Andor')], people: [] })
    await renderWithShelves()

    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'andor' } })

    expect(await screen.findByText('Andor')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add to watchlist' })).not.toBeInTheDocument()
  })

  it('gives a viewer read-only genre results', async () => {
    givenSharedList('VIEWER')
    mockApi.getGenres.mockResolvedValue(genreCatalog)
    mockApi.browseByGenre.mockResolvedValue([makeTitle('202', 'Airplane!', { type: 'MOVIE' })])
    render(
      <MemoryRouter initialEntries={['/discover?genres=35&medium=MOVIE']}>
        <WatchlistProvider>
          <DiscoverPage />
        </WatchlistProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Airplane!')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add to watchlist' })).not.toBeInTheDocument()
  })
})

describe('DiscoverPage header (#463)', () => {
  const searchBox = () => screen.getByRole('searchbox', { name: 'Search movies and TV shows' })

  afterEach(() => vi.unstubAllGlobals())

  function givenPointer(kind: 'coarse' | 'fine') {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === `(pointer: ${kind})` }))
  }

  it('puts Genres in the same row as the search box', async () => {
    await renderWithShelves()

    const row = searchBox().closest('.library-filter-row')
    expect(row).toContainElement(await screen.findByRole('button', { name: /^Genres/ }))
  })

  it('uses a prompt short enough for the shared row', async () => {
    await renderWithShelves()

    expect(searchBox()).toHaveAttribute('placeholder', 'Search titles…')
  })

  it('does not focus search on a touch device', async () => {
    givenPointer('coarse')
    await renderWithShelves()

    expect(searchBox()).not.toHaveFocus()
  })

  it('focuses search on a device with a mouse', async () => {
    givenPointer('fine')
    await renderWithShelves()

    expect(searchBox()).toHaveFocus()
  })
})

describe('DiscoverPage add confirmation (#462)', () => {
  beforeEach(() => {
    mockApi.findOrCreateTitle.mockResolvedValue(42)
    mockApi.addToWatchlist.mockResolvedValue({ id: 9, status: 'WANT_TO_WATCH' })
    mockApi.updateWatchlistEntry.mockResolvedValue(undefined)
  })

  it('says where a title was added with one tap, and changes its status', async () => {
    await renderWithShelves()

    fireEvent.click(screen.getAllByRole('button', { name: 'Add to watchlist' })[0])
    expect(await screen.findByText('Added Severance to My List · Want to Watch')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Change status of Severance' })).getByRole('button', { name: 'Watching' }))

    expect(await screen.findByText('Added Severance to My List · Watching')).toBeInTheDocument()
    expect(mockApi.updateWatchlistEntry).toHaveBeenCalledExactlyOnceWith(1, 9, 'WATCHING')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('keeps Undo for a title just dismissed', async () => {
    await renderWithShelves()
    dismiss('Dark')
    fireEvent.click(screen.getByRole('button', { name: 'Add to watchlist' }))

    expect(await screen.findByText('Added Severance to My List · Want to Watch')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
  })
})

describe('DiscoverPage while loading (#468)', () => {
  const never = () => new Promise<never>(() => {})
  const grid = () => document.querySelector('.placeholder-grid')
  const shelves = () => document.querySelectorAll('.placeholder-shelf')
  const search = (text: string) =>
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: text } })

  it('shows shelves while suggestions load, and says so once', async () => {
    mockApi.getSuggestions.mockImplementation(never)
    renderPage()

    await waitFor(() => expect(mockApi.getSuggestions).toHaveBeenCalled())
    expect(shelves().length).toBeGreaterThan(1)
    expect(await screen.findByText('Loading suggestions…')).toBe(screen.getByRole('status'))
  })

  it('shows none once there are no suggestions, or without a list', async () => {
    mockApi.getSuggestions.mockResolvedValue([])
    const view = renderPage()
    await waitFor(() => expect(shelves()).toHaveLength(0))
    view.unmount()

    mockApi.getWatchlists.mockResolvedValue([])
    renderPage()
    await waitFor(() => expect(shelves()).toHaveLength(0))
  })

  it('shows a grid while browsing genres loads', async () => {
    mockApi.browseByGenre.mockImplementation(never)
    render(
      <MemoryRouter initialEntries={['/discover?genres=35&medium=MOVIE']}>
        <WatchlistProvider><DiscoverPage /></WatchlistProvider>
      </MemoryRouter>,
    )

    expect(await screen.findByText('Finding Comedy…')).toBe(screen.getByRole('status'))
    expect(grid()).toBeInTheDocument()
    expect(shelves()).toHaveLength(0)
  })

  it('shows a grid for a first search, from the first letter', async () => {
    await renderWithShelves()
    mockApi.searchTitles.mockImplementation(never)

    search('dune')

    expect(grid()).toBeInTheDocument()
    expect(await screen.findByText('Searching…')).toBe(screen.getByRole('status'))
  })

  it('keeps the results on screen while a changed search loads', async () => {
    await renderWithShelves()
    mockApi.searchTitles.mockResolvedValue({ titles: [makeTitle('1', 'Dune')], people: [] })
    search('dune')
    expect(await screen.findByText('Dune')).toBeInTheDocument()
    expect(grid()).toBeNull()

    mockApi.searchTitles.mockImplementation(never)
    search('dune p')
    await screen.findByText('Searching…')

    expect(screen.getByText('Dune')).toBeInTheDocument()
    expect(grid()).toBeNull()
  })

  it('shows only the error when a search fails', async () => {
    await renderWithShelves()
    mockApi.searchTitles.mockRejectedValue(new Error('down'))
    search('dune')

    expect(await screen.findByText('Search failed. Please try again.')).toBeInTheDocument()
    expect(grid()).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('DiscoverPage switching lists (#473)', () => {
  const familyList: WatchlistResponse = { ...watchlist, id: 2, name: 'Family', isDefault: false }
  const entry = (id: number, title: TitleSearchResponse, status: string) =>
    ({ id, externalId: title.externalId, externalSource: 'tmdb', type: title.type, status })

  function renderAt(path: string) {
    return render(
      <MemoryRouter initialEntries={[path]}>
        <WatchlistProvider>
          <DiscoverPage />
        </WatchlistProvider>
      </MemoryRouter>,
    )
  }
  const switchTo = (id: number) =>
    fireEvent.change(screen.getByRole('combobox', { name: 'Adding to:' }), { target: { value: String(id) } })
  const card = (name: string) => within(screen.getByRole('link', { name }).closest('article')!)

  beforeEach(() => {
    mockApi.getWatchlists.mockResolvedValue([watchlist, familyList])
    mockApi.findOrCreateTitle.mockResolvedValue(42)
    mockApi.addToWatchlist.mockResolvedValue({ id: 90, status: 'WANT_TO_WATCH' })
  })

  it.each([
    ['shelves', '/'],
    ['genre results', '/?genres=35&medium=MOVIE'],
  ])('shows only the new list\'s statuses in %s', async (_name, path) => {
    mockApi.browseByGenre.mockResolvedValue([severance, dark])
    mockApi.getWatchlistEntries.mockImplementation(async (id: number) => (id === 2 ? [entry(80, dark, 'WATCHING')] : []))
    renderAt(path)
    await screen.findByText('Severance')
    fireEvent.click(card('Severance').getByRole('button', { name: 'Add to watchlist' }))
    await card('Severance').findByRole('button', { name: /^Status: Want to Watch/ })

    switchTo(2)
    await screen.findByRole('button', { name: /^Status: Watching/ })
    expect(card('Dark').getByRole('button', { name: /^Status: Watching/ })).toBeInTheDocument()

    fireEvent.click(card('Severance').getByRole('button', { name: 'Add to watchlist' }))
    await card('Severance').findByRole('button', { name: /^Status: Want to Watch/ })
    expect(mockApi.addToWatchlist).toHaveBeenLastCalledWith(2, 42, 'WANT_TO_WATCH')
  })

  it.each(['resolves', 'rejects'] as const)('ignores a "Load more" that %s after a switch', async how => {
    let settle: () => void = () => {}
    mockApi.browseByGenre.mockImplementation((list: number, _type: string, _ids: number[], page: number) => {
      const titles = [makeTitle(`${list}-${page}`, `List ${list} page ${page}`, { type: 'MOVIE' })]
      if (list === 2 || page === 1) return Promise.resolve(titles)
      return new Promise((resolve, reject) => {
        settle = how === 'resolves' ? () => resolve(titles) : () => reject(new Error('network down'))
      })
    })
    renderAt('/?genres=35&medium=MOVIE')
    await screen.findByText('List 1 page 1')
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))

    switchTo(2)
    await screen.findByText('List 2 page 1')
    expect(screen.getByRole('button', { name: 'Load more' })).toBeEnabled()
    await act(async () => { settle() })
    expect(screen.queryByText('List 1 page 2')).not.toBeInTheDocument()
    expect(screen.queryByText(/Couldn’t load more/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('List 2 page 2')).toBeInTheDocument()
  })

  // Runs in the same commit as the new selection, before the page's effects react to it
  function SwitchProbe({ onSwitch }: { onSwitch: () => void }) {
    const { selectedWatchlistId } = useWatchlists()
    useLayoutEffect(() => { onSwitch() }, [onSwitch, selectedWatchlistId])
    return null
  }

  it.each([
    ['shelves', '/'],
    ['genre results', '/?genres=35&medium=MOVIE'],
    ['search results', '/?q=se'],
  ])('takes %s away at once, not one frame after the switch', async (_name, path) => {
    mockApi.browseByGenre.mockResolvedValue([severance])
    mockApi.searchTitles.mockResolvedValue({ titles: [severance], people: [] })
    const cardShownAtSwitch: boolean[] = []
    const onSwitch = () => { cardShownAtSwitch.push(screen.queryByText('Severance') !== null) }
    render(
      <MemoryRouter initialEntries={[path]}>
        <WatchlistProvider>
          <DiscoverPage />
          <SwitchProbe onSwitch={onSwitch} />
        </WatchlistProvider>
      </MemoryRouter>,
    )
    await screen.findByText('Severance')
    cardShownAtSwitch.length = 0
    switchTo(2)

    expect(cardShownAtSwitch).toEqual([false])
    expect(await screen.findByText('Severance')).toBeInTheDocument()
  })

  it('holds search results until the new list\'s entries load', async () => {
    mockApi.searchTitles.mockResolvedValue({ titles: [severance, dark], people: [] })
    let resolveFamily: (entries: unknown[]) => void = () => {}
    mockApi.getWatchlistEntries.mockImplementation((id: number) => id === 1
      ? Promise.resolve([entry(70, severance, 'WATCHED')])
      : new Promise(resolve => { resolveFamily = resolve }))
    renderAt('/?q=se')
    await screen.findByText('Severance')

    switchTo(2)
    expect(screen.queryByText('Severance')).not.toBeInTheDocument()
    await waitFor(() => expect(mockApi.getWatchlistEntries).toHaveBeenLastCalledWith(2))
    await act(async () => { resolveFamily([entry(80, dark, 'WATCHING')]) })

    expect(card('Dark').getByRole('button', { name: /^Status: Watching/ })).toBeInTheDocument()
    expect(card('Severance').getByRole('button', { name: 'Add to watchlist' })).toBeInTheDocument()
  })

  it('ignores a search that finishes for the previous list', async () => {
    const held: Record<number, (entries: unknown[]) => void> = {}
    mockApi.searchTitles.mockResolvedValue({ titles: [severance], people: [] })
    mockApi.getWatchlistEntries.mockImplementation((id: number) => new Promise(resolve => { held[id] = resolve }))
    renderAt('/?q=se')
    await waitFor(() => expect(held[1]).toBeDefined())

    switchTo(2)
    await act(async () => { held[1]([]) })
    expect(screen.queryByText('Severance')).not.toBeInTheDocument()

    await waitFor(() => expect(held[2]).toBeDefined())
    await act(async () => { held[2]([entry(80, severance, 'WATCHING')]) })
    expect(card('Severance').getByRole('button', { name: /^Status: Watching/ })).toBeInTheDocument()
  })
})
