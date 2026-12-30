import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useApi } from '../contexts/AuthContext'
import { useWatchlists } from '../contexts/WatchlistContext'
import MarkUpToDialog from '../components/MarkUpToDialog'
import OverviewCastPanel from '../components/OverviewCastPanel'
import LoadingStatus from '../components/LoadingStatus'
import { BoxPlaceholder, EpisodesPlaceholder, HeaderPlaceholder, PanelPlaceholder, PosterGridPlaceholder, TextPlaceholder, UpNextPlaceholder } from '../components/Placeholders'
import StatusBadge from '../components/StatusBadge'
import StatusDialog from '../components/StatusDialog'
import StatusPicker, { STATUS_LABELS } from '../components/StatusPicker'
import ThumbsRating from '../components/ThumbsRating'
import TitleCard, { cardKey } from '../components/TitleCard'
import UndoSnackbar from '../components/UndoSnackbar'
import UpNext from '../components/UpNext'
import ViewOnlyNote from '../components/ViewOnlyNote'
import WhereToWatch from '../components/WhereToWatch'
import { useCanEdit } from '../hooks/useCanEdit'
import { useTitleCardActions } from '../hooks/useTitleCardActions'
import { useUndoableAction } from '../hooks/useUndoableAction'
import { useUpNext } from '../hooks/useUpNext'
import { usePageTitle } from '../hooks/usePageTitle'
import { formatEpisodeCode, isFutureDate } from '../utils/episodeLabels'
import { episodeWindow, windowStart } from '../utils/episodeWindow'
import { formatYear } from '../utils/formatYear'
import { countEpisodes, episodeCountLabel, groupBySeason } from '../utils/markUpTo'
import type {
  EpisodeDetail,
  EpisodeProgress,
  SeasonEpisodes,
  SeasonSummary,
  TitleDetailResponse,
  TitleRating,
  TitleSearchResponse,
  WatchlistEntryResponse,
  WatchStatus,
} from '../types/api'

function progressKey(season: number, episode: number) {
  return `s${season}e${episode}`
}

function withSeasonCleared(p: EpisodeProgress, season: number | null): EpisodeProgress {
  return p.seasonNumber === season ? { ...p, watched: false, watchedAt: null } : p
}

function formatAirDate(dateStr: string | null): string | null {
  if (!dateStr) return null
  try {
    const d = new Date(dateStr + 'T00:00:00')
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
  } catch {
    return dateStr
  }
}

function ShowDetailPage() {
  const { entryId: entryIdParam } = useParams<{ entryId: string }>()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const api = useApi()
  const { selectedWatchlistId } = useWatchlists()

  const watchlistId = Number(searchParams.get('wl')) || selectedWatchlistId
  const entryId = Number(entryIdParam)
  // Everything but the list is Library's own view: tab, genres and sort (#461)
  const libraryParams = new URLSearchParams(searchParams)
  libraryParams.delete('wl')
  const librarySearch = libraryParams.toString()
  const libraryPath = librarySearch ? `/library?${librarySearch}` : '/library'

  // ── State ──────────────────────────────────────────────────

  const [entry, setEntry] = useState<WatchlistEntryResponse | null>(null)
  // Kept apart from `entry` (#442): the detail, season and episode effects all
  // depend on `entry`, so writing a new status into it would refetch everything
  // and reset the selected season.
  const [status, setStatus] = useState<WatchStatus | null>(null)
  // Kept apart from `entry` for the same reason
  const [myRating, setMyRating] = useState<TitleRating | null>(null)
  // Someone who hasn't started the show may still be deciding, so its details come
  // first (#457). Set once per visit, or ticking an episode would move the page.
  const [detailsFirst, setDetailsFirst] = useState(false)
  const [pickingStatus, setPickingStatus] = useState(false)
  const [isSavingStatus, setIsSavingStatus] = useState(false)
  const [statusError, setStatusError] = useState<string | null>(null)
  const [detail, setDetail] = useState<TitleDetailResponse | null>(null)
  const [seasons, setSeasons] = useState<SeasonSummary[]>([])
  const [activeSeason, setActiveSeason] = useState<number | null>(null)
  const [episodes, setEpisodes] = useState<EpisodeDetail[]>([])
  // A long season shows only the episodes around the next one (#457)
  const [firstShown, setFirstShown] = useState(0)
  const [showAllEpisodes, setShowAllEpisodes] = useState(false)
  const episodeListRef = useRef<HTMLElement>(null)
  const [savedProgress, setProgress] = useState<Map<string, EpisodeProgress>>(new Map())
  const [savedAllProgress, setAllProgress] = useState<EpisodeProgress[]>([])
  // The season shown as unwatched before that is saved (#448). Applied on top of
  // the saved progress, so Undo or a failure only has to lift it.
  const [clearedSeason, setClearedSeason] = useState<number | null>(null)
  const progress = useMemo(
    () => new Map([...savedProgress].map(([key, p]) => [key, withSeasonCleared(p, clearedSeason)])),
    [savedProgress, clearedSeason],
  )
  const allProgress = useMemo(
    () => savedAllProgress.map(p => withSeasonCleared(p, clearedSeason)),
    [savedAllProgress, clearedSeason],
  )
  const undoable = useUndoableAction()
  const { message: undoMessage, error: undoError, start: startUndoable, undo, flush, showError } = undoable

  // Shows episodes saved outside the list, of any season, in the list and progress bar
  const applyRows = useCallback((rows: EpisodeProgress[]) => {
    const byKey = new Map(rows.map(p => [progressKey(p.seasonNumber, p.episodeNumber), p]))
    setProgress(map => new Map([...map, ...byKey]))
    setAllProgress(all => [
      ...all.filter(p => !byKey.has(progressKey(p.seasonNumber, p.episodeNumber))),
      ...rows,
    ])
  }, [])

  // An episode marked or unmarked through "Up next" (#455)
  const applyWatched = useCallback((seasonNumber: number, episodeNumber: number, watched: boolean) => {
    applyRows([{
      id: 0,
      watchlistEntryId: entryId,
      seasonNumber,
      episodeNumber,
      watched,
      watchedAt: watched ? new Date().toISOString() : null,
    }])
  }, [entryId, applyRows])
  // Kept apart from `entry` for the same reason as `status` above
  const {
    upNext,
    phases: upNextPhases,
    load: loadUpNext,
    refresh: refreshUpNext,
    mark: markUpNext,
    finished,
    dismissFinished,
  } = useUpNext(api, watchlistId, undoable, applyWatched)

  // "More Like This" (#363) — the #358 tab, second consumer. Lazily fetched
  // only when the user opens the tab; held in state so toggling doesn't refetch.
  const [recommendations, setRecommendations] = useState<TitleSearchResponse[] | null>(null)
  const [recsRequested, setRecsRequested] = useState(false)
  const [recsLoading, setRecsLoading] = useState(false)
  // The tiles stay hidden until the watchlist has reconciled once, so an
  // optimistic add can't be clobbered by an in-flight reconcile (#305).
  const [seeded, setSeeded] = useState(false)
  // Bound to watchlistId, not selectedWatchlistId: the page reads and writes
  // everything else against the ?wl= list, and seeding from one list while
  // mutating another would send that list's entryId to the wrong watchlist.
  const {
    cardStatus,
    setCardStatus,
    setEntryIds,
    pickingKey,
    handleAddToWatchlist,
    togglePicker,
    handleChangeStatus: handleCardChangeStatus,
    handleRemove,
    added,
    statusDialog,
  } = useTitleCardActions(api, watchlistId)

  const [isLoadingEntry, setIsLoadingEntry] = useState(true)
  const [isLoadingSeasons, setIsLoadingSeasons] = useState(false)
  // What the episode list was loaded for. Comparing it with what is selected leaves no gap
  // between choosing a season and starting to load it (#468)
  const [episodesFor, setEpisodesFor] = useState<{ entry: WatchlistEntryResponse; season: number } | null>(null)
  const [detailFailed, setDetailFailed] = useState(false)
  const [togglingEpisodes, setTogglingEpisodes] = useState<Set<string>>(new Set())
  const [isBulkMarking, setIsBulkMarking] = useState(false)
  // The episode whose "Mark watched up to here" dialog is open (#458)
  const [markUpTo, setMarkUpTo] = useState<{ seasonNumber: number; episodeNumber: number } | null>(null)
  const [isMarkingUpTo, setIsMarkingUpTo] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const canEdit = useCanEdit(watchlistId)

  const isLoadingEpisodes = entry !== null && activeSeason !== null
    && (episodesFor?.entry !== entry || episodesFor.season !== activeSeason)
  const isLoadingDetail = !detail && !detailFailed
  const isLoadingRecs = recsRequested && recommendations === null

  const pageName = (isLoadingEntry ? null : entry?.name) ?? 'Show details'
  usePageTitle(pageName)

  // ── Load entry ─────────────────────────────────────────────

  useEffect(() => {
    if (!watchlistId || !entryId) return
    let cancelled = false
    setIsLoadingEntry(true)
    setError(null)

    api.getWatchlistEntries(watchlistId)
      .then(entries => {
        if (cancelled) return

        // Seed the "More Like This" grid from the same fetch that resolves the
        // entry (#363) — one call drives both. Merge only, never delete keys, so
        // an add still in flight survives a re-run.
        setCardStatus(prev => {
          const next = { ...prev }
          entries.forEach(e => { next[`${e.externalSource}-${e.externalId}`] = e.status })
          return next
        })
        setEntryIds(prev => {
          const next = { ...prev }
          entries.forEach(e => { next[`${e.externalSource}-${e.externalId}`] = e.id })
          return next
        })

        const found = entries.find(e => e.id === entryId)
        if (!found) {
          setError('Entry not found in this watchlist.')
          setIsLoadingEntry(false)
          return
        }
        if (found.type !== 'TV') {
          navigate('/library', { replace: true })
          return
        }
        setEntry(found)
        setStatus(found.status)
        setMyRating(found.myRating)
        setDetailsFirst(found.status === 'WANT_TO_WATCH' && !found.episodeProgress?.watchedCount)
        // A show that isn't started needs its seasons first; see the effect that loads them
        if (found.episodeProgress) loadUpNext([found])
        // Along with the entry, or "No season data" would show for a moment
        setIsLoadingSeasons(true)
        setIsLoadingEntry(false)
      })
      .catch(() => {
        if (cancelled) return
        setError('Failed to load entry.')
        setIsLoadingEntry(false)
      })
      .finally(() => { if (!cancelled) setSeeded(true) })

    return () => { cancelled = true }
  }, [api, watchlistId, entryId, navigate, setCardStatus, setEntryIds, loadUpNext])

  // ── Load title details once we have the entry ─────────────
  // Details enrich the header; the tracker still works if this fails.

  useEffect(() => {
    if (!entry) return
    let cancelled = false

    api.getTitleDetail(entry.externalSource, entry.externalId, 'TV')
      .then(data => { if (!cancelled) setDetail(data) })
      .catch(() => { if (!cancelled) setDetailFailed(true) /* leave the header un-enriched */ })

    return () => { cancelled = true }
  }, [api, entry])

  // ── "More Like This" (#363) ────────────────────────────────
  // Lazy: only once the user opens the tab (recsRequested), and only once per
  // mount — the result is held in state so toggling doesn't refetch. The page
  // bails to /library for any non-TV entry, so the type is always 'TV'.

  useEffect(() => {
    if (!recsRequested || !entry || recommendations !== null) return
    let cancelled = false
    setRecsLoading(true)

    api.getRecommendations('TV', entry.externalId)
      .then(recs => { if (!cancelled) setRecommendations(recs) })
      .catch(() => { if (!cancelled) setRecommendations([]) })
      .finally(() => { if (!cancelled) setRecsLoading(false) })

    return () => { cancelled = true }
  }, [recsRequested, entry, recommendations, api])

  // Stable identity matters: the panel's trigger effect lists this in its deps.
  const showMoreLikeThis = useCallback(() => setRecsRequested(true), [])

  // Always passed to the panel so the tab is present; the fetch fires only when
  // it's opened. An empty result shows a caption rather than hiding the tab — a
  // lazy tab can't hide without a non-lazy probe (#358).
  function renderMoreLikeThis() {
    if (!seeded || recsLoading || recommendations === null) {
      return <PosterGridPlaceholder />
    }
    if (recommendations.length === 0) {
      return <p className="search-status">No similar titles to show.</p>
    }
    return (
      <div className="title-grid">
        {recommendations.map(rec => (
          <TitleCard
            key={cardKey(rec)}
            title={rec}
            status={cardStatus[cardKey(rec)] ?? 'idle'}
            isPicking={pickingKey === cardKey(rec)}
            canEdit={canEdit}
            onAdd={handleAddToWatchlist}
            onChangeStatus={handleCardChangeStatus}
            onTogglePicker={togglePicker}
            onRemove={handleRemove}
          />
        ))}
      </div>
    )
  }

  // ── Load seasons once we have the entry ────────────────────

  useEffect(() => {
    if (!entry) return
    let cancelled = false
    setIsLoadingSeasons(true)

    Promise.all([
      api.getSeasons(entry.titleId),
      api.getEpisodeProgress(watchlistId!, entry.id),
    ])
      .then(([seasonList, allProg]) => {
        if (cancelled) return
        setSeasons(seasonList)
        setAllProgress(allProg)
        // The entry can be older than the progress, so check both
        if (!entry.episodeProgress && !allProg.some(p => p.watched)) loadUpNext([entry], seasonList)
        const lastWatched = entry.episodeProgress?.lastWatchedSeason ?? null
        const lastWatchedSeason = lastWatched != null ? seasonList.find(s => s.seasonNumber === lastWatched) ?? null : null
        let defaultSeason: number | null = null
        if (lastWatchedSeason != null && lastWatched != null) {
          const watchedInSeason = allProg.filter(p => p.seasonNumber === lastWatched && p.watched).length
          const allWatched = watchedInSeason >= lastWatchedSeason.episodeCount
          if (allWatched) {
            const sorted = [...seasonList].sort((a, b) => a.seasonNumber - b.seasonNumber)
            const next = sorted.find(s => s.seasonNumber > lastWatched)
            defaultSeason = next?.seasonNumber ?? lastWatched
          } else {
            defaultSeason = lastWatched
          }
        }
        if (defaultSeason == null) {
          // Season 0 ("Specials") is already filtered out server-side (#190),
          // so the first season in the list is the right default.
          defaultSeason = seasonList[0]?.seasonNumber ?? null
        }
        setActiveSeason(defaultSeason)
      })
      .catch(() => {
        if (!cancelled) setError('Failed to load season data.')
      })
      .finally(() => { if (!cancelled) setIsLoadingSeasons(false) })

    return () => { cancelled = true }
  }, [api, entry, watchlistId, loadUpNext])

  // ── Load episodes when active season changes ───────────────

  useEffect(() => {
    if (!entry || activeSeason == null || !watchlistId) return
    let cancelled = false
    // Choosing another season and coming back before it loads would match the old answer
    setEpisodesFor(null)

    Promise.all([
      api.getSeasonDetail(entry.titleId, activeSeason),
      api.getEpisodeProgress(watchlistId, entry.id, activeSeason),
    ])
      .then(([detail, prog]) => {
        if (cancelled) return
        setEpisodes(detail.episodes)
        const map = new Map<string, EpisodeProgress>()
        for (const p of prog) {
          map.set(progressKey(p.seasonNumber, p.episodeNumber), p)
        }
        setProgress(map)
        setFirstShown(windowStart(
          detail.episodes.map(ep => map.get(progressKey(activeSeason, ep.episodeNumber))?.watched ?? false),
        ))
      })
      .catch(() => {
        if (!cancelled) setError('Failed to load episodes.')
      })
      .finally(() => { if (!cancelled) setEpisodesFor({ entry, season: activeSeason }) })

    return () => { cancelled = true }
  }, [api, entry, activeSeason, watchlistId])

  // ── Overall progress stats ─────────────────────────────────

  const totalEpisodes = useMemo(
    () => seasons.reduce((sum, s) => sum + s.episodeCount, 0),
    [seasons],
  )

  const watchedCount = useMemo(
    () => allProgress.filter(p => p.watched).length,
    [allProgress],
  )

  const progressPct = totalEpisodes > 0 ? Math.round((watchedCount / totalEpisodes) * 100) : 0

  // Season-level watched count for the active season
  const seasonWatchedCount = useMemo(() => {
    let count = 0
    for (const [, p] of progress) {
      // "Up next" can add an episode of another season
      if (p.watched && p.seasonNumber === activeSeason) count++
    }
    return count
  }, [progress, activeSeason])

  // Only the bulk actions that would change something are offered (#448)
  const airedEpisodes = episodes.filter(ep => !isFutureDate(ep.airDate))
  const canMarkSeasonWatched = airedEpisodes.some(
    ep => activeSeason != null && !progress.get(progressKey(activeSeason, ep.episodeNumber))?.watched,
  )

  const [shownFrom, shownTo] = showAllEpisodes ? [0, episodes.length] : episodeWindow(
    episodes.map(ep => activeSeason != null && (progress.get(progressKey(activeSeason, ep.episodeNumber))?.watched ?? false)),
    firstShown,
  )

  // Earlier episodes appear above the ones on screen, so scroll by as much as those moved
  function handleShowAll() {
    const list = episodeListRef.current
    const row = list?.querySelector('.episode-row')
    const top = row?.getBoundingClientRect().top ?? 0
    flushSync(() => setShowAllEpisodes(true))
    const moved = (row?.getBoundingClientRect().top ?? 0) - top
    if (moved !== 0) window.scrollBy(0, moved)
    list?.focus({ preventScroll: true })
  }

  // The list, "Up next" and "Mark watched up to here" write the same episodes, so only
  // one may save at a time
  const isSavingElsewhere = upNextPhases[entryId] === 'saving' || isMarkingUpTo

  const watchedKeys = useMemo(
    () => new Set(allProgress.filter(p => p.watched).map(p => progressKey(p.seasonNumber, p.episodeNumber))),
    [allProgress],
  )
  const hasEarlierSeasonLeft = seasons.some(s =>
    activeSeason != null && s.seasonNumber < activeSeason
    && allProgress.filter(p => p.watched && p.seasonNumber === s.seasonNumber).length < s.episodeCount)
  const firstUnwatched = airedEpisodes.find(
    ep => activeSeason != null && !progress.get(progressKey(activeSeason, ep.episodeNumber))?.watched,
  )

  /** Whether "Mark watched up to here" would do more than ticking the episode itself (#458). */
  function canMarkUpTo(ep: EpisodeDetail) {
    return canEdit && !isFutureDate(ep.airDate)
      && (hasEarlierSeasonLeft || (firstUnwatched != null && firstUnwatched.episodeNumber < ep.episodeNumber))
  }

  const cannotMarkUpTo = isSavingElsewhere || isBulkMarking || togglingEpisodes.size > 0

  /** After the list changed. The old answer stays if this fails; marking it again is harmless. */
  function updateUpNext() {
    if (entry) refreshUpNext(entry).catch(() => {})
  }

  // ── Toggle episode ─────────────────────────────────────────

  async function handleToggle(seasonNumber: number, episodeNumber: number) {
    if (!watchlistId || !entry) return
    const key = progressKey(seasonNumber, episodeNumber)
    const prev = progress.get(key)
    const wasWatched = prev?.watched ?? false

    dismissFinished()
    setTogglingEpisodes(s => new Set(s).add(key))
    // The server flips whatever it has saved, so a held "Mark all unwatched"
    // must land first. If it fails, this tick no longer means what it said.
    if (!(await flush())) {
      setTogglingEpisodes(s => {
        const next = new Set(s)
        next.delete(key)
        return next
      })
      return
    }

    // Optimistic update
    setProgress(map => {
      const next = new Map(map)
      if (prev) {
        next.set(key, { ...prev, watched: !wasWatched, watchedAt: wasWatched ? null : new Date().toISOString() })
      } else {
        next.set(key, {
          id: 0,
          watchlistEntryId: entry.id,
          seasonNumber,
          episodeNumber,
          watched: true,
          watchedAt: new Date().toISOString(),
        })
      }
      return next
    })
    // Optimistic allProgress update
    setAllProgress(all => {
      const idx = all.findIndex(p => p.seasonNumber === seasonNumber && p.episodeNumber === episodeNumber)
      if (idx >= 0) {
        const updated = [...all]
        updated[idx] = { ...updated[idx], watched: !wasWatched }
        return updated
      } else {
        return [...all, {
          id: 0,
          watchlistEntryId: entry.id,
          seasonNumber,
          episodeNumber,
          watched: true,
          watchedAt: new Date().toISOString(),
        }]
      }
    })

    try {
      const result = await api.toggleEpisode(watchlistId, entry.id, seasonNumber, episodeNumber)
      setProgress(map => {
        const next = new Map(map)
        next.set(key, result)
        return next
      })
      setAllProgress(all => {
        const idx = all.findIndex(p => p.seasonNumber === seasonNumber && p.episodeNumber === episodeNumber)
        if (idx >= 0) {
          const updated = [...all]
          updated[idx] = result
          return updated
        }
        return [...all, result]
      })
      updateUpNext()
    } catch {
      // Revert
      setProgress(map => {
        const next = new Map(map)
        if (prev) next.set(key, prev)
        else next.delete(key)
        return next
      })
      setAllProgress(all => {
        if (prev) {
          return all.map(p =>
            p.seasonNumber === seasonNumber && p.episodeNumber === episodeNumber ? prev : p,
          )
        }
        return all.filter(p => !(p.seasonNumber === seasonNumber && p.episodeNumber === episodeNumber))
      })
    } finally {
      setTogglingEpisodes(s => {
        const next = new Set(s)
        next.delete(key)
        return next
      })
    }
  }

  // ── Thumbs rating (#273) ───────────────────────────────────
  // Optimistic flip with revert; personal, so no canEdit gating

  async function handleRate(rating: TitleRating | null) {
    if (!entry) return
    const previous = myRating
    setMyRating(rating)
    try {
      if (rating) await api.rateTitle(entry.titleId, rating)
      else await api.clearTitleRating(entry.titleId)
    } catch {
      setMyRating(previous)
    }
  }

  // ── Status (#442) ──────────────────────────────────────────
  // Optimistic with revert. The chip is disabled while saving, so a slow
  // failure can't revert over a newer choice.

  /** Resolves to false if it couldn't be saved. */
  async function saveStatus(newStatus: WatchStatus): Promise<boolean> {
    if (!watchlistId || !entry) return false
    dismissFinished()
    const previous = status
    setStatus(newStatus)
    setStatusError(null)
    setIsSavingStatus(true)
    try {
      await api.updateWatchlistEntry(watchlistId, entry.id, newStatus)
      return true
    } catch {
      setStatus(previous)
      return false
    } finally {
      setIsSavingStatus(false)
    }
  }

  async function handleChangeStatus(newStatus: WatchStatus) {
    setPickingStatus(false)
    if (newStatus === status) return
    if (!(await saveStatus(newStatus))) setStatusError('Failed to update status. Try again.')
  }

  // ── Finished show (#459) ───────────────────────────────────

  async function handleMoveToWatched(name: string) {
    setPickingStatus(false)
    showError(null)
    // Withdraws the Undo of the last episode, which would leave it unwatched
    void flush()
    // Reported in the snackbar, since the header may be scrolled away
    if (!(await saveStatus('WATCHED'))) showError(`Couldn’t move ${name} to Watched. Please try again.`)
  }

  // ── Bulk mark season ───────────────────────────────────────

  async function handleMarkSeasonWatched() {
    if (!watchlistId || !entry || activeSeason == null) return
    setIsBulkMarking(true)
    // Also withdraws the Undo of an episode this marks again
    await flush()
    try {
      // Unaired episodes can't be marked watched (the backend rejects them too)
      const epNumbers = airedEpisodes.map(ep => ep.episodeNumber)
      await api.bulkMarkSeason(watchlistId, entry.id, activeSeason, true, epNumbers)
      // Re-fetch progress for this season and the overall progress
      const [seasonProg, allProg] = await Promise.all([
        api.getEpisodeProgress(watchlistId, entry.id, activeSeason),
        api.getEpisodeProgress(watchlistId, entry.id),
      ])
      const map = new Map<string, EpisodeProgress>()
      for (const p of seasonProg) {
        map.set(progressKey(p.seasonNumber, p.episodeNumber), p)
      }
      setProgress(map)
      setAllProgress(allProg)
      updateUpNext()
    } catch {
      setError('Failed to update season.')
    } finally {
      setIsBulkMarking(false)
    }
  }

  // Held back until Undo closes (#448): saving at once would lose each episode's
  // original watchedAt, which decides the season this page opens on.
  function handleMarkSeasonUnwatched() {
    if (!watchlistId || !entry || activeSeason == null) return
    dismissFinished()
    const season = activeSeason
    const seasonName = seasons.find(s => s.seasonNumber === season)?.name ?? 'season'
    const epNumbers = episodes.map(ep => ep.episodeNumber)
    // Another season may have been cleared while this one was being saved
    const stopHiding = () => setClearedSeason(prev => (prev === season ? null : prev))
    startUndoable({
      message: `Marked ${seasonName} unwatched`,
      errorMessage: `Couldn’t mark ${seasonName} unwatched. Please try again.`,
      commit: () => api.bulkMarkSeason(watchlistId, entry.id, season, false, epNumbers),
      revert: stopHiding,
      onCommitted: () => {
        setProgress(map => new Map([...map].map(([key, p]) => [key, withSeasonCleared(p, season)])))
        setAllProgress(all => all.map(p => withSeasonCleared(p, season)))
        stopHiding()
        updateUpNext()
      },
    })
    setClearedSeason(season)
  }

  // ── Mark watched up to an episode (#458) ───────────────────
  // Saves at once, since no watch dates are lost: only unwatched episodes change, so
  // Undo unmarks exactly those again.

  async function handleMarkUpTo(targets: SeasonEpisodes[]) {
    setMarkUpTo(null)
    if (!watchlistId || !entry) return
    dismissFinished()
    showError(null)
    setIsMarkingUpTo(true)
    try {
      // A held "Mark all unwatched" must land first, or it would clear these again.
      // If it fails, the count the user agreed to was wrong.
      if (!(await flush())) return
      const changed = await api.markEpisodes(watchlistId, entry.id, true, targets)
      // Fewer means someone else changed some since the page loaded, so read them all again
      const rows = changed.length < countEpisodes(targets)
        ? await api.getEpisodeProgress(watchlistId, entry.id).catch(() => changed)
        : changed
      // Usually the button goes away now; keep the focus it had near the same place
      if (document.activeElement?.classList.contains('episode-up-to-btn')) {
        episodeListRef.current?.focus({ preventScroll: true })
      }
      applyRows(rows)
      updateUpNext()
      if (changed.length === 0) return
      startUndoable({
        message: `Marked ${episodeCountLabel(changed.length)} watched`,
        errorMessage: '',
        // Already saved: closing the undo window only takes the offer away
        commit: async () => {},
        revert: () => void undoMarkUpTo(changed),
      })
    } catch {
      showError('Couldn’t mark the episodes watched. Please try again.')
    } finally {
      setIsMarkingUpTo(false)
    }
  }

  async function undoMarkUpTo(changed: EpisodeProgress[]) {
    if (!watchlistId || !entry) return
    dismissFinished()
    setIsMarkingUpTo(true)
    try {
      await api.markEpisodes(watchlistId, entry.id, false, groupBySeason(changed))
      applyRows(changed.map(p => ({ ...p, watched: false, watchedAt: null })))
      updateUpNext()
    } catch {
      showError('Couldn’t undo. The episodes are still marked watched.')
    } finally {
      setIsMarkingUpTo(false)
    }
  }

  // ── Render ─────────────────────────────────────────────────

  const backButton = (
    <button
      className="show-detail-back-btn"
      onClick={() => navigate(libraryPath)}
      aria-label="Back to Library"
    >
      &#8592; Library
    </button>
  )

  const bulkPlaceholder = <BoxPlaceholder className="placeholder-bulk" />

  // Before the seasons are known, so with a long one's rows
  const seasonPlaceholder = (
    <>
      <div className="season-selector-wrapper"><BoxPlaceholder className="placeholder-season" /></div>
      <div className="bulk-season-actions">{bulkPlaceholder}</div>
      <EpisodesPlaceholder total={10} />
    </>
  )

  if (isLoadingEntry) {
    return (
      <div className="page">
        {/* The keys keep these the same elements in the loaded page: loading is announced once,
            and the back button keeps its focus or a tap that is under way */}
        <LoadingStatus key="loading" loading />
        <h1 className="visually-hidden">{pageName}</h1>
        <section key="header" className="hero-panel compact-panel show-detail-panel">
          <div className="show-detail-header">
            {backButton}
            <HeaderPlaceholder kind="show" />
            <UpNextPlaceholder />
          </div>
        </section>
        {seasonPlaceholder}
        <PanelPlaceholder />
      </div>
    )
  }

  if (error && !entry) {
    return (
      <div className="page">
        <h1 className="visually-hidden">{pageName}</h1>
        <p className="search-status search-status-error">{error}</p>
        <button className="show-detail-back-btn" onClick={() => navigate(libraryPath)}>
          Back to Library
        </button>
      </div>
    )
  }

  if (!entry) return null

  const showName = entry.name ?? 'this show'
  const offerWatched = canEdit && finished?.id === entry.id && status !== 'WATCHED' && !isSavingStatus

  const activeSeasonData = seasons.find(s => s.seasonNumber === activeSeason)

  const details = (
    <>
      {/* Overview / Cast / More Like This */}
      {isLoadingDetail && <PanelPlaceholder />}
      {detail && (
        <OverviewCastPanel
          overview={detail.overview}
          cast={detail.cast}
          details={detail.genres.length === 0 && !detail.trailerUrl ? undefined : (
            <div className="show-detail-extras">
              {detail.genres.length > 0 && (
                <div className="title-detail-genres">
                  {detail.genres.map(g => (
                    <span key={g} className="title-detail-genre-chip">{g}</span>
                  ))}
                </div>
              )}
              {detail.trailerUrl && (
                <a
                  className="title-detail-trailer"
                  href={detail.trailerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  ▶ Watch trailer
                </a>
              )}
            </div>
          )}
          moreLikeThis={renderMoreLikeThis()}
          onShowMoreLikeThis={showMoreLikeThis}
        />
      )}

      {/* Where to watch (#390) — same data the page already fetched, no new call */}
      <WhereToWatch providers={detail?.watchProviders ?? null} />
    </>
  )

  return (
    <div className="page">
      <LoadingStatus
        key="loading"
        loading={isLoadingSeasons || isLoadingEpisodes || isLoadingDetail || isLoadingRecs}
      />

      {/* Header */}
      <section key="header" className="hero-panel compact-panel show-detail-panel">
        <div className="show-detail-header">
          {backButton}

          <div className="show-detail-hero">
            {entry.posterUrl && (
              <img
                className="show-detail-poster title-detail-poster"
                src={entry.posterUrl}
                alt={entry.name ?? undefined}
              />
            )}
            <div className="show-detail-info">
              <h1 className="show-detail-title">{pageName}</h1>

              <div className="title-detail-meta">
                <span className="title-type-badge">TV Show</span>
                {isLoadingDetail && ['32px', '60px', '36px'].map(width => <TextPlaceholder key={width} width={width} />)}
                {detail && (<>
                  {formatYear(detail.releaseDate) && <span>{formatYear(detail.releaseDate)}</span>}
                  {detail.status && <span>{detail.status}</span>}
                  {detail.voteAverage != null && detail.voteAverage > 0 && (
                    <span>★ {detail.voteAverage.toFixed(1)}</span>
                  )}
                </>)}
              </div>

              <div className="show-detail-actions">
                <ThumbsRating rating={myRating} onRate={handleRate} />
                {status && (
                  canEdit && pickingStatus ? (
                    <StatusPicker
                      current={status}
                      onSelect={handleChangeStatus}
                      onDismiss={() => setPickingStatus(false)}
                    />
                  ) : (
                    <div className="discover-action-row">
                      {canEdit ? (
                        <button
                          className="discover-added-chip"
                          disabled={isSavingStatus}
                          onClick={() => setPickingStatus(true)}
                          aria-label={`Status: ${STATUS_LABELS[status]}. Tap to change.`}
                        >
                          <span className="discover-round-btn discover-round-btn-added" aria-hidden="true">✓</span>
                          <span className="discover-added-label">{STATUS_LABELS[status]}</span>
                        </button>
                      ) : (
                        <StatusBadge status={status} />
                      )}
                    </div>
                  )
                )}
              </div>
              {!canEdit && <ViewOnlyNote />}
              {statusError && (
                <p className="discover-added-label discover-error-label" role="alert">{statusError}</p>
              )}

              {isLoadingSeasons && (
                <div className="show-detail-progress-section">
                  <span className="show-detail-progress-text"><TextPlaceholder width="160px" /></span>
                </div>
              )}
              {!isLoadingSeasons && totalEpisodes > 0 && (
                <div className="show-detail-progress-section">
                  <div className="show-detail-progress">
                    <div
                      className="show-detail-progress-bar"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <span className="show-detail-progress-text">
                    {watchedCount} / {totalEpisodes} episodes ({progressPct}%)
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* It loads on its own, and may turn out to have nothing to show */}
          {!upNext[entry.id] && (isLoadingSeasons || isLoadingEpisodes) && <UpNextPlaceholder />}
          <UpNext
            state={upNext[entry.id]}
            showName={entry.name}
            canEdit={canEdit}
            phase={upNextPhases[entry.id]}
            disabled={isLoadingSeasons || isLoadingEpisodes || isBulkMarking || isMarkingUpTo || togglingEpisodes.size > 0}
            onMark={episode => void markUpNext(entry, episode)}
          />
        </div>
      </section>

      {detailsFirst && details}

      {/* Season tabs */}
      {isLoadingSeasons ? (
        seasonPlaceholder
      ) : seasons.length > 0 ? (
        <>
          <div className="season-selector-wrapper">
            {seasons.length === 1 ? (
              <span className="season-label">{seasons[0].name}</span>
            ) : (
              <select
                className="season-select"
                value={activeSeason ?? ''}
                onChange={e => {
                  void flush()
                  setActiveSeason(Number(e.target.value))
                  setShowAllEpisodes(false)
                }}
                aria-label="Select season"
              >
                {seasons.map(s => (
                  <option key={s.seasonNumber} value={s.seasonNumber}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Bulk actions */}
          {canEdit && activeSeasonData && (
            <div className="bulk-season-actions">
              {isLoadingEpisodes && bulkPlaceholder}
              {!isLoadingEpisodes && canMarkSeasonWatched && (
                // Disabled while Undo shows: it can land right where "Mark all
                // unwatched" was, and a double tap would replace the original dates
                <button
                  className="bulk-season-btn"
                  disabled={isBulkMarking || isSavingElsewhere || clearedSeason === activeSeason}
                  onClick={handleMarkSeasonWatched}
                >
                  {isBulkMarking ? 'Updating...' : 'Mark all watched'}
                </button>
              )}
              {!isLoadingEpisodes && seasonWatchedCount > 0 && (
                <button
                  className="bulk-season-btn bulk-season-btn-secondary"
                  disabled={isBulkMarking || isSavingElsewhere}
                  onClick={handleMarkSeasonUnwatched}
                >
                  Mark all unwatched
                </button>
              )}
              {!isLoadingEpisodes && (
                <span className="bulk-season-count">
                  {seasonWatchedCount} / {episodes.length} watched
                </span>
              )}
            </div>
          )}

          {/* Episode list */}
          {isLoadingEpisodes ? (
            <EpisodesPlaceholder total={activeSeasonData?.episodeCount ?? 0} showAll={showAllEpisodes} />
          ) : (
            <section
              className="episode-list"
              ref={episodeListRef}
              role="group"
              aria-label={`${activeSeasonData?.name ?? 'Season'} episodes`}
              tabIndex={-1}
            >
              {episodes.slice(shownFrom, shownTo).map(ep => {
                const key = progressKey(activeSeason!, ep.episodeNumber)
                const prog = progress.get(key)
                const watched = prog?.watched ?? false
                const unaired = isFutureDate(ep.airDate)
                const saving = togglingEpisodes.has(key) || isSavingElsewhere

                // The whole row is the control (#457). While saving it is only
                // aria-disabled, since a disabled button loses keyboard focus.
                return (
                  <div key={ep.episodeNumber} className="episode-line">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={watched}
                      aria-disabled={saving || undefined}
                      disabled={!canEdit || (unaired && !watched)}
                      className={`episode-row${unaired ? ' episode-row-dimmed' : ''}${watched ? ' episode-row-watched' : ''}`}
                      onClick={() => { if (!saving) void handleToggle(activeSeason!, ep.episodeNumber) }}
                      title={unaired && !watched ? 'Not aired yet' : undefined}
                    >
                      <span className={`episode-checkbox${watched ? ' episode-checkbox-checked' : ''}`} aria-hidden="true">
                        {watched ? '✓' : ''}
                      </span>
                      <span className="episode-info">
                        <span className="episode-name">
                          {ep.episodeNumber}. {ep.name}
                        </span>
                        {/* The space separates the two in the row's name; it isn't visible */}
                        {' '}
                        <span className="episode-meta">
                          {formatAirDate(ep.airDate)}
                          {ep.runtimeMinutes != null && ` · ${ep.runtimeMinutes}m`}
                        </span>
                      </span>
                    </button>
                    {canMarkUpTo(ep) && (
                      <button
                        type="button"
                        className="episode-up-to-btn"
                        aria-haspopup="dialog"
                        aria-label={`Mark watched up to ${formatEpisodeCode(activeSeason!, ep.episodeNumber)}`}
                        aria-disabled={cannotMarkUpTo || undefined}
                        onClick={e => {
                          if (cannotMarkUpTo) return
                          // Safari doesn't focus a clicked button; see Dialog
                          e.currentTarget.focus()
                          setMarkUpTo({ seasonNumber: activeSeason!, episodeNumber: ep.episodeNumber })
                        }}
                      >
                        ⋯
                      </button>
                    )}
                  </div>
                )
              })}
              {episodes.length === 0 && (
                <p className="search-status">No episodes found for this season.</p>
              )}
              {shownTo - shownFrom < episodes.length && (
                <button className="show-all-episodes-btn" onClick={handleShowAll}>
                  Show all {episodes.length} episodes
                </button>
              )}
            </section>
          )}
        </>
      ) : (
        <p className="search-status">No season data available.</p>
      )}

      {error && <p className="search-status search-status-error">{error}</p>}

      {!detailsFirst && details}

      {markUpTo && (
        <MarkUpToDialog
          titleId={entry.titleId}
          seasons={seasons}
          seasonNumber={markUpTo.seasonNumber}
          episodeNumber={markUpTo.episodeNumber}
          isWatched={(season, episode) => watchedKeys.has(progressKey(season, episode))}
          onConfirm={targets => void handleMarkUpTo(targets)}
          onClose={() => setMarkUpTo(null)}
        />
      )}

      <UndoSnackbar
        message={undoMessage}
        onUndo={undo}
        error={undoError}
        offer={offerWatched ? {
          message: `Finished ${showName}. Move to Watched?`,
          actionLabel: 'Move',
          onAccept: () => void handleMoveToWatched(showName),
        } : null}
        added={added}
      />
      {statusDialog && <StatusDialog {...statusDialog} />}
    </div>
  )
}

export default ShowDetailPage
