import { useCallback, useEffect, useRef, useState } from 'react'
import { cardKey } from '../components/TitleCard'
import type { CardStatus } from '../components/TitleCard'
import type { StatusDialogProps } from '../components/StatusDialog'
import { STATUS_LABELS } from '../components/StatusPicker'
import type { SnackbarOffer } from '../components/UndoSnackbar'
import { useWatchlists } from '../contexts/WatchlistContext'
import type { ApiClient } from '../services/api'
import type { TitleSearchResponse, WatchStatus } from '../types/api'

/** How long "Added … to …" stays (#462). */
export const ADDED_MESSAGE_MS = 6000

/** One list's cards, by `cardKey`. */
interface ListCards {
  status: Record<string, CardStatus>
  entryIds: Record<string, number>
}

const NO_CARDS: ListCards = { status: {}, entryIds: {} }

/**
 * Add-to-watchlist state machine shared by every page that renders TitleCards.
 * Each mutation updates optimistically and reverts on failure; the caller gets
 * setCardStatus/setEntryIds so it can seed both from an existing watchlist.
 *
 * Everything is kept per list (#473). The setters and handlers belong to the list that was
 * selected when they were created, so an answer that arrives after a switch can't touch
 * the new list's cards.
 *
 * `added` and `statusDialog` confirm the last add and let it be changed (#462): render
 * them with UndoSnackbar and StatusDialog.
 */
export function useTitleCardActions(api: ApiClient, selectedWatchlistId: number | null) {
  const listKey = String(selectedWatchlistId)
  const [cardsByList, setCardsByList] = useState<Record<string, ListCards>>({})
  const { status: cardStatus, entryIds } = cardsByList[listKey] ?? NO_CARDS
  const [picking, setPicking] = useState<{ listKey: string; key: string } | null>(null)
  const pickingKey = picking?.listKey === listKey ? picking.key : null
  const { watchlists } = useWatchlists()
  // An object, so that adding the same title again restarts the timer
  const [lastAdded, setLastAdded] = useState<{ title: TitleSearchResponse; watchlistId: number } | null>(null)
  const [changing, setChanging] = useState<TitleSearchResponse | null>(null)
  // Adds can finish out of order; the one tapped last keeps the message
  const tapCountRef = useRef(0)
  const shownTapRef = useRef(0)

  const setCardStatus = useCallback((update: (prev: ListCards['status']) => ListCards['status']) => {
    setCardsByList(prev => {
      const cards = prev[listKey] ?? NO_CARDS
      return { ...prev, [listKey]: { ...cards, status: update(cards.status) } }
    })
  }, [listKey])

  const setEntryIds = useCallback((update: (prev: ListCards['entryIds']) => ListCards['entryIds']) => {
    setCardsByList(prev => {
      const cards = prev[listKey] ?? NO_CARDS
      return { ...prev, [listKey]: { ...cards, entryIds: update(cards.entryIds) } }
    })
  }, [listKey])

  // Stays while the options are open, which also gives focus somewhere to go back to
  useEffect(() => {
    if (!lastAdded || changing) return
    const timer = window.setTimeout(() => setLastAdded(null), ADDED_MESSAGE_MS)
    return () => window.clearTimeout(timer)
  }, [lastAdded, changing])

  /** Clears the message, and keeps adds still being saved from showing one. */
  const dismissAdded = useCallback(() => {
    shownTapRef.current = tapCountRef.current
    setLastAdded(null)
    setChanging(null)
  }, [])

  async function handleAddToWatchlist(title: TitleSearchResponse, status: WatchStatus) {
    if (!selectedWatchlistId) return
    const key = cardKey(title)
    const tap = ++tapCountRef.current
    setCardStatus(prev => ({ ...prev, [key]: 'loading' }))
    try {
      const titleId = await api.findOrCreateTitle(title)
      const created = await api.addToWatchlist(selectedWatchlistId, titleId, status)
      setEntryIds(prev => ({ ...prev, [key]: created.id }))
      setCardStatus(prev => ({ ...prev, [key]: created.status }))
      if (tap > shownTapRef.current) {
        shownTapRef.current = tap
        setLastAdded({ title, watchlistId: selectedWatchlistId })
      }
    } catch {
      setCardStatus(prev => ({ ...prev, [key]: 'error' }))
    }
  }

  function togglePicker(title: TitleSearchResponse) {
    const key = cardKey(title)
    setPicking(pickingKey === key ? null : { listKey, key })
  }

  async function handleChangeStatus(title: TitleSearchResponse, newStatus: WatchStatus) {
    if (!selectedWatchlistId) return
    const key = cardKey(title)
    setPicking(null)
    const entryId = entryIds[key]
    const previous = cardStatus[key]
    if (entryId == null || previous === newStatus) return
    setCardStatus(prev => ({ ...prev, [key]: newStatus }))
    try {
      await api.updateWatchlistEntry(selectedWatchlistId, entryId, newStatus)
    } catch {
      setCardStatus(prev => ({ ...prev, [key]: previous }))
    }
  }

  async function handleRemove(title: TitleSearchResponse) {
    if (!selectedWatchlistId) return
    const key = cardKey(title)
    setPicking(null)
    const entryId = entryIds[key]
    const previous = cardStatus[key]
    if (entryId == null) return
    setCardStatus(prev => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    setEntryIds(prev => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    try {
      await api.removeFromWatchlist(selectedWatchlistId, entryId)
    } catch {
      setCardStatus(prev => ({ ...prev, [key]: previous }))
      setEntryIds(prev => ({ ...prev, [key]: entryId }))
    }
  }

  /** The title's status on the list, or null while it isn't on it. */
  function savedStatus(title: TitleSearchResponse): WatchStatus | null {
    const status = cardStatus[cardKey(title)]
    return status && status !== 'idle' && status !== 'loading' && status !== 'error' ? status : null
  }

  // Read from the card's status, so the message can't disagree with the card. Hidden
  // on another list, where Change would send this list's entry id.
  const addedStatus = lastAdded?.watchlistId === selectedWatchlistId ? savedStatus(lastAdded.title) : null
  const added: SnackbarOffer | null = lastAdded && addedStatus && {
    message: `Added ${lastAdded.title.name} to ${
      watchlists.find(w => w.id === lastAdded.watchlistId)?.name ?? 'your list'
    } · ${STATUS_LABELS[addedStatus]}`,
    actionLabel: 'Change',
    onAccept: () => setChanging(lastAdded.title),
  }

  const changingStatus = changing && savedStatus(changing)
  const statusDialog: StatusDialogProps | null = changing && changingStatus && {
    name: changing.name,
    current: changingStatus,
    onSelect: status => {
      setChanging(null)
      void handleChangeStatus(changing, status)
    },
    onRemove: () => {
      setChanging(null)
      void handleRemove(changing)
    },
    onClose: () => setChanging(null),
  }

  return {
    added,
    statusDialog,
    dismissAdded,
    cardStatus,
    setCardStatus,
    entryIds,
    setEntryIds,
    pickingKey,
    handleAddToWatchlist,
    togglePicker,
    handleChangeStatus,
    handleRemove,
  }
}
