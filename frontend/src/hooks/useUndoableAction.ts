import { useCallback, useEffect, useRef, useState } from 'react'

export const UNDO_WINDOW_MS = 6000

interface UndoableAction {
  message: string
  errorMessage: string
  /** Sends the change. Must not need the page, which may already be gone. */
  commit: () => Promise<void>
  /** Shows the original state again, after Undo or a failed commit. */
  revert: () => void
  onCommitted?: () => void
}

/**
 * Holds a destructive request back until its undo window closes (#448), so Undo
 * leaves the server untouched. The caller hides the affected data meanwhile.
 *
 * Leaving finishes the action instead of dropping it: on unmount, on pagehide,
 * and when the app is hidden, which is the last event iOS reliably sends before
 * it closes an app.
 */
export function useUndoableAction() {
  const [message, setMessage] = useState<string | null>(null)
  // An object, so that the same failure twice restarts its timer
  const [failure, setFailure] = useState<{ message: string } | null>(null)
  const pendingRef = useRef<UndoableAction | null>(null)
  const timerRef = useRef<number | undefined>(undefined)
  const inFlightRef = useRef<Promise<boolean>>(Promise.resolve(true))

  const takePending = useCallback(() => {
    const action = pendingRef.current
    pendingRef.current = null
    window.clearTimeout(timerRef.current)
    if (action) setMessage(null)
    return action
  }, [])

  /**
   * Sends the held action now. Resolves once nothing is being sent any more, to
   * false if the last action failed.
   */
  const flush = useCallback((): Promise<boolean> => {
    const action = takePending()
    if (!action) return inFlightRef.current

    const send = async () => {
      try {
        await action.commit()
        action.onCommitted?.()
        return true
      } catch {
        action.revert()
        setFailure({ message: action.errorMessage })
        return false
      }
    }
    const sent = send()
    inFlightRef.current = sent
    // A failure is reported once; it must not make every later flush fail too
    void sent.then(() => {
      if (inFlightRef.current === sent) inFlightRef.current = Promise.resolve(true)
    })
    return sent
  }, [takePending])

  const start = useCallback((action: UndoableAction) => {
    void flush()
    pendingRef.current = action
    setMessage(action.message)
    timerRef.current = window.setTimeout(() => void flush(), UNDO_WINDOW_MS)
  }, [flush])

  const undo = useCallback(() => {
    takePending()?.revert()
  }, [takePending])

  /** Shows a failure that didn't come from a held action, or clears the current one. */
  const showError = useCallback((error: string | null) => {
    setFailure(error == null ? null : { message: error })
  }, [])

  useEffect(() => {
    const onLeave = () => void flush()
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') void flush()
    }
    window.addEventListener('pagehide', onLeave)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('pagehide', onLeave)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      void flush()
    }
  }, [flush])

  // Clear a failure only after it has been on screen for a while: switching apps
  // sends the action, so it can fail while nobody is looking.
  useEffect(() => {
    if (!failure) return
    let timer: number | undefined
    const startWhenVisible = () => {
      if (timer === undefined && document.visibilityState !== 'hidden') {
        timer = window.setTimeout(() => setFailure(null), UNDO_WINDOW_MS)
      }
    }
    startWhenVisible()
    document.addEventListener('visibilitychange', startWhenVisible)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', startWhenVisible)
    }
  }, [failure])

  return { message, error: failure?.message ?? null, start, undo, flush, showError }
}
