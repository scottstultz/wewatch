import { useCallback, useEffect, useRef, useState } from 'react'

export const AUTOSAVE_DELAY_MS = 800
export const SAVED_MESSAGE_MS = 3000

/** `saving` starts with the change itself, so an unsent one never looks saved. */
export type AutosaveState = 'idle' | 'saving' | 'saved' | 'error'

/**
 * Saves the latest value shortly after the last change (#465). Leaving sends a
 * waiting or failed change at once: on unmount, on pagehide, and when the app is
 * hidden, which is the last event iOS reliably sends before it closes an app.
 *
 * `save` must send the whole value and keep requests in order, since a new change
 * can be sent while an older one is still on its way.
 */
export function useAutosave<T>(save: (value: T) => Promise<unknown>) {
  const [state, setState] = useState<AutosaveState>('idle')
  // The latest change until the server has it. An object, to tell changes apart.
  const unsavedRef = useRef<{ value: T; sending: boolean } | null>(null)
  const timerRef = useRef<number | undefined>(undefined)
  const saveRef = useRef(save)
  useEffect(() => { saveRef.current = save })

  /** Sends the waiting or failed change now, if there is one. */
  const flush = useCallback(() => {
    window.clearTimeout(timerRef.current)
    const change = unsavedRef.current
    if (!change || change.sending) return
    change.sending = true
    setState('saving')
    saveRef.current(change.value).then(
      () => {
        if (unsavedRef.current !== change) return
        unsavedRef.current = null
        setState('saved')
      },
      () => {
        if (unsavedRef.current !== change) return
        change.sending = false
        setState('error')
      },
    )
  }, [])

  const schedule = useCallback((value: T) => {
    unsavedRef.current = { value, sending: false }
    setState('saving')
    window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(flush, AUTOSAVE_DELAY_MS)
  }, [flush])

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flush()
    }
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      flush()
    }
  }, [flush])

  useEffect(() => {
    if (state !== 'saved') return
    const timer = window.setTimeout(() => setState('idle'), SAVED_MESSAGE_MS)
    return () => window.clearTimeout(timer)
  }, [state])

  return { state, schedule, flush }
}
