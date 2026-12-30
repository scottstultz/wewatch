import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { ADDED_MESSAGE_MS, useTitleCardActions } from './useTitleCardActions'
import type { ApiClient } from '../services/api'
import type { TitleSearchResponse } from '../types/api'

const mockApi = {
  findOrCreateTitle: vi.fn(),
  addToWatchlist: vi.fn(),
  updateWatchlistEntry: vi.fn(),
  removeFromWatchlist: vi.fn(),
}
const api = mockApi as unknown as ApiClient

vi.mock('../contexts/WatchlistContext', () => ({
  useWatchlists: () => ({ watchlists: [{ id: 1, name: 'My List' }, { id: 2, name: 'Family' }] }),
}))

const makeTitle = (externalId: string, name: string) =>
  ({ externalId, externalSource: 'tmdb', type: 'MOVIE', name }) as TitleSearchResponse
const dune = makeTitle('1', 'Dune')
const dark = makeTitle('2', 'Dark')

function setup(listId: number | null = 1) {
  const view = renderHook(({ id }) => useTitleCardActions(api, id), { initialProps: { id: listId } })
  const current = () => view.result.current
  return {
    current,
    add: (title: TitleSearchResponse) => act(() => current().handleAddToWatchlist(title, 'WANT_TO_WATCH')),
    openChange: () => act(() => current().added!.onAccept()),
    wait: (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) }),
    selectList: (id: number) => view.rerender({ id }),
  }
}

/** Holds each title's add until its `finish` or `fail` is called. */
function holdAdds() {
  const held = new Map<string, { finish: () => void; fail: () => void }>()
  mockApi.findOrCreateTitle.mockImplementation((title: TitleSearchResponse) =>
    new Promise((resolve, reject) => {
      held.set(title.name, {
        finish: () => resolve(Number(title.externalId)),
        fail: () => reject(new Error('network down')),
      })
    }))
  return (name: string, how: 'finish' | 'fail') => act(async () => { held.get(name)![how]() })
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  mockApi.findOrCreateTitle.mockImplementation(async (title: TitleSearchResponse) => Number(title.externalId))
  mockApi.addToWatchlist.mockImplementation(async (_list: number, titleId: number, status: string) =>
    ({ id: titleId * 10, status }))
  mockApi.updateWatchlistEntry.mockResolvedValue(undefined)
  mockApi.removeFromWatchlist.mockResolvedValue(undefined)
})
afterEach(() => { vi.useRealTimers() })

describe('useTitleCardActions confirmation (#462)', () => {
  it('names the title, list and status, then goes away', async () => {
    const { current, add, wait } = setup()
    expect(current().added).toBeNull()

    await add(dune)
    expect(current().added?.message).toBe('Added Dune to My List · Want to Watch')

    await wait(ADDED_MESSAGE_MS - 1)
    expect(current().added).not.toBeNull()
    await wait(1)
    expect(current().added).toBeNull()
  })

  it('names the list it was given, not another one', async () => {
    const { current, add } = setup(2)
    await add(dune)

    expect(current().added?.message).toBe('Added Dune to Family · Want to Watch')
  })

  it('says nothing when the add fails', async () => {
    mockApi.addToWatchlist.mockRejectedValue(new Error('network down'))
    const { current, add } = setup()
    await add(dune)

    expect(current().added ?? null).toBeNull()
  })

  it('gives each new title the full time', async () => {
    const { current, add, wait } = setup()
    await add(dune)
    await wait(ADDED_MESSAGE_MS - 1000)
    await add(dark)
    await wait(ADDED_MESSAGE_MS - 1000)

    expect(current().added?.message).toContain('Added Dark')
  })

  it('stays on the title tapped last when an earlier add finishes after it', async () => {
    const settle = holdAdds()
    const { current } = setup()
    act(() => {
      void current().handleAddToWatchlist(dune, 'WANT_TO_WATCH')
      void current().handleAddToWatchlist(dark, 'WANT_TO_WATCH')
    })

    await settle('Dark', 'finish')
    await settle('Dune', 'finish')

    expect(current().added?.message).toContain('Added Dark')
  })

  it('shows the earlier title when the last one fails', async () => {
    const settle = holdAdds()
    const { current } = setup()
    act(() => {
      void current().handleAddToWatchlist(dune, 'WANT_TO_WATCH')
      void current().handleAddToWatchlist(dark, 'WANT_TO_WATCH')
    })

    await settle('Dark', 'fail')
    await settle('Dune', 'finish')

    expect(current().added?.message).toContain('Added Dune')
  })

  it('waits while the options are open, then shows the new status for the full time', async () => {
    const { current, add, openChange, wait } = setup()
    await add(dune)
    openChange()
    expect(current().statusDialog).toMatchObject({ name: 'Dune', current: 'WANT_TO_WATCH' })

    await wait(ADDED_MESSAGE_MS * 2)
    expect(current().added).not.toBeNull()

    await act(async () => current().statusDialog!.onSelect('WATCHING'))
    expect(mockApi.updateWatchlistEntry).toHaveBeenCalledExactlyOnceWith(1, 10, 'WATCHING')
    expect(current().statusDialog).toBeNull()
    expect(current().added?.message).toBe('Added Dune to My List · Watching')

    await wait(ADDED_MESSAGE_MS - 1)
    expect(current().added).not.toBeNull()
    await wait(1)
    expect(current().added).toBeNull()
  })

  it('goes back to the old status when the change fails', async () => {
    mockApi.updateWatchlistEntry.mockRejectedValue(new Error('network down'))
    const { current, add, openChange } = setup()
    await add(dune)
    openChange()
    await act(async () => current().statusDialog!.onSelect('WATCHED'))

    expect(current().added?.message).toBe('Added Dune to My List · Want to Watch')
  })

  it('goes away when the title is removed', async () => {
    const { current, add, openChange } = setup()
    await add(dune)
    openChange()
    await act(async () => current().statusDialog!.onRemove())

    expect(mockApi.removeFromWatchlist).toHaveBeenCalledExactlyOnceWith(1, 10)
    expect(current().statusDialog).toBeNull()
    expect(current().added).toBeNull()
  })

  it('keeps the options on their title when another add finishes', async () => {
    const settle = holdAdds()
    const { current, openChange } = setup()
    act(() => { void current().handleAddToWatchlist(dune, 'WANT_TO_WATCH') })
    await settle('Dune', 'finish')
    act(() => { void current().handleAddToWatchlist(dark, 'WANT_TO_WATCH') })
    openChange()
    await settle('Dark', 'finish')

    expect(current().statusDialog?.name).toBe('Dune')
  })

  it('hides when another list is selected', async () => {
    const { current, add, selectList } = setup()
    await add(dune)
    selectList(2)

    expect(current().added).toBeNull()
  })

  it('can be dismissed, along with adds still being saved', async () => {
    const settle = holdAdds()
    const { current } = setup()
    act(() => { void current().handleAddToWatchlist(dune, 'WANT_TO_WATCH') })
    act(() => current().dismissAdded())
    await settle('Dune', 'finish')

    expect(current().added).toBeNull()
  })
})

describe('useTitleCardActions per list (#473)', () => {
  const DUNE = 'tmdb-1'

  it('starts a list without the previous list\'s statuses, and can add to it', async () => {
    const { current, add, selectList } = setup()
    await add(dune)
    expect(current().cardStatus[DUNE]).toBe('WANT_TO_WATCH')

    selectList(2)
    expect(current().cardStatus[DUNE]).toBeUndefined()
    expect(current().entryIds[DUNE]).toBeUndefined()

    await add(dune)
    expect(mockApi.addToWatchlist).toHaveBeenLastCalledWith(2, 1, 'WANT_TO_WATCH')
  })

  it('never sends an entry id from another list', async () => {
    const { current, add, selectList } = setup()
    await add(dune)
    selectList(2)
    await act(() => current().handleChangeStatus(dune, 'WATCHED'))
    await act(() => current().handleRemove(dune))

    expect(mockApi.updateWatchlistEntry).not.toHaveBeenCalled()
    expect(mockApi.removeFromWatchlist).not.toHaveBeenCalled()
  })

  it.each([
    ['finish', 'WANT_TO_WATCH'],
    ['fail', 'error'],
  ] as const)('keeps an add on its own list when it settles after a switch (%s)', async (how, status) => {
    const settle = holdAdds()
    const { current, selectList } = setup()
    act(() => { void current().handleAddToWatchlist(dune, 'WANT_TO_WATCH') })
    selectList(2)
    expect(current().cardStatus[DUNE]).toBeUndefined()

    await settle('Dune', how)
    expect(current().cardStatus[DUNE]).toBeUndefined()
    expect(current().entryIds[DUNE]).toBeUndefined()

    selectList(1)
    expect(current().cardStatus[DUNE]).toBe(status)
  })

  it.each(['change', 'removal'] as const)('puts a failed %s back on its own list after a switch', async kind => {
    let fail: (e: Error) => void = () => {}
    const held = () => new Promise<never>((_, reject) => { fail = reject })
    mockApi.updateWatchlistEntry.mockImplementation(held)
    mockApi.removeFromWatchlist.mockImplementation(held)
    const { current, add, selectList } = setup()
    await add(dune)
    act(() => {
      void (kind === 'change' ? current().handleChangeStatus(dune, 'WATCHED') : current().handleRemove(dune))
    })
    selectList(2)
    await act(async () => { fail(new Error('network down')) })

    expect(current().cardStatus[DUNE]).toBeUndefined()
    selectList(1)
    expect(current().cardStatus[DUNE]).toBe('WANT_TO_WATCH')
    expect(current().entryIds[DUNE]).toBe(10)
  })

  it('writes a late seed to the list it was loaded for', () => {
    const { current, selectList } = setup()
    const { setCardStatus, setEntryIds } = current()
    selectList(2)
    act(() => {
      setCardStatus(prev => ({ ...prev, [DUNE]: 'WATCHED' }))
      setEntryIds(prev => ({ ...prev, [DUNE]: 7 }))
    })

    expect(current().cardStatus).toEqual({})
    expect(current().entryIds).toEqual({})
  })

  it('closes an open status picker', async () => {
    const { current, add, selectList } = setup()
    await add(dune)
    act(() => current().togglePicker(dune))
    expect(current().pickingKey).toBe(DUNE)
    selectList(2)

    expect(current().pickingKey).toBeNull()
  })

  it('keeps an add in progress when entries are merged for the same list (#305)', () => {
    holdAdds()
    const { current } = setup()
    act(() => { void current().handleAddToWatchlist(dune, 'WANT_TO_WATCH') })
    act(() => current().setCardStatus(prev => ({ ...prev, 'tmdb-2': 'WATCHED' })))

    expect(current().cardStatus).toEqual({ [DUNE]: 'loading', 'tmdb-2': 'WATCHED' })
  })
})
