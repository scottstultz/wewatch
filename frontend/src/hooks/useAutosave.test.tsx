import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { AUTOSAVE_DELAY_MS, SAVED_MESSAGE_MS, useAutosave } from './useAutosave'

/** Saves that the test finishes by hand, in any order. */
function heldSaves() {
  const pending: { resolve: () => void; reject: () => void }[] = []
  const save = vi.fn<(value: string) => Promise<void>>(() => new Promise<void>((resolve, reject) => {
    pending.push({ resolve, reject: () => reject(new Error('down')) })
  }))
  return { save, pending }
}

const setVisibility = (state: DocumentVisibilityState) =>
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('useAutosave (#465)', () => {
  it('groups rapid changes into one save with the latest value', async () => {
    const { save, pending } = heldSaves()
    const { result } = renderHook(() => useAutosave(save))

    act(() => result.current.schedule('a'))
    await advance(AUTOSAVE_DELAY_MS - 1)
    act(() => result.current.schedule('b'))
    await advance(AUTOSAVE_DELAY_MS - 1)
    expect(save).not.toHaveBeenCalled()
    expect(result.current.state).toBe('saving')

    await advance(1)
    expect(save.mock.calls).toEqual([['b']])

    await act(async () => pending[0].resolve())
    expect(result.current.state).toBe('saved')
    await advance(SAVED_MESSAGE_MS)
    expect(result.current.state).toBe('idle')
  })

  it('does not call a newer change saved when an older save finishes', async () => {
    const { save, pending } = heldSaves()
    const { result } = renderHook(() => useAutosave(save))
    act(() => result.current.schedule('a'))
    await advance(AUTOSAVE_DELAY_MS)
    act(() => result.current.schedule('b'))

    await act(async () => pending[0].resolve())
    expect(result.current.state).toBe('saving')

    await advance(AUTOSAVE_DELAY_MS)
    await act(async () => pending[1].resolve())
    expect(result.current.state).toBe('saved')
    expect(save.mock.calls).toEqual([['a'], ['b']])
  })

  it('does not report an older failure over a newer change', async () => {
    const { save, pending } = heldSaves()
    const { result } = renderHook(() => useAutosave(save))
    act(() => result.current.schedule('a'))
    await advance(AUTOSAVE_DELAY_MS)
    act(() => result.current.schedule('b'))

    await act(async () => pending[0].reject())
    expect(result.current.state).toBe('saving')
  })

  it('keeps a failed change, and sends it again on request', async () => {
    const { save, pending } = heldSaves()
    const { result } = renderHook(() => useAutosave(save))
    act(() => result.current.schedule('a'))
    await advance(AUTOSAVE_DELAY_MS)
    await act(async () => pending[0].reject())
    expect(result.current.state).toBe('error')
    await advance(60_000)
    expect(result.current.state).toBe('error')

    act(() => result.current.flush())
    expect(result.current.state).toBe('saving')
    await act(async () => pending[1].resolve())
    expect(save.mock.calls).toEqual([['a'], ['a']])
    expect(result.current.state).toBe('saved')
  })

  it.each([
    ['the page closes', () => window.dispatchEvent(new Event('pagehide'))],
    ['the app is hidden', () => {
      setVisibility('hidden')
      document.dispatchEvent(new Event('visibilitychange'))
    }],
  ])('sends a waiting change at once when %s, and only once', async (_name, leave) => {
    const { save } = heldSaves()
    const { result, unmount } = renderHook(() => useAutosave(save))
    act(() => result.current.schedule('a'))

    act(leave)
    expect(save.mock.calls).toEqual([['a']])
    await advance(AUTOSAVE_DELAY_MS)
    unmount()
    expect(save).toHaveBeenCalledOnce()
  })

  it('sends a waiting change when the user opens another page', () => {
    const { save } = heldSaves()
    const { result, unmount } = renderHook(() => useAutosave(save))
    act(() => result.current.schedule('a'))

    unmount()
    expect(save.mock.calls).toEqual([['a']])
  })

  it('sends nothing when nothing changed', () => {
    const { save } = heldSaves()
    const { unmount } = renderHook(() => useAutosave(save))
    act(() => { window.dispatchEvent(new Event('pagehide')) })
    unmount()
    expect(save).not.toHaveBeenCalled()
  })
})
