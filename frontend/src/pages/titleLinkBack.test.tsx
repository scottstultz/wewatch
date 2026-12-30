import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import DiscoverPage from './DiscoverPage'
import HomePage from './HomePage'
import LibraryPage from './LibraryPage'
import ShowDetailPage from './ShowDetailPage'
import TitleDetailPage from './TitleDetailPage'
import { ReturningNotificationsProvider } from '../contexts/ReturningNotificationsContext'
import { WatchlistProvider } from '../contexts/WatchlistContext'
import type { ApiClient } from '../services/api'
import type { TitleSearchResponse, WatchlistEntryResponse, WatchlistResponse } from '../types/api'

// Opening a title from its link (#451) and coming back (#241), across the real pages.
const mockApi = {
  getWatchlists: vi.fn(),
  getWatchlistEntries: vi.fn(),
  getReturningEpisodes: vi.fn(),
  getTitleDetail: vi.fn(),
  getSuggestions: vi.fn(),
  getGenres: vi.fn(),
  getMe: vi.fn(),
  getTonightCandidates: vi.fn(),
  getSeasons: vi.fn(),
  getEpisodeProgress: vi.fn(),
}

vi.mock('../contexts/AuthContext', async importOriginal => ({
  ...(await importOriginal<typeof import('../contexts/AuthContext')>()),
  useApi: () => mockApi as unknown as ApiClient,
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

const matrix: TitleSearchResponse = {
  externalId: '603',
  externalSource: 'tmdb',
  type: 'MOVIE',
  name: 'The Matrix',
  overview: null,
  releaseDate: null,
  posterUrl: null,
}

const entry: WatchlistEntryResponse = {
  id: 10,
  watchlistId: 1,
  addedByUserId: 1,
  titleId: 7,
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

function LocationProbe() {
  const { pathname, search } = useLocation()
  return <span data-testid="location">{pathname + search}</span>
}

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <WatchlistProvider>
        <ReturningNotificationsProvider>
          <Routes>
            <Route path="/home" element={<HomePage />} />
            <Route path="/discover" element={<DiscoverPage />} />
            <Route path="/library" element={<LibraryPage />} />
            <Route path="/library/:entryId" element={<ShowDetailPage />} />
            <Route path="/title/:type/:source/:externalId" element={<TitleDetailPage />} />
          </Routes>
          <LocationProbe />
        </ReturningNotificationsProvider>
      </WatchlistProvider>
    </MemoryRouter>,
  )
}

async function openMatrix() {
  fireEvent.click((await screen.findAllByRole('link', { name: 'The Matrix' }))[0])
  await screen.findByRole('heading', { name: 'The Matrix' })
  expect(screen.getByTestId('location')).toHaveTextContent('/title/movie/tmdb/603')
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  mockApi.getWatchlists.mockResolvedValue([watchlist])
  mockApi.getWatchlistEntries.mockResolvedValue([entry])
  mockApi.getReturningEpisodes.mockResolvedValue([])
  // Never settles: the header paints from the link's own state meanwhile.
  mockApi.getTitleDetail.mockReturnValue(new Promise(() => {}))
  mockApi.getGenres.mockResolvedValue({ movie: [], tv: [] })
  mockApi.getMe.mockResolvedValue({ id: 1, watchRegion: null, watchProviderIds: null })
  mockApi.getSuggestions.mockResolvedValue([
    { reason: 'Because', titles: [matrix], kind: 'GENRE_PROFILE', providerFiltered: false },
  ])
})

describe('returning from a title opened by its link (#451)', () => {
  it('goes back to the same Library tab', async () => {
    renderAt('/library?status=WATCHED')
    await openMatrix()

    fireEvent.click(screen.getByRole('button', { name: 'Back to Library' }))

    expect(screen.getByTestId('location')).toHaveTextContent('/library?status=WATCHED')
  })

  it('goes back to the same sort and genres from a movie (#461)', async () => {
    renderAt('/library?status=WATCHED&genres=28&sort=name')
    await openMatrix()

    fireEvent.click(screen.getByRole('button', { name: 'Back to Library' }))

    expect(screen.getByTestId('location')).toHaveTextContent(/^\/library\?status=WATCHED&genres=28&sort=name$/)
  })

  it('goes back to the same sort and genres from a show (#461)', async () => {
    mockApi.getWatchlistEntries.mockResolvedValue([{ ...entry, type: 'TV' }])
    mockApi.getSeasons.mockResolvedValue([])
    mockApi.getEpisodeProgress.mockResolvedValue([])
    renderAt('/library?status=WATCHED&genres=28&sort=name')
    fireEvent.click(await screen.findByRole('link', { name: 'The Matrix' }))

    fireEvent.click(await screen.findByRole('button', { name: 'Back to Library' }))

    expect(screen.getByTestId('location')).toHaveTextContent(/^\/library\?status=WATCHED&genres=28&sort=name$/)
  })

  it('goes back to Home', async () => {
    renderAt('/home')
    await openMatrix()

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/home'))
  })

  it('goes back to Home from a movie picked for tonight (#456)', async () => {
    mockApi.getWatchlistEntries.mockResolvedValue([{ ...entry, status: 'WANT_TO_WATCH' }])
    mockApi.getTonightCandidates.mockResolvedValue([])
    renderAt('/home')
    fireEvent.click(await screen.findByRole('button', { name: 'Pick for tonight' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Pick a movie' }))
    fireEvent.click(screen.getByRole('link', { name: 'Open The Matrix' }))
    await screen.findByRole('heading', { name: 'The Matrix' })

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/home'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('goes back to the same Discover scroll position (#241)', async () => {
    renderAt('/discover')
    await screen.findByText('The Matrix')
    vi.stubGlobal('scrollY', 640)
    await openMatrix()
    vi.unstubAllGlobals()

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))

    await waitFor(() => expect(window.scrollTo).toHaveBeenLastCalledWith(0, 640))
  })
})
