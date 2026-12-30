import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { UNDO_WINDOW_MS, useUndoableAction } from './useUndoableAction'
import { FINISHED_OFFER_MS, SETTLE_MS, useUpNext } from './useUpNext'
import type { ApiClient } from '../services/api'
import type { EpisodeProgressSummary, WatchlistEntryResponse } from '../types/api'

const mockApi = {
  getWatchlistEntry: vi.fn(),
  bulkMarkSeason: vi.fn(),
  toggleEpisode: vi.fn(),
  getSeasons: vi.fn(),
  getSeasonDetail: vi.fn(),
}
const api = mockApi as unknown as ApiClient

const summary = (nextEpisode: number | null, showStatus: string | null = null): EpisodeProgressSummary => ({
  watchedCount: 3, lastWatchedSeason: 1, lastWatchedEpisode: 3, lastWatchedAt: null,
  nextSeason: nextEpisode && 1, nextEpisode, nextEpisodeName: nextEpisode && `Episode ${nextEpisode}`,
  nextAirDate: nextEpisode ? '2020-01-01' : null, nextRuntimeMinutes: null, showStatus,
} as EpisodeProgressSummary)
const entryWith = (episodeProgress: EpisodeProgressSummary | null) =>
  ({ id: 10, titleId: 7, type: 'TV', episodeProgress }) as WatchlistEntryResponse
const entry = entryWith(summary(4))

const onChanged = vi.fn()

async function setup(loaded = entry) {
  const view = renderHook(() => {
    const undoable = useUndoableAction()
    return { ...undoable, ...useUpNext(api, 1, undoable, onChanged) }
  })
  await act(async () => view.result.current.load([loaded]))
  const current = () => view.result.current
  return {
    current,
    /** The code of the episode on offer, or the caught-up text. */
    shown: () => {
      const state = current().upNext[10]
      return state?.kind === 'episode' ? `S${state.episode.seasonNumber}E${state.episode.episodeNumber}` : state?.label
    },
    mark: () => {
      const state = current().upNext[10]
      if (state?.kind !== 'episode') throw new Error('nothing to mark')
      return current().mark(loaded, state.episode)
    },
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  mockApi.bulkMarkSeason.mockResolvedValue(undefined)
  mockApi.toggleEpisode.mockResolvedValue({ watched: false })
  mockApi.getWatchlistEntry.mockResolvedValue(entryWith(summary(5)))
})
afterEach(() => { vi.useRealTimers() })

describe('useUpNext (#455)', () => {
  it('marks only that episode, then shows the following one and offers Undo', async () => {
    const { current, shown, mark } = await setup()
    expect(shown()).toBe('S1E4')

    await act(mark)

    expect(mockApi.bulkMarkSeason).toHaveBeenCalledExactlyOnceWith(1, 10, 1, true, [4])
    expect(onChanged).toHaveBeenCalledExactlyOnceWith(1, 4, true)
    expect(shown()).toBe('S1E5')
    expect(current().message).toBe('Marked S1E4 watched')
  })

  it.each([
    [null, 'All caught up'],
    ['Returning Series', 'All caught up'],
    ['Ended', 'Series complete'],
  ])('says so when nothing follows (%s)', async (showStatus, label) => {
    mockApi.getWatchlistEntry.mockResolvedValue(entryWith(summary(null, showStatus)))
    const { shown, mark } = await setup()

    await act(mark)

    expect(shown()).toBe(label)
  })

  it('sends one request for a double tap', async () => {
    const { mark } = await setup()

    await act(async () => { await Promise.all([mark(), mark()]) })

    expect(mockApi.bulkMarkSeason).toHaveBeenCalledTimes(1)
  })

  // The second tap would land on the episode that has just replaced the first.
  it('ignores a tap that comes right after the episode changes', async () => {
    const { current, mark } = await setup()
    await act(mark)
    expect(current().phases[10]).toBe('settling')

    await act(mark)
    expect(mockApi.bulkMarkSeason).toHaveBeenCalledTimes(1)

    await act(() => vi.advanceTimersByTimeAsync(SETTLE_MS))
    expect(current().phases[10]).toBeUndefined()
    await act(mark)
    expect(mockApi.bulkMarkSeason).toHaveBeenLastCalledWith(1, 10, 1, true, [5])
  })

  // The bulk PUT with watched: false would clear the whole season.
  it('undoes with the toggle and shows the episode again', async () => {
    const { current, shown, mark } = await setup()
    await act(mark)
    mockApi.getWatchlistEntry.mockResolvedValue(entry)

    await act(async () => current().undo())

    expect(mockApi.toggleEpisode).toHaveBeenCalledExactlyOnceWith(1, 10, 1, 4)
    expect(mockApi.bulkMarkSeason).toHaveBeenCalledTimes(1)
    expect(onChanged).toHaveBeenLastCalledWith(1, 4, false)
    expect(shown()).toBe('S1E4')
  })

  it('toggles back when someone else had already unmarked it', async () => {
    const { current, mark } = await setup()
    await act(mark)
    mockApi.toggleEpisode.mockResolvedValueOnce({ watched: true })

    await act(async () => current().undo())

    expect(mockApi.toggleEpisode).toHaveBeenCalledTimes(2)
  })

  it('keeps the episode and shows an error when saving fails, until the next try', async () => {
    mockApi.bulkMarkSeason.mockRejectedValueOnce(new Error('network down'))
    const { current, shown, mark } = await setup()

    await act(mark)
    expect(shown()).toBe('S1E4')
    expect(current().error).toBe('Couldn’t mark S1E4 watched. Please try again.')
    expect(current().message).toBeNull()
    expect(onChanged).not.toHaveBeenCalled()

    await act(() => vi.advanceTimersByTimeAsync(SETTLE_MS))
    await act(mark)
    expect(current().error).toBeNull()
    expect(shown()).toBe('S1E5')
  })

  it('shows an error and keeps the following episode when Undo fails', async () => {
    mockApi.toggleEpisode.mockRejectedValue(new Error('network down'))
    const { current, shown, mark } = await setup()
    await act(mark)

    await act(async () => current().undo())

    expect(shown()).toBe('S1E5')
    expect(current().error).toBe('Couldn’t undo. S1E4 is still marked watched.')
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  // The save worked, so it must not be reported as failed or offered again.
  it('still offers Undo when only the following episode fails to load', async () => {
    mockApi.getWatchlistEntry.mockRejectedValue(new Error('network down'))
    const { current, shown, mark } = await setup()

    await act(mark)

    expect(shown()).toBeUndefined()
    expect(current().message).toBe('Marked S1E4 watched')
    expect(current().error).toBe('Couldn’t load the next episode. Reload to see it.')
  })

  // The server skips it silently if its date is behind the browser's.
  it('does not claim to have marked an episode the server skipped', async () => {
    mockApi.getWatchlistEntry.mockResolvedValue(entry)
    const { current, mark } = await setup()

    await act(mark)

    expect(current().message).toBeNull()
    expect(current().error).toBe('S1E4 hasn’t aired yet.')
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('sends nothing more when the undo window closes', async () => {
    const { current, mark } = await setup()
    await act(mark)

    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS))

    expect(current().message).toBeNull()
    expect(mockApi.toggleEpisode).not.toHaveBeenCalled()
  })

  it('offers the first episode of a show that is not started', async () => {
    mockApi.getSeasons.mockResolvedValue([{ seasonNumber: 1 }, { seasonNumber: 2 }])
    mockApi.getSeasonDetail.mockResolvedValue({
      episodes: [{ episodeNumber: 1, name: 'Pilot', airDate: '2020-01-01', runtimeMinutes: 50 }],
    })

    const { shown } = await setup(entryWith(null))

    expect(mockApi.getSeasonDetail).toHaveBeenCalledExactlyOnceWith(7, 1)
    expect(shown()).toBe('S1E1')
  })

  it('shows nothing when the first episode cannot be found', async () => {
    mockApi.getSeasons.mockRejectedValue(new Error('network down'))

    const { shown, current } = await setup(entryWith(null))

    expect(shown()).toBeUndefined()
    expect(current().error).toBeNull()
  })

  it('ignores an older answer that arrives late', async () => {
    let answer!: (e: WatchlistEntryResponse) => void
    mockApi.getWatchlistEntry.mockReturnValueOnce(new Promise(resolve => { answer = resolve }))
    const { current, shown } = await setup()

    await act(async () => {
      const slow = current().refresh(entry)
      await current().refresh(entry)
      answer(entryWith(summary(9)))
      await slow
    })

    expect(shown()).toBe('S1E5')
  })
})

describe('useUpNext finished shows (#459)', () => {
  const caughtUp = (overrides: Partial<WatchlistEntryResponse> = {}, showStatus: string | null = 'Ended') => ({
    ...entryWith({ ...summary(null, showStatus), watchedCount: 4 }),
    watchlistId: 1, name: 'Severance', status: 'WATCHING' as const, ...overrides,
  })
  const seasons = (...counts: number[]) => counts.map((episodeCount, i) => ({ seasonNumber: i + 1, episodeCount }))

  beforeEach(() => {
    mockApi.getWatchlistEntry.mockResolvedValue(caughtUp())
    mockApi.getSeasons.mockResolvedValue(seasons(3, 1))
  })

  it.each(['Ended', 'Canceled'])('reports a show with every episode watched (%s)', async showStatus => {
    mockApi.getWatchlistEntry.mockResolvedValue(caughtUp({}, showStatus))
    const { current, mark } = await setup()
    expect(current().finished).toBeNull()

    await act(mark)

    expect(current().finished).toMatchObject({ id: 10, name: 'Severance' })
  })

  it.each([
    ['is returning', caughtUp({}, 'Returning Series')],
    ['has an unknown status', caughtUp({}, null)],
    ['is already Watched', caughtUp({ status: 'WATCHED' })],
  ])('reports nothing, and asks for no seasons, when the show %s', async (_why, latest) => {
    mockApi.getWatchlistEntry.mockResolvedValue(latest)
    const { current, mark } = await setup()

    await act(mark)

    expect(current().finished).toBeNull()
    expect(mockApi.getSeasons).not.toHaveBeenCalled()
  })

  // "Next" is after the furthest one watched, so ticking only the finale leaves nothing next.
  it('reports nothing when earlier episodes were skipped', async () => {
    mockApi.getSeasons.mockResolvedValue(seasons(3, 2))
    const { current, shown, mark } = await setup()

    await act(mark)

    expect(shown()).toBe('Series complete')
    expect(current().finished).toBeNull()
  })

  it.each([
    ['fail to load', () => mockApi.getSeasons.mockRejectedValue(new Error('network down'))],
    ['are missing', () => mockApi.getSeasons.mockResolvedValue([])],
  ])('stays quiet when the seasons %s', async (_why, arrange) => {
    arrange()
    const { current, mark } = await setup()

    await act(mark)

    expect(current().finished).toBeNull()
    expect(current().error).toBeNull()
  })

  it('withdraws it as soon as the episode is being undone', async () => {
    const { current, mark } = await setup()
    await act(mark)
    mockApi.toggleEpisode.mockReturnValue(new Promise(() => {}))

    await act(async () => current().undo())

    expect(current().finished).toBeNull()
  })

  it('withdraws it after a while, or when told to', async () => {
    const { current, mark } = await setup()
    await act(mark)
    await act(() => vi.advanceTimersByTimeAsync(FINISHED_OFFER_MS - 1))
    expect(current().finished).not.toBeNull()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(current().finished).toBeNull()

    await act(async () => { await current().refresh(entry) })
    expect(current().finished).not.toBeNull()
    await act(async () => current().dismissFinished())
    expect(current().finished).toBeNull()
  })

  it('does not bring it back with an answer that arrives late', async () => {
    let answer!: (s: unknown) => void
    mockApi.getSeasons.mockReturnValueOnce(new Promise(resolve => { answer = resolve }))
    const { current, mark } = await setup()
    await act(mark)

    await act(async () => current().dismissFinished())
    await act(async () => answer(seasons(4)))

    expect(current().finished).toBeNull()
  })

  it('reports nothing for an entry of another list', async () => {
    mockApi.getWatchlistEntry.mockResolvedValue(caughtUp({ watchlistId: 2 }))
    const { current, mark } = await setup()

    await act(mark)

    expect(current().finished).toBeNull()
  })
})
