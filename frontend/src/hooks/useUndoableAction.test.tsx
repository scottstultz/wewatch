import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { UNDO_WINDOW_MS, useUndoableAction } from './useUndoableAction'

function makeAction(name: string, commit = vi.fn().mockResolvedValue(undefined)) {
  return {
    message: `Removed ${name}`,
    errorMessage: `Couldn’t remove ${name}.`,
    commit,
    revert: vi.fn(),
    onCommitted: vi.fn(),
  }
}

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : 'visible'),
  })
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  vi.useRealTimers()
  Reflect.deleteProperty(document, 'visibilityState')
})

describe('useUndoableAction (#448)', () => {
  it('holds the action back until the undo window closes, then sends it once', async () => {
    const { result } = renderHook(() => useUndoableAction())
    const action = makeAction('Dune')

    act(() => result.current.start(action))
    expect(result.current.message).toBe('Removed Dune')
    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS - 1))
    expect(action.commit).not.toHaveBeenCalled()

    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(action.commit).toHaveBeenCalledTimes(1)
    expect(action.onCommitted).toHaveBeenCalledTimes(1)
    expect(action.revert).not.toHaveBeenCalled()
    expect(result.current.message).toBeNull()
  })

  it('never sends an undone action, even after leaving', async () => {
    const { result, unmount } = renderHook(() => useUndoableAction())
    const action = makeAction('Dune')

    act(() => result.current.start(action))
    act(() => result.current.undo())
    expect(action.revert).toHaveBeenCalledTimes(1)
    expect(result.current.message).toBeNull()

    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS * 2))
    unmount()
    expect(action.commit).not.toHaveBeenCalled()
  })

  it('sends at once on unmount, and only once', async () => {
    const { result, unmount } = renderHook(() => useUndoableAction())
    const action = makeAction('Dune')

    act(() => result.current.start(action))
    unmount()
    expect(action.commit).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS)
    expect(action.commit).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['the app is hidden', () => setHidden(true)],
    ['the page is closed', () => window.dispatchEvent(new Event('pagehide'))],
  ])('sends at once when %s', async (_name, leave) => {
    const { result } = renderHook(() => useUndoableAction())
    const action = makeAction('Dune')

    act(() => result.current.start(action))
    await act(async () => leave())

    expect(action.commit).toHaveBeenCalledTimes(1)
    expect(result.current.message).toBeNull()
  })

  it('keeps holding when the app merely becomes visible', async () => {
    const { result } = renderHook(() => useUndoableAction())
    const action = makeAction('Dune')

    act(() => result.current.start(action))
    await act(async () => setHidden(false))

    expect(action.commit).not.toHaveBeenCalled()
  })

  it('finishes the first action when a second one starts', async () => {
    const { result } = renderHook(() => useUndoableAction())
    const first = makeAction('Dune')
    const second = makeAction('Dark')

    act(() => result.current.start(first))
    await act(async () => result.current.start(second))

    expect(first.commit).toHaveBeenCalledTimes(1)
    expect(second.commit).not.toHaveBeenCalled()
    expect(result.current.message).toBe('Removed Dark')
  })

  it('reverts and reports a failure, then clears the error', async () => {
    const { result } = renderHook(() => useUndoableAction())
    const action = makeAction('Dune', vi.fn().mockRejectedValue(new Error('network down')))

    act(() => result.current.start(action))
    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS))
    expect(action.revert).toHaveBeenCalledTimes(1)
    expect(action.onCommitted).not.toHaveBeenCalled()
    expect(result.current.error).toBe('Couldn’t remove Dune.')

    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS))
    expect(result.current.error).toBeNull()
  })

  it('keeps a failure on screen until the user has come back to see it', async () => {
    const { result } = renderHook(() => useUndoableAction())
    const action = makeAction('Dune', vi.fn().mockRejectedValue(new Error('network down')))
    act(() => result.current.start(action))

    await act(async () => setHidden(true))
    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS * 10))
    expect(result.current.error).toBe('Couldn’t remove Dune.')

    await act(async () => setHidden(false))
    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS - 1))
    expect(result.current.error).toBe('Couldn’t remove Dune.')
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(result.current.error).toBeNull()
  })

  it('makes flush wait for an action that is already being sent', async () => {
    let save!: () => void
    const { result } = renderHook(() => useUndoableAction())
    const action = makeAction('Dune', vi.fn(() => new Promise<void>(resolve => { save = resolve })))
    act(() => result.current.start(action))
    await act(() => vi.advanceTimersByTimeAsync(UNDO_WINDOW_MS))

    const flushed = vi.fn()
    void result.current.flush().then(flushed)
    await act(() => vi.advanceTimersByTimeAsync(0))
    expect(flushed).not.toHaveBeenCalled()

    await act(async () => save())
    expect(flushed).toHaveBeenCalledWith(true)
  })
})
