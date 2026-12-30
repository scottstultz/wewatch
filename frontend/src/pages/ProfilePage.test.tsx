import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import ProfilePage from './ProfilePage'
import type { ApiClient, BackendUser } from '../services/api'
import type { WatchProvider, WatchRegion } from '../types/api'

// Mock at the service layer (#287 convention): fake ApiClient via useApi.
const mockApi = {
  getMe: vi.fn(),
  getWatchRegions: vi.fn(),
  getWatchProviders: vi.fn(),
  updateStreamingSettings: vi.fn(),
}

const signOut = vi.fn()
// Replaced to imitate a token refresh, which gives the page a new client
let currentApi: object = mockApi

vi.mock('../contexts/AuthContext', async importOriginal => ({
  ...(await importOriginal<typeof import('../contexts/AuthContext')>()),
  useApi: () => currentApi as ApiClient,
  useAuth: () => ({ user: { id: 1, name: 'Test User', email: 'user@example.com' }, signOut }),
}))

const user: BackendUser = {
  id: 1,
  email: 'user@example.com',
  displayName: 'Test User',
  watchRegion: 'US',
  watchProviderIds: [],
}

const regions: WatchRegion[] = [{ code: 'US', name: 'United States' }]

function makeProvider(id: number): WatchProvider {
  return { id, name: `Service ${id}`, logoUrl: null, displayPriority: id }
}

async function renderProfile(providers: WatchProvider[], availableRegions: WatchRegion[] = regions) {
  mockApi.getMe.mockResolvedValue(user)
  mockApi.getWatchRegions.mockResolvedValue(availableRegions)
  mockApi.getWatchProviders.mockResolvedValue(providers)
  render(<ProfilePage />)
  await screen.findByRole('group', { name: 'Streaming services' })
}

beforeEach(() => {
  vi.resetAllMocks()
  currentApi = mockApi
})

describe('ProfilePage streaming service search (#299)', () => {
  it('does not render a search box for a small provider catalog', async () => {
    await renderProfile([makeProvider(1), makeProvider(2)])

    expect(screen.queryByPlaceholderText('Search streaming services…')).not.toBeInTheDocument()
  })

  it('filters the grid case-insensitively by name and hides "Show all" while searching', async () => {
    const providers = Array.from({ length: 40 }, (_, i) => makeProvider(i + 1))
    providers[24] = { id: 999, name: 'Paramount Plus', logoUrl: null, displayPriority: 999 }
    await renderProfile(providers)

    expect(screen.getByText('Show all 40 services')).toBeInTheDocument()

    fireEvent.change(screen.getByPlaceholderText('Search streaming services…'), { target: { value: 'paramount' } })

    expect(screen.getByText('Paramount Plus')).toBeInTheDocument()
    expect(screen.queryByText('Service 1')).not.toBeInTheDocument()
    expect(screen.queryByText('Show all 40 services')).not.toBeInTheDocument()
  })

  it('shows an empty-state message when the query matches nothing', async () => {
    await renderProfile(Array.from({ length: 40 }, (_, i) => makeProvider(i + 1)))

    fireEvent.change(screen.getByPlaceholderText('Search streaming services…'), { target: { value: 'nonexistent' } })

    expect(screen.getByText('No streaming services match "nonexistent".')).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Streaming services' })).not.toBeInTheDocument()
  })

  it('restores the prior collapsed list when the query is cleared', async () => {
    await renderProfile(Array.from({ length: 40 }, (_, i) => makeProvider(i + 1)))

    const input = screen.getByPlaceholderText('Search streaming services…')
    fireEvent.change(input, { target: { value: 'Service 1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))

    expect(input).toHaveValue('')
    expect(screen.getByText('Show all 40 services')).toBeInTheDocument()
  })

  it('resets the search query when the region changes', async () => {
    const secondRegion = { code: 'CA', name: 'Canada' }
    await renderProfile(Array.from({ length: 40 }, (_, i) => makeProvider(i + 1)), [...regions, secondRegion])

    fireEvent.change(screen.getByPlaceholderText('Search streaming services…'), { target: { value: 'Service 1' } })
    fireEvent.change(screen.getByLabelText('Country:'), { target: { value: 'CA' } })

    await screen.findByRole('group', { name: 'Streaming services' })
    expect(screen.queryByPlaceholderText('Search streaming services…')).toHaveValue('')
  })
})

describe('ProfilePage account section (#465)', () => {
  const account = () => within(screen.getByRole('region', { name: 'Account' }))

  it('shows who is signed in and signs them out', async () => {
    await renderProfile([makeProvider(1)])

    expect(account().getByText('Test User')).toBeInTheDocument()
    expect(account().getByText('user@example.com')).toBeInTheDocument()
    fireEvent.click(account().getByRole('button', { name: 'Sign out' }))
    expect(signOut).toHaveBeenCalledOnce()
  })

  it('works when the streaming settings fail to load', async () => {
    mockApi.getMe.mockRejectedValue(new Error('down'))
    mockApi.getWatchRegions.mockResolvedValue(regions)
    render(<ProfilePage />)
    await screen.findByText('Failed to load streaming settings.')

    fireEvent.click(account().getByRole('button', { name: 'Sign out' }))
    expect(signOut).toHaveBeenCalledOnce()
  })
})

const NETFLIX = { ...makeProvider(8), name: 'Netflix' }
const HULU = { ...makeProvider(15), name: 'Hulu' }
const PEACOCK = { ...makeProvider(386), name: 'Peacock' }
const CRAVE = { ...makeProvider(230), name: 'Crave' }
const allRegions = [...regions, { code: 'CA', name: 'Canada' }, { code: 'GB', name: 'United Kingdom' }]

/** Opens the page for a US user with Netflix and Hulu. Lookups by country can be overridden. */
async function renderWithServices(catalogs: Record<string, () => Promise<WatchProvider[]>> = {}, saved = [8, 15]) {
  mockApi.getMe.mockResolvedValue({ ...user, watchProviderIds: saved })
  mockApi.getWatchRegions.mockResolvedValue(allRegions)
  mockApi.getWatchProviders.mockImplementation((code: string) =>
    catalogs[code]?.() ?? Promise.resolve(code === 'US' ? [NETFLIX, HULU, PEACOCK] : [NETFLIX, CRAVE]))
  mockApi.updateStreamingSettings.mockResolvedValue({})
  const view = render(<ProfilePage />)
  await screen.findByRole('group', { name: 'Streaming services' })
  return view
}

const service = (name: string) => screen.getByRole('button', { name })
const country = () => screen.getByLabelText('Country:')
const changeCountry = (code: string) => fireEvent.change(country(), { target: { value: code } })
const saves = () => mockApi.updateStreamingSettings.mock.calls
/** Leaves the page, which sends anything still waiting. */
const savedOnLeaving = (view: { unmount: () => void }) => {
  view.unmount()
  return saves()
}

describe('ProfilePage automatic saving (#465)', () => {
  it('saves a tapped service without a Save button, and says so', async () => {
    let finish!: (value: object) => void
    await renderWithServices()
    mockApi.updateStreamingSettings.mockReturnValue(new Promise(resolve => { finish = resolve }))
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
    // Already there while empty, or screen readers can miss the first message
    const status = screen.getByRole('status')
    expect(status).toBeEmptyDOMElement()

    fireEvent.click(service('Peacock'))
    expect(status).toHaveTextContent('Saving…')
    await waitFor(() => expect(saves()).toEqual([[1, 'US', [8, 15, 386]]]), { timeout: 2000 })

    await act(async () => finish({}))
    expect(status).toHaveTextContent('Saved')
  })

  it('saves nothing when the page is only opened', async () => {
    expect(savedOnLeaving(await renderWithServices())).toEqual([])
  })

  it('reports a failed save and sends the latest choices again', async () => {
    await renderWithServices()
    mockApi.updateStreamingSettings.mockRejectedValueOnce(new Error('down'))
    fireEvent.click(service('Hulu'))

    const alert = await screen.findByRole('alert', {}, { timeout: 2000 })
    expect(alert).toHaveTextContent("Couldn't save your streaming choices.")
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))

    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Saved'))
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(saves()).toEqual([[1, 'US', [8]], [1, 'US', [8]]])
  })

  it('drops saved services the country does not offer, which nobody can see', async () => {
    const view = await renderWithServices({}, [8, 230])
    fireEvent.click(service('Hulu'))
    expect(savedOnLeaving(view)).toEqual([[1, 'US', [8, 15]]])
  })

  it('keeps unsaved choices when the session is refreshed', async () => {
    const view = await renderWithServices()
    fireEvent.click(service('Peacock'))

    currentApi = { ...mockApi }
    view.rerender(<ProfilePage />)
    await act(async () => {})

    expect(service('Peacock')).toHaveAttribute('aria-pressed', 'true')
    expect(savedOnLeaving(view)).toEqual([[1, 'US', [8, 15, 386]]])
  })
})

describe('ProfilePage changing country (#465)', () => {
  it('keeps shared services, names the removed ones and saves what is shown', async () => {
    const view = await renderWithServices()
    changeCountry('CA')

    expect(await screen.findByText('Country changed to Canada. Not offered there, so removed: Hulu.')).toBeInTheDocument()
    expect(service('Netflix')).toHaveAttribute('aria-pressed', 'true')
    expect(service('Crave')).toHaveAttribute('aria-pressed', 'false')
    expect(savedOnLeaving(view)).toEqual([[1, 'CA', [8]]])
  })

  it('goes back to the old country and services on Undo, and saves them', async () => {
    const view = await renderWithServices()
    changeCountry('CA')
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))

    expect(country()).toHaveValue('US')
    expect(service('Hulu')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByText(/Country changed/)).not.toBeInTheDocument()
    expect(savedOnLeaving(view)).toEqual([[1, 'US', [8, 15]]])
  })

  it('withdraws Undo once something else changes, or it would discard that too', async () => {
    await renderWithServices()
    changeCountry('CA')
    await screen.findByRole('button', { name: 'Undo' })
    fireEvent.click(service('Crave'))
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  })

  it('says nothing about removals when every service is shared', async () => {
    const view = await renderWithServices({}, [8])
    changeCountry('CA')
    await screen.findByText('Crave')
    expect(screen.queryByText(/Country changed/)).not.toBeInTheDocument()
    expect(savedOnLeaving(view)).toEqual([[1, 'CA', [8]]])
  })

  it.each([
    ['fails', () => Promise.reject(new Error('down'))],
    ['comes back empty', () => Promise.resolve([])],
  ])('stays on the old country when the new list %s', async (_name, lookup) => {
    const view = await renderWithServices({ CA: lookup })
    changeCountry('CA')

    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load services for Canada, so your country wasn't changed.")
    expect(country()).toHaveValue('US')
    expect(service('Hulu')).toHaveAttribute('aria-pressed', 'true')
    expect(savedOnLeaving(view)).toEqual([])
  })

  it('shows that it is loading, and only the last country picked counts', async () => {
    let finishCanada!: (list: WatchProvider[]) => void
    let finishUk!: (list: WatchProvider[]) => void
    const view = await renderWithServices({
      CA: () => new Promise(resolve => { finishCanada = resolve }),
      GB: () => new Promise(resolve => { finishUk = resolve }),
    })
    changeCountry('CA')
    expect(screen.getByText('Loading services for Canada…')).toBeInTheDocument()
    changeCountry('GB')
    await act(async () => finishUk([HULU]))
    await act(async () => finishCanada([NETFLIX, CRAVE]))

    expect(country()).toHaveValue('GB')
    expect(screen.getByText(/removed: Netflix\./)).toBeInTheDocument()
    expect(savedOnLeaving(view)).toEqual([[1, 'GB', [15]]])
  })

  it('changes nothing when the user leaves before the new list arrives', async () => {
    let finish!: (list: WatchProvider[]) => void
    const view = await renderWithServices({ CA: () => new Promise(resolve => { finish = resolve }) })
    changeCountry('CA')
    view.unmount()
    vi.useFakeTimers()
    try {
      finish([NETFLIX])
      await vi.advanceTimersByTimeAsync(5000)
    } finally {
      vi.useRealTimers()
    }
    expect(saves()).toEqual([])
  })

  it('names only three of many, since the message covers part of a small screen', async () => {
    const many = [1, 2, 3, 4, 5].map(makeProvider)
    await renderWithServices({ US: async () => [NETFLIX, ...many] }, [8, 1, 2, 3, 4, 5])
    changeCountry('CA')
    expect(await screen.findByText(/removed: Service 1, Service 2, Service 3 and 2 more\.$/)).toBeInTheDocument()
  })

  it.each([
    ['failed to load', () => Promise.reject(new Error('down'))],
    ['came back empty', () => Promise.resolve([])],
  ])('still says services were removed when the old list %s', async (_name, lookup) => {
    mockApi.getMe.mockResolvedValue({ ...user, watchProviderIds: [8, 15] })
    mockApi.getWatchRegions.mockResolvedValue(allRegions)
    mockApi.getWatchProviders.mockImplementation((code: string) =>
      code === 'US' ? lookup() : Promise.resolve([NETFLIX, CRAVE]))
    render(<ProfilePage />)
    await screen.findByRole('option', { name: 'Canada' })
    await act(async () => {})
    changeCountry('CA')
    expect(await screen.findByText('Country changed to Canada. Not offered there, so removed: 1 service.')).toBeInTheDocument()
  })

  it('has no blank choice once a country is set', async () => {
    await renderWithServices()
    expect(within(country()).queryByRole('option', { name: 'Select a country…' })).not.toBeInTheDocument()
  })

  it('saves the first country a new user picks', async () => {
    mockApi.getMe.mockResolvedValue({ ...user, watchRegion: null, watchProviderIds: null })
    mockApi.getWatchRegions.mockResolvedValue(allRegions)
    mockApi.getWatchProviders.mockResolvedValue([NETFLIX])
    mockApi.updateStreamingSettings.mockResolvedValue({})
    const view = render(<ProfilePage />)
    await screen.findByRole('option', { name: 'Canada' })
    changeCountry('CA')
    await screen.findByText('Netflix')
    expect(savedOnLeaving(view)).toEqual([[1, 'CA', []]])
  })
})
