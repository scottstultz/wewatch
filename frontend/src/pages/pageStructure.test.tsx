import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from '../App'
import { createApiClient, getCurrentUser } from '../services/api'
import type { ApiClient } from '../services/api'
import { expectSoundHeadings, headingOutline } from '../test/headings'
import { makeBase64UrlToken } from '../test/jwt'
import type { TitleDetailResponse, TitleSearchResponse, WatchlistEntryResponse, WatchlistResponse } from '../types/api'

// Tab titles and headings (#454), through the real routes.
vi.mock('../services/api', async importOriginal => ({
  ...(await importOriginal<typeof import('../services/api')>()),
  getCurrentUser: vi.fn(),
  createApiClient: vi.fn(),
}))

const mockApi = {
  getWatchlists: vi.fn(),
  getWatchlistEntries: vi.fn(),
  getReturningEpisodes: vi.fn(),
  getTonightCandidates: vi.fn(),
  getTonightPicks: vi.fn(),
  getSuggestions: vi.fn(),
  getGenres: vi.fn(),
  browseByGenre: vi.fn(),
  searchTitles: vi.fn(),
  getMe: vi.fn(),
  getStats: vi.fn(),
  getWatchRegions: vi.fn(),
  getWatchProviders: vi.fn(),
  getPerson: vi.fn(),
  getTitleDetail: vi.fn(),
  getRecommendations: vi.fn(),
  getSeasons: vi.fn(),
  getSeasonDetail: vi.fn(),
  getEpisodeProgress: vi.fn(),
  findOrCreateTitle: vi.fn(),
  addToWatchlist: vi.fn(),
}

const watchlist: WatchlistResponse = {
  id: 1,
  name: 'My List',
  type: 'SHARED',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  members: [{ userId: 7, email: 'user@example.com', displayName: 'Test User', role: 'OWNER', joinedAt: '2026-01-01T00:00:00Z' }],
  isDefault: false,
}

function makeEntry(id: number, overrides: Partial<WatchlistEntryResponse> = {}): WatchlistEntryResponse {
  return {
    id,
    watchlistId: 1,
    addedByUserId: 7,
    titleId: id * 10,
    externalId: String(id),
    externalSource: 'tmdb',
    name: `Movie ${id}`,
    type: 'MOVIE',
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
    ...overrides,
  }
}

const show = makeEntry(10, { name: 'Severance', type: 'TV', externalId: '95396' })
const entries = [show, makeEntry(1), makeEntry(2), makeEntry(3)]

function makeSearchTitle(externalId: string, name: string): TitleSearchResponse {
  return { externalId, externalSource: 'tmdb', type: 'MOVIE', name, overview: null, releaseDate: null, posterUrl: null }
}

function makeDetail(overrides: Partial<TitleDetailResponse>): TitleDetailResponse {
  return {
    ...makeSearchTitle('603', 'The Matrix'),
    status: null,
    genres: [],
    voteAverage: null,
    voteCount: null,
    runtimeMinutes: null,
    seasonCount: null,
    seasons: null,
    watchRegion: null,
    watchProviders: [{ id: 8, name: 'Netflix', logoUrl: null, displayPriority: 1 }],
    titleId: null,
    myRating: null,
    cast: null,
    trailerUrl: null,
    ...overrides,
  }
}

function renderAt(path: string, signedIn = true) {
  if (signedIn) {
    localStorage.setItem('wewatch_token', makeBase64UrlToken({
      sub: '7', email: 'user@example.com', exp: Math.round(Date.now() / 1000) + 3600,
    }))
  }
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
}

const never = () => new Promise<never>(() => {})

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  sessionStorage.clear()
  document.title = 'WeWatch'
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.mocked(getCurrentUser).mockResolvedValue({
    id: 7, email: 'user@example.com', displayName: 'Test User', watchRegion: null, watchProviderIds: null,
  })
  vi.mocked(createApiClient).mockReturnValue(mockApi as unknown as ApiClient)
  mockApi.getWatchlists.mockResolvedValue([watchlist])
  mockApi.getWatchlistEntries.mockResolvedValue(entries)
  mockApi.getReturningEpisodes.mockResolvedValue([])
  mockApi.getTonightCandidates.mockResolvedValue([])
  mockApi.getTonightPicks.mockResolvedValue([])
  mockApi.getSuggestions.mockResolvedValue([
    { reason: 'Because you like Sci-Fi', titles: [makeSearchTitle('603', 'The Matrix')], kind: 'GENRE_PROFILE', providerFiltered: true },
  ])
  mockApi.getGenres.mockResolvedValue({ movie: [{ id: 35, name: 'Comedy' }], tv: [] })
  mockApi.browseByGenre.mockResolvedValue([makeSearchTitle('604', 'Airplane!')])
  mockApi.searchTitles.mockResolvedValue({ titles: [], people: [{ id: 1245, name: 'Keanu Reeves', profileUrl: null }] })
  mockApi.getMe.mockResolvedValue({ id: 7, watchRegion: null, watchProviderIds: null })
  mockApi.getStats.mockResolvedValue({
    moviesFinished: 0, showsFinished: 0, episodesFinished: 0, totalMinutes: 0, movieMinutes: 0,
    episodeMinutes: 0, itemsMissingRuntime: 0, genres: [],
  })
  mockApi.getWatchRegions.mockResolvedValue([])
  mockApi.getWatchProviders.mockResolvedValue([])
  mockApi.getPerson.mockResolvedValue({
    id: 1245, name: 'Keanu Reeves', biography: null, profileUrl: null, knownForDepartment: null,
    birthday: null, placeOfBirth: null, credits: [],
  })
  mockApi.getTitleDetail.mockResolvedValue(makeDetail({ overview: 'A hacker learns the truth.' }))
  mockApi.getRecommendations.mockResolvedValue([])
  mockApi.getSeasons.mockResolvedValue([
    { seasonNumber: 1, name: 'Season 1', episodeCount: 3, posterUrl: null, airDate: null },
  ])
  mockApi.getSeasonDetail.mockResolvedValue({
    seasonNumber: 1, name: 'Season 1', overview: null, posterUrl: null,
    episodes: [1, 2, 3].map(n => ({
      episodeNumber: n, name: `Episode ${n}`, overview: null, airDate: '2020-01-01', stillUrl: null, runtimeMinutes: 50,
    })),
  })
  mockApi.getEpisodeProgress.mockResolvedValue([])
  mockApi.findOrCreateTitle.mockResolvedValue(77)
  mockApi.addToWatchlist.mockResolvedValue(makeEntry(99, { externalId: '603', name: 'The Matrix', status: 'WANT_TO_WATCH' }))
})

describe('each page names itself (#454)', () => {
  it.each([
    ['/home', 'Home', 'Home', 'Recently added'],
    ['/discover', 'Discover', 'Find something to watch.', /Because you like Sci-Fi/],
    ['/library', 'Library', /My List/, 'Severance'],
    ['/stats', 'Stats', 'Everything My List has watched.', 'Where the time goes'],
    ['/profile', 'Profile', 'Your streaming services.', 'Streaming services'],
    ['/title/movie/tmdb/603', 'The Matrix', 'The Matrix', 'Where to watch'],
    ['/library/10?wl=1', 'Severance', 'Severance', 'Where to watch'],
    ['/person/1245', 'Keanu Reeves', 'Keanu Reeves', 'Keanu Reeves'],
  ])('%s', async (path, title, heading, loadedText) => {
    renderAt(path)
    await screen.findAllByText(loadedText)

    expect(await screen.findByRole('heading', { level: 1, name: heading })).toBeInTheDocument()
    await waitFor(() => expect(document.title).toBe(`${title} · WeWatch`))
    expectSoundHeadings()
  })

  it('/sign-in', () => {
    renderAt('/sign-in', false)
    expect(document.title).toBe('Sign in · WeWatch')
    expectSoundHeadings()
  })

  it.each([
    ['/title/movie/tmdb/603', 'Title details', mockApi.getTitleDetail],
    ['/library/10?wl=1', 'Show details', mockApi.getWatchlistEntries],
    ['/person/1245', 'Person details', mockApi.getPerson],
  ])('%s, while loading and after a failure', async (path, title, request) => {
    request.mockImplementation(never)
    const { unmount } = renderAt(path)
    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    expect(document.title).toBe(`${title} · WeWatch`)
    expectSoundHeadings()
    unmount()

    document.title = 'WeWatch'
    request.mockRejectedValue(new Error('down'))
    renderAt(path)
    await screen.findByText(/^Failed to load/)
    expect(screen.getByRole('heading', { level: 1, name: title })).toBeInTheDocument()
    expect(document.title).toBe(`${title} · WeWatch`)
    expectSoundHeadings()
  })

  it('follows the user from page to page', async () => {
    renderAt('/library')
    await waitFor(() => expect(document.title).toBe('Library · WeWatch'))
    fireEvent.click(await screen.findByRole('link', { name: 'Movie 1' }))
    // Named from the link, before the details arrive
    expect(document.title).toBe('Movie 1 · WeWatch')
    await waitFor(() => expect(document.title).toBe('The Matrix · WeWatch'))
    fireEvent.click(screen.getAllByRole('link', { name: 'Stats' })[0])
    await waitFor(() => expect(document.title).toBe('Stats · WeWatch'))
  })

  it('follows one title to another, which reuses the page', async () => {
    mockApi.getTitleDetail.mockImplementation(async (_source: string, id: string) =>
      id === '603'
        ? makeDetail({ overview: 'A hacker learns the truth.' })
        : makeDetail({ externalId: '604', name: 'The Matrix Reloaded' }))
    mockApi.getRecommendations.mockResolvedValue([makeSearchTitle('604', 'The Matrix Reloaded')])
    renderAt('/title/movie/tmdb/603')
    fireEvent.click(await screen.findByRole('tab', { name: 'More Like This' }))
    fireEvent.click(await screen.findByRole('link', { name: 'The Matrix Reloaded' }))

    await waitFor(() => expect(document.title).toBe('The Matrix Reloaded · WeWatch'))
    expect(screen.getByRole('heading', { level: 1, name: 'The Matrix Reloaded' })).toBeInTheDocument()
  })
})

describe('sections are headings under the page (#454)', () => {
  it('lists TV seasons and providers under the title', async () => {
    mockApi.getTitleDetail.mockResolvedValue(makeDetail({
      externalId: '95396', name: 'Severance', type: 'TV',
      seasons: [{ seasonNumber: 1, name: 'Season 1', episodeCount: 9, posterUrl: null, airDate: null }],
    }))
    renderAt('/title/tv/tmdb/95396')
    await screen.findByText('9 episodes')
    expect(headingOutline()).toEqual(expect.arrayContaining(['h1 Severance', 'h2 Where to watch', 'h2 Seasons']))
    expectSoundHeadings()
  })

  it('makes each Discover shelf a heading, with its chip kept apart in the name', async () => {
    renderAt('/discover')
    expect(await screen.findByRole('heading', { level: 2, name: 'Because you like Sci-Fi On your services' }))
      .toHaveTextContent('Because you like Sci-Fi On your services')
  })

  it('makes the genre results a heading', async () => {
    renderAt('/discover?genres=35&medium=MOVIE')
    expect(await screen.findByRole('heading', { level: 2, name: 'Comedy · Movies' })).toBeInTheDocument()
    expectSoundHeadings()
  })

  it('keeps People under the page heading in search results', async () => {
    renderAt('/discover')
    fireEvent.change(await screen.findByRole('searchbox'), { target: { value: 'keanu' } })
    expect(await screen.findByRole('heading', { level: 2, name: 'People' })).toBeInTheDocument()
    expectSoundHeadings()
  })
})

describe('dialog titles come right below the page heading (#454)', () => {
  const dialogTitle = (name: string | RegExp) =>
    within(screen.getAllByRole('dialog').at(-1)!).findByRole('heading', { level: 2, name })

  it('Manage list and its delete confirmation', async () => {
    renderAt('/library')
    fireEvent.click(await screen.findByRole('button', { name: 'Manage list' }))
    expect(await dialogTitle('My List')).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: 'Settings' })).toBeInTheDocument()
    expectSoundHeadings()

    fireEvent.click(screen.getByRole('button', { name: /delete/i }))
    expect(await dialogTitle(/^Delete/)).toBeInTheDocument()
    expectSoundHeadings()
  })

  it('Roll the dice', async () => {
    renderAt('/library?status=WATCHING')
    fireEvent.click(await screen.findByRole('button', { name: /Roll the dice/ }))
    expect(await dialogTitle('Roll the dice')).toBeInTheDocument()
    expectSoundHeadings()

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /roll/i }))
    expect(await dialogTitle(/Rolling|You should watch/)).toBeInTheDocument()
    expectSoundHeadings()
  })

  it('Pick for tonight', async () => {
    renderAt('/home')
    fireEvent.click(await screen.findByRole('button', { name: 'Pick for tonight' }))
    expect(await dialogTitle('Pick for tonight')).toBeInTheDocument()
    expectSoundHeadings()
  })

  it('Mark watched up to here', async () => {
    renderAt('/library/10?wl=1')
    fireEvent.click(await screen.findByRole('button', { name: 'Mark watched up to S1E3' }))
    expect(await dialogTitle(/./)).toBeInTheDocument()
    expectSoundHeadings()
  })

  it('Change status after adding', async () => {
    renderAt('/discover')
    fireEvent.click(await screen.findByRole('button', { name: /^Add/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Change' }))
    expect(await dialogTitle('The Matrix')).toBeInTheDocument()
    expectSoundHeadings()
  })
})
