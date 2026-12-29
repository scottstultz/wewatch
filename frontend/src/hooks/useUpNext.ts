import { useCallback, useEffect, useRef, useState } from 'react'
import { formatEpisodeCode } from '../utils/episodeLabels'
import { findFirstEpisode, isFinished, upNextFromEntry } from '../utils/upNext'
import type { useUndoableAction } from './useUndoableAction'
import type { ApiClient } from '../services/api'
import type { NextEpisode, UpNextState } from '../utils/upNext'
import type { SeasonSummary, WatchlistEntryResponse } from '../types/api'

/** How long the button stays off after the episode changes, so a double tap can't mark two. */
export const SETTLE_MS = 600

/** How long the offer to move a finished show to Watched stays (#459). */
export const FINISHED_OFFER_MS = 10_000

type Phase = 'saving' | 'settling'
type Undoable = Pick<ReturnType<typeof useUndoableAction>, 'start' | 'flush' | 'showError'>

/**
 * The next episode of each show on a page, and marking it watched (#455).
 *
 * Saves at once, unlike #448's held actions, because only the server knows which
 * episode follows. Undo is the toggle endpoint: a bulk write with `watched: false`
 * clears the whole season.
 */
export function useUpNext(
  api: ApiClient,
  watchlistId: number | null,
  { start, flush, showError }: Undoable,
  onChanged?: (seasonNumber: number, episodeNumber: number, watched: boolean) => void,
) {
  const [upNext, setUpNext] = useState<Record<number, UpNextState | undefined>>({})
  const [phases, setPhases] = useState<Record<number, Phase | undefined>>({})
  // Read by a second tap before React has rendered the first one's result
  const phaseRef = useRef(new Map<number, Phase>())
  const timersRef = useRef(new Map<number, number>())
  // Per entry, the latest lookup started; older ones must not overwrite it
  const lookupRef = useRef(new Map<number, number>())

  // A show whose last episode was just marked (#459)
  const [finished, setFinished] = useState<WatchlistEntryResponse | null>(null)
  // The latest check; an older one must not bring back a withdrawn offer
  const finishedCheckRef = useRef(0)

  /** Withdraws the offer. Call it before anything that changes the episodes or the status. */
  const dismissFinished = useCallback(() => {
    finishedCheckRef.current++
    setFinished(null)
  }, [])

  useEffect(() => {
    if (!finished) return
    const timer = window.setTimeout(() => setFinished(null), FINISHED_OFFER_MS)
    return () => window.clearTimeout(timer)
  }, [finished])

  const setPhase = useCallback((entryId: number, phase: Phase | undefined) => {
    window.clearTimeout(timersRef.current.get(entryId))
    if (phase) phaseRef.current.set(entryId, phase)
    else phaseRef.current.delete(entryId)
    setPhases(prev => ({ ...prev, [entryId]: phase }))
  }, [])

  const settle = useCallback((entryId: number) => {
    setPhase(entryId, 'settling')
    timersRef.current.set(entryId, window.setTimeout(() => setPhase(entryId, undefined), SETTLE_MS))
  }, [setPhase])

  const lookUp = useCallback(async (entryId: number, find: () => Promise<UpNextState | null>) => {
    const lookup = (lookupRef.current.get(entryId) ?? 0) + 1
    lookupRef.current.set(entryId, lookup)
    const state = await find()
    if (lookupRef.current.get(entryId) === lookup) {
      setUpNext(prev => ({ ...prev, [entryId]: state ?? undefined }))
    }
    return state
  }, [])

  /** Shows the next episode of entries that were just loaded. Pass a show's seasons if the page has them. */
  const load = useCallback((entries: WatchlistEntryResponse[], seasons?: SeasonSummary[]) => {
    for (const entry of entries) {
      if (entry.type !== 'TV') continue
      lookUp(entry.id, async () => upNextFromEntry(entry) ?? findFirstEpisode(api, entry.titleId, seasons))
        .catch(() => { /* the page works without it */ })
    }
  }, [api, lookUp])

  /** Asks the server again, after the entry's episodes changed. Rejects if that fails. */
  const refresh = useCallback((entry: WatchlistEntryResponse) => {
    dismissFinished()
    const check = finishedCheckRef.current
    return lookUp(entry.id, async () => {
      if (watchlistId == null) return null
      const latest = await api.getWatchlistEntry(watchlistId, entry.id)
      if (latest.status !== 'WATCHED') {
        // Not awaited: it's only an offer, and "Up next" shouldn't wait for it
        isFinished(api, latest)
          .then(done => { if (done && finishedCheckRef.current === check) setFinished(latest) })
          .catch(() => { /* the page works without it */ })
      }
      return upNextFromEntry(latest) ?? findFirstEpisode(api, entry.titleId)
    })
  }, [api, watchlistId, lookUp, dismissFinished])

  const showFollowing = useCallback(async (entry: WatchlistEntryResponse) => {
    try {
      return await refresh(entry)
    } catch {
      // The episode on screen is out of date now, so don't offer it again
      setUpNext(prev => ({ ...prev, [entry.id]: undefined }))
      showError('Couldn’t load the next episode. Reload to see it.')
      return null
    }
  }, [refresh, showError])

  const undoMark = useCallback(async (entry: WatchlistEntryResponse, { seasonNumber, episodeNumber }: NextEpisode) => {
    if (watchlistId == null) return
    dismissFinished()
    setPhase(entry.id, 'saving')
    try {
      const toggle = () => api.toggleEpisode(watchlistId, entry.id, seasonNumber, episodeNumber)
      const result = await toggle()
      // Someone else on a shared list had already unmarked it, so that marked it again
      if (result.watched) await toggle()
    } catch {
      showError(`Couldn’t undo. ${formatEpisodeCode(seasonNumber, episodeNumber)} is still marked watched.`)
      setPhase(entry.id, undefined)
      return
    }
    onChanged?.(seasonNumber, episodeNumber, false)
    await showFollowing(entry)
    settle(entry.id)
  }, [api, watchlistId, onChanged, dismissFinished, setPhase, settle, showError, showFollowing])

  const mark = useCallback(async (entry: WatchlistEntryResponse, episode: NextEpisode) => {
    if (watchlistId == null || phaseRef.current.has(entry.id)) return
    const { seasonNumber, episodeNumber } = episode
    const code = formatEpisodeCode(seasonNumber, episodeNumber)
    dismissFinished()
    setPhase(entry.id, 'saving')
    showError(null)

    // A held "Mark all unwatched" must land first, or it would clear this episode too
    if (!(await flush())) {
      setPhase(entry.id, undefined)
      return
    }
    try {
      await api.bulkMarkSeason(watchlistId, entry.id, seasonNumber, true, [episodeNumber])
    } catch {
      showError(`Couldn’t mark ${code} watched. Please try again.`)
      setPhase(entry.id, undefined)
      return
    }

    const next = await showFollowing(entry)
    settle(entry.id)
    // The bulk write skips unaired episodes without an error (#239)
    if (next?.kind === 'episode'
      && next.episode.seasonNumber === seasonNumber && next.episode.episodeNumber === episodeNumber) {
      showError(`${code} hasn’t aired yet.`)
      return
    }
    onChanged?.(seasonNumber, episodeNumber, true)
    start({
      message: `Marked ${code} watched`,
      errorMessage: '',
      // Already saved: closing the undo window only takes the offer away
      commit: async () => {},
      revert: () => void undoMark(entry, episode),
    })
  }, [api, watchlistId, flush, start, onChanged, dismissFinished, setPhase, settle, showError, showFollowing, undoMark])

  return {
    upNext,
    phases,
    load,
    refresh,
    mark,
    // The page may have switched to another list meanwhile
    finished: finished?.watchlistId === watchlistId ? finished : null,
    dismissFinished,
  }
}
