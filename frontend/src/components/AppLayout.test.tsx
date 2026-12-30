import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import AppLayout from './AppLayout'
import { ReturningNotificationsProvider } from '../contexts/ReturningNotificationsContext'
import { WatchlistProvider } from '../contexts/WatchlistContext'
import { storeSeenReturning } from '../services/returningSeenStorage'
import type { ApiClient } from '../services/api'
import type { ReturningEpisode, WatchlistResponse } from '../types/api'

// Mock at the service layer (#287): fake ApiClient via useApi, real Watchlist +
// ReturningNotifications providers on top. AppLayout also reads useAuth for the user chrome.
const mockApi = {
  getWatchlists: vi.fn(),
  getReturningEpisodes: vi.fn(),
}

vi.mock('../contexts/AuthContext', async importOriginal => ({
  ...(await importOriginal<typeof import('../contexts/AuthContext')>()),
  useApi: () => mockApi as unknown as ApiClient,
  useAuth: () => ({ user: { name: 'Test User' }, signOut: vi.fn() }),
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

const returning = (entryId: number, seasonNumber: number, episodeNumber: number): ReturningEpisode => ({
  entryId,
  externalId: String(entryId),
  externalSource: 'tmdb',
  showName: 'Show',
  posterUrl: null,
  seasonNumber,
  episodeNumber,
  episodeName: null,
  airDate: '2026-07-17',
  runtimeMinutes: 52,
})

function renderLayout() {
  render(
    <MemoryRouter>
      <WatchlistProvider>
        <ReturningNotificationsProvider>
          <AppLayout />
        </ReturningNotificationsProvider>
      </WatchlistProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  mockApi.getWatchlists.mockResolvedValue([watchlist])
  mockApi.getReturningEpisodes.mockResolvedValue([])
})

describe('AppLayout — Returning this week badge (#360)', () => {
  it('shows the unseen count on the Home nav entry (sidebar + mobile bar)', async () => {
    mockApi.getReturningEpisodes.mockResolvedValue([returning(10, 2, 4), returning(11, 1, 1)])

    renderLayout()

    // Rendered in both the sidebar and the mobile bottom bar; CSS hides one, jsdom keeps both.
    const badges = await screen.findAllByLabelText('2 returning this week')
    expect(badges).toHaveLength(2)
    badges.forEach(badge => expect(badge).toHaveTextContent('2'))
  })

  it('shows no badge when nothing is returning', async () => {
    mockApi.getReturningEpisodes.mockResolvedValue([])

    renderLayout()

    await waitFor(() => expect(mockApi.getReturningEpisodes).toHaveBeenCalled())
    expect(screen.queryByLabelText(/returning this week/i)).not.toBeInTheDocument()
  })

  it('shows no badge when every returning episode is already seen', async () => {
    storeSeenReturning(1, ['10:2:4', '11:1:1'])
    mockApi.getReturningEpisodes.mockResolvedValue([returning(10, 2, 4), returning(11, 1, 1)])

    renderLayout()

    await waitFor(() => expect(mockApi.getReturningEpisodes).toHaveBeenCalled())
    expect(screen.queryByLabelText(/returning this week/i)).not.toBeInTheDocument()
  })

  it('renders the nav without a badge when the returning fetch fails', async () => {
    mockApi.getReturningEpisodes.mockRejectedValue(new Error('boom'))

    renderLayout()

    await waitFor(() => expect(mockApi.getReturningEpisodes).toHaveBeenCalled())
    expect(screen.getAllByRole('link', { name: /home/i }).length).toBeGreaterThan(0)
    expect(screen.queryByLabelText(/returning this week/i)).not.toBeInTheDocument()
  })
})

describe('AppLayout — mobile bottom bar (#447)', () => {
  // The sidebar's <aside> shares the "Primary" label, but only the bottom bar is a named <nav>.
  const bottomBar = () => within(screen.getByRole('navigation', { name: 'Primary' }))
  const sidebar = () => within(screen.getByRole('complementary', { name: 'Primary' }))

  it('gives every item an icon that is hidden from screen readers', async () => {
    renderLayout()
    await waitFor(() => expect(mockApi.getReturningEpisodes).toHaveBeenCalled())

    const links = bottomBar().getAllByRole('link')
    expect(links).toHaveLength(5)
    links.forEach(link => {
      const icons = link.querySelectorAll('svg')
      expect(icons).toHaveLength(1)
      expect(icons[0]).toHaveAttribute('aria-hidden', 'true')
    })
  })

  it('names each item by its label alone when there is no badge', async () => {
    renderLayout()
    await waitFor(() => expect(mockApi.getReturningEpisodes).toHaveBeenCalled())

    for (const name of ['Home', 'Discover', 'Library', 'Stats', 'Profile']) {
      expect(bottomBar().getByRole('link', { name })).toBeInTheDocument()
    }
  })

  it('still announces the unseen count after the Home label', async () => {
    mockApi.getReturningEpisodes.mockResolvedValue([returning(10, 2, 4), returning(11, 1, 1)])

    renderLayout()

    expect(await bottomBar().findByRole('link', { name: 'Home 2 returning this week' })).toBeInTheDocument()
  })

  it('leaves the sidebar as text with its badge', async () => {
    mockApi.getReturningEpisodes.mockResolvedValue([returning(10, 2, 4), returning(11, 1, 1)])

    renderLayout()

    const home = await sidebar().findByRole('link', { name: /^Home\s*2 returning this week$/ })
    expect(home.querySelector('svg')).toBeNull()
  })
})

describe('AppLayout — Sign out (#465)', () => {
  it('leaves Sign out off the mobile header', async () => {
    renderLayout()
    await waitFor(() => expect(mockApi.getReturningEpisodes).toHaveBeenCalled())

    expect(within(screen.getByRole('banner')).queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
  })

  it('keeps it in the desktop sidebar', async () => {
    renderLayout()
    await waitFor(() => expect(mockApi.getReturningEpisodes).toHaveBeenCalled())

    const sidebar = within(screen.getByRole('complementary', { name: 'Primary' }))
    expect(sidebar.getByRole('button', { name: 'Sign out' })).toBeInTheDocument()
  })
})
