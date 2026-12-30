import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearToken, getStoredToken, storeToken } from './auth'
import { HELD_WRITE_WAIT_MS, createApiClient } from './api'

// Stubs global fetch, unlike the page tests (#287): the request options and
// ordering under test only exist below the ApiClient.
const fetchMock = vi.fn<typeof fetch>()
const ok = (body: unknown = []) => new Response(JSON.stringify(body), { status: 200 })
let api: ReturnType<typeof createApiClient>

beforeEach(() => {
  fetchMock.mockReset()
  api = createApiClient('test-token', vi.fn())
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('writes sent while leaving a page (#448)', () => {
  it.each([
    ['removing a title', () => api.removeFromWatchlist(1, 10)],
    ['bulk marking a season', () => api.bulkMarkSeason(1, 10, 2, false, [1, 2])],
    ['marking episodes across seasons', () => api.markEpisodes(1, 10, true, [{ seasonNumber: 1, episodeNumbers: [1] }])],
    ['saving streaming choices', () => api.updateStreamingSettings(7, 'US', [8])],
  ])('outlives the page when %s', async (_name, write) => {
    fetchMock.mockResolvedValue(ok())

    await write()

    expect(fetchMock.mock.calls[0][1]).toMatchObject({ keepalive: true })
  })

  it('makes a later read wait, so the next page never shows the old data', async () => {
    let finish!: (r: Response) => void
    fetchMock.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    fetchMock.mockResolvedValue(ok())

    const write = api.removeFromWatchlist(1, 10)
    const read = api.getEpisodeProgress(1, 11)
    await new Promise(resolve => setTimeout(resolve))
    expect(fetchMock).toHaveBeenCalledTimes(1)

    finish(ok())
    await Promise.all([write, read])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('lets reads continue after a failed write', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network down'))
    fetchMock.mockResolvedValue(ok())

    const write = api.removeFromWatchlist(1, 10)
    const read = api.getEpisodeProgress(1, 11)

    await expect(write).rejects.toThrow('network down')
    await expect(read).resolves.toEqual([])
  })

  it('does not let a stalled write block reads for good', async () => {
    vi.useFakeTimers()
    let finish!: (r: Response) => void
    fetchMock.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    fetchMock.mockResolvedValue(ok())

    const write = api.removeFromWatchlist(1, 10)
    const read = api.getEpisodeProgress(1, 11)
    await vi.advanceTimersByTimeAsync(HELD_WRITE_WAIT_MS)

    await expect(read).resolves.toEqual([])
    finish(ok())
    await write
  })
})

// Signing out sends a held removal after the token is cleared, so its response
// can arrive once nobody is signed in.
describe('refreshed tokens (#448)', () => {
  const refreshed = () => new Response('{}', { status: 200, headers: { 'X-Refreshed-Token': 'rotated' } })

  it('stores a refreshed token for the current session', async () => {
    storeToken('test-token')
    fetchMock.mockResolvedValue(refreshed())

    await api.removeFromWatchlist(1, 10)

    expect(getStoredToken()).toBe('rotated')
  })

  // Tabs share storage but not their token, so a different or missing stored
  // token only means another tab refreshed or expired, not that this one ended.
  it.each([
    ['another tab has refreshed', 'other-tab-token'],
    ['another tab has expired', null],
  ])('still stores a refreshed token when %s', async (_name, stored) => {
    if (stored) storeToken(stored)
    fetchMock.mockResolvedValue(refreshed())

    await api.removeFromWatchlist(1, 10)

    expect(getStoredToken()).toBe('rotated')
  })

  it('ignores a refreshed token for a session that has signed out', async () => {
    const ended = createApiClient('old-token', vi.fn())
    storeToken('old-token')
    fetchMock.mockImplementation(async () => refreshed())
    clearToken()

    await ended.removeFromWatchlist(1, 10)
    expect(getStoredToken()).toBeNull()

    // Nor may it replace the next person's session
    storeToken('next-token')
    await ended.removeFromWatchlist(1, 10)
    expect(getStoredToken()).toBe('next-token')

    await createApiClient('next-token', vi.fn()).removeFromWatchlist(1, 10)
    expect(getStoredToken()).toBe('rotated')
  })
})

describe('getWatchlistEntry (#455)', () => {
  it('reads one entry', async () => {
    fetchMock.mockResolvedValue(ok({ id: 10 }))

    await expect(api.getWatchlistEntry(1, 10)).resolves.toEqual({ id: 10 })
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/watchlists\/1\/entries\/10$/)
  })

  it('throws when the request fails', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }))

    await expect(api.getWatchlistEntry(1, 10)).rejects.toThrow('500')
  })
})

describe('markEpisodes (#458)', () => {
  const seasons = [{ seasonNumber: 1, episodeNumbers: [1, 2] }, { seasonNumber: 2, episodeNumbers: [1] }]

  it('sends every season in one request and returns what changed', async () => {
    fetchMock.mockResolvedValue(ok([{ id: 5 }]))

    await expect(api.markEpisodes(1, 10, true, seasons)).resolves.toEqual([{ id: 5 }])

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toMatch(/\/watchlists\/1\/entries\/10\/episodes$/)
    expect(init).toMatchObject({ method: 'PUT', body: JSON.stringify({ watched: true, seasons }) })
  })

  it('throws when the request fails', async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 500 }))

    await expect(api.markEpisodes(1, 10, true, seasons)).rejects.toThrow('500')
  })
})

describe('saving streaming choices in order (#465)', () => {
  const bodies = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')
    .map(([, init]) => JSON.parse(init!.body as string).watchProviderIds)
  const settle = () => new Promise(resolve => setTimeout(resolve))

  it('holds a save until the one before it has finished', async () => {
    let finish!: (r: Response) => void
    fetchMock.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    fetchMock.mockImplementation(async () => ok({}))

    const first = api.updateStreamingSettings(7, 'US', [8])
    // A token refresh replaces the client, and must not start a second queue
    const second = createApiClient('new-token', vi.fn()).updateStreamingSettings(7, 'US', [8, 9])
    await settle()
    expect(bodies()).toEqual([[8]])

    finish(ok({}))
    await Promise.all([first, second])
    expect(bodies()).toEqual([[8], [8, 9]])
  })

  it('still sends the next save after a failed one', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network down'))
    fetchMock.mockImplementation(async () => ok({}))

    const first = api.updateStreamingSettings(7, 'US', [8])
    const second = api.updateStreamingSettings(7, 'US', [8, 9])

    await expect(first).rejects.toThrow('network down')
    await second
    expect(bodies()).toEqual([[8], [8, 9]])
  })

  it('makes a later read wait for a save that is still queued', async () => {
    const finish: ((r: Response) => void)[] = []
    fetchMock.mockImplementation(() => new Promise(resolve => { finish.push(resolve) }))

    const saves = [api.updateStreamingSettings(7, 'US', [8]), api.updateStreamingSettings(7, 'US', [8, 9])]
    const read = api.getMe()
    await settle()
    finish[0](ok({}))
    await settle()
    expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual(['PATCH', 'PATCH'])

    finish[1](ok({}))
    await settle()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    finish[2](ok({}))
    await Promise.all([...saves, read])
  })
})
