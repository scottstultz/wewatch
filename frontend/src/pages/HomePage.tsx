import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { STATUS_LABELS } from '../components/StatusPicker'
import LoadingStatus from '../components/LoadingStatus'
import { BoxPlaceholder, TitleRowsPlaceholder } from '../components/Placeholders'
import TonightDialog from '../components/TonightDialog'
import UndoSnackbar from '../components/UndoSnackbar'
import UpNext from '../components/UpNext'
import { useApi } from '../contexts/AuthContext'
import { useReturningNotifications } from '../contexts/ReturningNotificationsContext'
import { useWatchlists } from '../contexts/WatchlistContext'
import { useCanEdit } from '../hooks/useCanEdit'
import { useUndoableAction } from '../hooks/useUndoableAction'
import { useUpNext } from '../hooks/useUpNext'
import { usePageTitle } from '../hooks/usePageTitle'
import { continueWatchingFrom } from '../utils/continueWatching'
import { formatEpisodeCode, formatUpcomingDate } from '../utils/episodeLabels'
import { entryLink } from '../utils/titleLinks'
import type { ReturningEpisode, WatchlistEntryResponse, WatchStatus } from '../types/api'

const COUNTED: WatchStatus[] = ['WANT_TO_WATCH', 'WATCHING', 'WATCHED']

interface TileRowProps {
  entry: WatchlistEntryResponse
  watchlistId: number | null
  showStatusBadge?: boolean
  subtitle?: string
  children?: ReactNode
}

function TileRow({ entry, watchlistId, showStatusBadge, subtitle, children }: TileRowProps) {
  const link = entryLink(entry, watchlistId)
  return (
    <li className={`title-row${link ? ' title-row-clickable' : ''}`}>
      {entry.posterUrl ? (
        <img className="title-row-poster" src={entry.posterUrl} alt={entry.name ?? undefined} loading="lazy" />
      ) : (
        <div className="title-row-poster title-row-poster-empty" />
      )}
      <div className="title-row-body">
        <span className="title-type-badge">
          {entry.type === 'MOVIE' ? 'Movie' : entry.type === 'TV' ? 'TV Show' : ''}
        </span>
        <p className="title-name">
          {link ? <Link className="title-link" {...link}>{entry.name}</Link> : entry.name}
        </p>
        {subtitle && <span className="title-row-subtitle">{subtitle}</span>}
        {showStatusBadge && (
          <span className={`title-status-badge${entry.status === 'WATCHING' ? ' title-status-badge-watching' : entry.status === 'WATCHED' ? ' title-status-badge-watched' : ''}`}>
            {entry.status === 'WANT_TO_WATCH' ? 'Want to Watch' : entry.status === 'WATCHING' ? 'Watching' : 'Watched'}
          </span>
        )}
        {children}
      </div>
    </li>
  )
}

function HomePage() {
  usePageTitle('Home')
  const api = useApi()
  const { selectedWatchlist, selectedWatchlistId } = useWatchlists()
  // "Returning this week" data (and its fault tolerance) lives in the provider now, so the nav
  // badge and this panel share one fetch. markAllSeen clears the badge once the panel is viewed.
  const { returning, markAllSeen } = useReturningNotifications()
  const [entries, setEntries] = useState<WatchlistEntryResponse[]>([])
  // Decides which episodes have aired, so "Continue watching" keeps its order while the page is open (#492)
  const [loadedAt, setLoadedAt] = useState(() => new Date())
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [showTonight, setShowTonight] = useState(false)
  const canEdit = useCanEdit(selectedWatchlistId)
  const undoable = useUndoableAction()
  const { upNext, phases, load: loadUpNext, mark, finished, dismissFinished } = useUpNext(api, selectedWatchlistId, undoable)

  useEffect(() => {
    if (!selectedWatchlist) return
    let cancelled = false

    setIsLoading(true)
    setError(null)

    api.getWatchlistEntries(selectedWatchlist.id)
      .then(data => {
        if (cancelled) return
        const now = new Date()
        setEntries(data)
        setLoadedAt(now)
        loadUpNext(continueWatchingFrom(data, now))
      })
      .catch(() => { if (!cancelled) setError('Failed to load watchlist data.') })
      .finally(() => { if (!cancelled) setIsLoading(false) })

    return () => { cancelled = true }
  }, [api, selectedWatchlist, loadUpNext])

  // Landing on Home with returning data present counts as viewing the panel: clear the nav badge.
  useEffect(() => {
    if (returning.length > 0) markAllSeen()
  }, [returning, markAllSeen])

  const finishedName = finished?.name ?? 'this show'

  async function handleMoveToWatched({ id, watchlistId, name }: WatchlistEntryResponse) {
    const setStatus = (status: WatchStatus) => (all: WatchlistEntryResponse[]) =>
      all.map(e => (e.id === id ? { ...e, status } : e))
    dismissFinished()
    undoable.showError(null)
    // Withdraws the Undo of the last episode, which would leave it unwatched
    void undoable.flush()

    const shown = new Set(continueWatchingFrom(entries, loadedAt).map(e => e.id))
    setEntries(setStatus('WATCHED'))
    // Another show can move up into "Continue watching", and has no "Up next" yet
    loadUpNext(continueWatchingFrom(setStatus('WATCHED')(entries), loadedAt).filter(e => !shown.has(e.id)))
    try {
      await api.updateWatchlistEntry(watchlistId, id, 'WATCHED')
    } catch {
      // Only shows being watched can be marked on this page
      setEntries(setStatus('WATCHING'))
      undoable.showError(`Couldn’t move ${name ?? 'this show'} to Watched. Please try again.`)
    }
  }

  const hasEntries = !isLoading && !error && entries.length > 0
  const continueWatching = continueWatchingFrom(entries, loadedAt)

  const recentlyAdded = [...entries]
    .sort((a, b) => b.addedAt.localeCompare(a.addedAt))
    .slice(0, 4)

  // The backend already scoped this to TV entries inside the window, any status (#416);
  // pair each row with its entry so the tiles and the click-through match the rest of the page.
  const returningRows = returning
    .map(episode => ({ episode, entry: entries.find(e => e.id === episode.entryId) }))
    .filter((row): row is { episode: ReturningEpisode; entry: WatchlistEntryResponse } => row.entry != null)

  const countOf = (status: WatchStatus) =>
    isLoading || error ? '–' : entries.filter(e => e.status === status).length

  return (
    <div className="page">
      <LoadingStatus loading={isLoading} />
      <h1 className="visually-hidden">Home</h1>
      {error && <p className="home-error">{error}</p>}

      {!error && (
        <article className="panel">
          <h2>Continue watching</h2>
          {isLoading ? (
            <TitleRowsPlaceholder large />
          ) : entries.length === 0 ? (
            <p className="panel-empty">
              Your list is empty. <Link className="tonight-link" to="/discover">Find something in Discover</Link>
            </p>
          ) : continueWatching.length === 0 ? (
            <p className="panel-empty">Nothing in progress yet.</p>
          ) : (
            <ul className="title-row-list continue-list">
              {continueWatching.map(entry => (
                <TileRow key={entry.id} entry={entry} watchlistId={selectedWatchlistId}>
                  <UpNext
                    state={upNext[entry.id]}
                    showName={entry.name}
                    canEdit={canEdit}
                    phase={phases[entry.id]}
                    onMark={episode => void mark(entry, episode)}
                  />
                </TileRow>
              ))}
            </ul>
          )}
        </article>
      )}

      {isLoading && <BoxPlaceholder className="placeholder-tonight tonight-open-btn" />}
      {hasEntries && (
        <button
          className="flip-go-btn tonight-open-btn"
          // Safari doesn't focus a clicked button, and the dialog returns focus here (#453)
          onClick={e => { e.currentTarget.focus(); setShowTonight(true) }}
        >
          Pick for tonight
        </button>
      )}

      <nav className="count-row" aria-label="Your library">
        {COUNTED.map(status => (
          <Link key={status} className="count-link" to={`/library?status=${status}`}>
            <strong className="count-value">{countOf(status)}</strong>{' '}
            <span className="count-label">{STATUS_LABELS[status]}</span>
          </Link>
        ))}
      </nav>

      {(returningRows.length > 0 || hasEntries || isLoading) && (
        <section className="content-grid home-grid">
          {/* No empty state: an empty "Returning this week" is noise on the landing page. */}
          {returningRows.length > 0 && (
            <article className="panel">
              <h2>Returning this week</h2>
              <ul className="title-row-list">
                {returningRows.map(({ episode, entry }) => (
                  <TileRow
                    key={episode.entryId}
                    entry={entry}
                    watchlistId={selectedWatchlistId}
                    subtitle={`${formatEpisodeCode(episode.seasonNumber, episode.episodeNumber)} · ${formatUpcomingDate(episode.airDate)}`}
                  />
                ))}
              </ul>
            </article>
          )}

          {(hasEntries || isLoading) && (
            <article className="panel">
              <h2>Recently added</h2>
              {isLoading ? (
                <TitleRowsPlaceholder />
              ) : (
                <ul className="title-row-list">
                  {recentlyAdded.map(entry => (
                    <TileRow key={entry.id} entry={entry} watchlistId={selectedWatchlistId} showStatusBadge />
                  ))}
                </ul>
              )}
            </article>
          )}
        </section>
      )}

      {showTonight && selectedWatchlistId && (
        <TonightDialog
          entries={entries}
          watchlistId={selectedWatchlistId}
          onClose={() => setShowTonight(false)}
        />
      )}

      <UndoSnackbar
        message={undoable.message}
        onUndo={undoable.undo}
        error={undoable.error}
        offer={canEdit && finished ? {
          message: `Finished ${finishedName}. Move to Watched?`,
          actionLabel: 'Move',
          onAccept: () => void handleMoveToWatched(finished),
        } : null}
      />
    </div>
  )
}

export default HomePage
