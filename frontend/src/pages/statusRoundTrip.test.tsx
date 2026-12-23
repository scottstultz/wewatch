import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import LibraryPage from './LibraryPage'
import ShowDetailPage from './ShowDetailPage'
import TitleDetailPage from './TitleDetailPage'
import { WatchlistProvider } from '../contexts/WatchlistContext'
import type { ApiClient } from '../services/api'
import type { TitleDetailResponse, WatchlistEntryResponse, WatchlistResponse, WatchStatus } from '../types/api'

// Library -> details -> change status -> back (#442), across the real pages.
// The fake API remembers the change, so Library has to refetch to pass.
const mockApi = {
  getWatchlists: vi.fn(),
  getWatchlistEntries: vi.fn(),
  updateWatchlistEntry: vi.fn(),
  getTitleDetail: vi.fn(),
  getSeasons: vi.fn(),
  getEpisodeProgress: vi.fn(),
  getGenres: vi.fn(),
  getMe: vi.fn(),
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

function makeEntry(overrides: Partial<WatchlistEntryResponse>): WatchlistEntryResponse {
  return {
    id: 10,
    watchlistId: 1,
    addedByUserId: 1,
    titleId: 7,
    externalId: '1399',
    externalSource: 'tmdb',
    name: 'Game of Thrones',
    type: 'TV',
    // A poster gives the test something to click: a movie card has no other way in.
    posterUrl: 'https://image.tmdb.org/t/p/w500/poster.jpg',
    status: 'WATCHING',
    addedAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    startedAt: null,
    completedAt: null,
    episodeProgress: null,
    myRating: null,
    genreIds: [],
    providerIds: [],
    ...overrides,
  }
}

function makeDetail(entry: WatchlistEntryResponse): TitleDetailResponse {
  return {
    externalId: entry.externalId!,
    externalSource: entry.externalSource!,
    type: entry.type!,
    name: entry.name!,
    overview: 'An overview.',
    releaseDate: '2011-04-17',
    posterUrl: null,
    status: null,
    genres: [],
    voteAverage: null,
    voteCount: null,
    runtimeMinutes: null,
    seasonCount: null,
    seasons: null,
    watchRegion: 'US',
    watchProviders: [],
    titleId: entry.titleId,
    myRating: null,
    cast: [],
    trailerUrl: null,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  mockApi.getWatchlists.mockResolvedValue([watchlist])
  mockApi.getSeasons.mockResolvedValue([])
  mockApi.getEpisodeProgress.mockResolvedValue([])
  mockApi.getGenres.mockResolvedValue({ movie: [], tv: [] })
  mockApi.getMe.mockResolvedValue({ id: 1, watchRegion: null, watchProviderIds: null })
})

describe('changing status from a details page (#442)', () => {
  it.each([
    ['show', makeEntry({})],
    ['movie', makeEntry({ externalId: '603', name: 'The Matrix', type: 'MOVIE' })],
  ])('returns to the same tab with the %s moved to its new status', async (_kind, original) => {
    let stored = original
    mockApi.getWatchlistEntries.mockImplementation(async () => [stored])
    mockApi.getTitleDetail.mockResolvedValue(makeDetail(original))
    mockApi.updateWatchlistEntry.mockImplementation(async (_wl: number, _id: number, status: WatchStatus) => {
      stored = { ...stored, status }
      return stored
    })
    render(
      <MemoryRouter initialEntries={['/library?status=WATCHING']}>
        <WatchlistProvider>
          <Routes>
            <Route path="/library" element={<LibraryPage />} />
            <Route path="/library/:entryId" element={<ShowDetailPage />} />
            <Route path="/title/:type/:source/:externalId" element={<TitleDetailPage />} />
          </Routes>
        </WatchlistProvider>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('img', { name: original.name! }))
    // Wait for the details page, so this can't match a pill on the Library card.
    await screen.findByRole('button', { name: 'Back to Library' })
    fireEvent.click(await screen.findByRole('button', { name: 'Status: Watching. Tap to change.' }))
    fireEvent.click(screen.getByRole('button', { name: 'Watched' }))
    await waitFor(() => expect(stored.status).toBe('WATCHED'))
    fireEvent.click(screen.getByRole('button', { name: 'Back to Library' }))

    expect(await screen.findByText(/No titles in progress/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Watching' })).toHaveClass('library-tab-active')
    expect(screen.queryByText(original.name!)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Watched' }))
    expect(screen.getByText(original.name!)).toBeInTheDocument()
  })
})

describe('TitleDetailPage failed status change (#442)', () => {
  it('still reverts the chip on a movie page', async () => {
    const movie = makeEntry({ externalId: '603', name: 'The Matrix', type: 'MOVIE' })
    mockApi.getWatchlistEntries.mockResolvedValue([movie])
    mockApi.getTitleDetail.mockResolvedValue(makeDetail(movie))
    mockApi.updateWatchlistEntry.mockRejectedValue(new Error('network down'))
    render(
      <MemoryRouter initialEntries={['/title/movie/tmdb/603']}>
        <WatchlistProvider>
          <Routes>
            <Route path="/title/:type/:source/:externalId" element={<TitleDetailPage />} />
          </Routes>
        </WatchlistProvider>
      </MemoryRouter>,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Status: Watching. Tap to change.' }))
    fireEvent.click(screen.getByRole('button', { name: 'Watched' }))

    expect(screen.getByRole('button', { name: 'Status: Watched. Tap to change.' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Status: Watching. Tap to change.' })).toBeInTheDocument()
  })
})
