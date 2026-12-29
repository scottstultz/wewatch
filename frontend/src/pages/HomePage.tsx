import { useEffect, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import UndoSnackbar from '../components/UndoSnackbar'
import UpNext from '../components/UpNext'
import { useApi } from '../contexts/AuthContext'
import { useReturningNotifications } from '../contexts/ReturningNotificationsContext'
import { useWatchlists } from '../contexts/WatchlistContext'
import { useCanEdit } from '../hooks/useCanEdit'
import { useUndoableAction } from '../hooks/useUndoableAction'
import { useUpNext } from '../hooks/useUpNext'
import { formatEpisodeCode, formatUpcomingDate } from '../utils/episodeLabels'
import { entryLink } from '../utils/titleLinks'
import type { ReturningEpisode, WatchlistEntryResponse } from '../types/api'

interface TileRowProps {
  entry: WatchlistEntryResponse
  watchlistId: number | null
  showStatusBadge?: boolean
  subtitle?: string
  children?: ReactNode
}

function continueWatchingFrom(entries: WatchlistEntryResponse[]) {
  return entries
    .filter(e => e.status === 'WATCHING')
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 4)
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
  const api = useApi()
  const { selectedWatchlist, selectedWatchlistId } = useWatchlists()
  // "Returning this week" data (and its fault tolerance) lives in the provider now, so the nav
  // badge and this panel share one fetch. markAllSeen clears the badge once the panel is viewed.
  const { returning, markAllSeen } = useReturningNotifications()
  const [entries, setEntries] = useState<WatchlistEntryResponse[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const canEdit = useCanEdit(selectedWatchlistId)
  const undoable = useUndoableAction()
  const { upNext, phases, load: loadUpNext, mark } = useUpNext(api, selectedWatchlistId, undoable)

  useEffect(() => {
    if (!selectedWatchlist) return
    let cancelled = false

    setIsLoading(true)
    setError(null)

    api.getWatchlistEntries(selectedWatchlist.id)
      .then(data => {
        if (cancelled) return
        setEntries(data)
        loadUpNext(continueWatchingFrom(data))
      })
      .catch(() => { if (!cancelled) setError('Failed to load watchlist data.') })
      .finally(() => { if (!cancelled) setIsLoading(false) })

    return () => { cancelled = true }
  }, [api, selectedWatchlist, loadUpNext])

  // Landing on Home with returning data present counts as viewing the panel: clear the nav badge.
  useEffect(() => {
    if (returning.length > 0) markAllSeen()
  }, [returning, markAllSeen])

  const wantToWatchCount = entries.filter(e => e.status === 'WANT_TO_WATCH').length
  const watchingCount = entries.filter(e => e.status === 'WATCHING').length
  const watchedCount = entries.filter(e => e.status === 'WATCHED').length

  const continueWatching = continueWatchingFrom(entries)

  const recentlyAdded = [...entries]
    .sort((a, b) => b.addedAt.localeCompare(a.addedAt))
    .slice(0, 4)

  // The backend already scoped this to TV entries inside the window, any status (#416);
  // pair each row with its entry so the tiles and the click-through match the rest of the page.
  const returningRows = returning
    .map(episode => ({ episode, entry: entries.find(e => e.id === episode.entryId) }))
    .filter((row): row is { episode: ReturningEpisode; entry: WatchlistEntryResponse } => row.entry != null)

  const statValue = (n: number) => isLoading ? '–' : String(n)

  return (
    <div className="page">
      <section className="hero-panel">
        <div className="hero-copy">
          <p className="section-kicker">Tonight</p>
          <h2>Keep the next watch decision quick.</h2>
          {error && <p className="home-error">{error}</p>}
        </div>
        <div className="stats-grid">
          <article className="stat-card">
            <span className="stat-label">Want to watch</span>
            <strong className="stat-value">{statValue(wantToWatchCount)}</strong>
          </article>
          <article className="stat-card">
            <span className="stat-label">Watching</span>
            <strong className="stat-value">{statValue(watchingCount)}</strong>
          </article>
          <article className="stat-card">
            <span className="stat-label">Watched</span>
            <strong className="stat-value">{statValue(watchedCount)}</strong>
          </article>
        </div>
      </section>

      <section className="content-grid">
        {/* No empty state: an empty "Returning this week" is noise on the landing page,
            unlike the two panels below, whose emptiness is itself worth saying. */}
        {returningRows.length > 0 && (
          <article className="panel">
            <h3>Returning this week</h3>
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

        <article className="panel">
          <h3>Continue watching</h3>
          {isLoading ? (
            <p className="panel-empty">Loading…</p>
          ) : continueWatching.length === 0 ? (
            <p className="panel-empty">Nothing in progress yet.</p>
          ) : (
            <ul className="title-row-list">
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

        <article className="panel">
          <h3>Recently added</h3>
          {isLoading ? (
            <p className="panel-empty">Loading…</p>
          ) : recentlyAdded.length === 0 ? (
            <p className="panel-empty">Your watchlist is empty.</p>
          ) : (
            <ul className="title-row-list">
              {recentlyAdded.map(entry => (
                <TileRow key={entry.id} entry={entry} watchlistId={selectedWatchlistId} showStatusBadge />
              ))}
            </ul>
          )}
        </article>
      </section>

      <UndoSnackbar message={undoable.message} onUndo={undoable.undo} error={undoable.error} />
    </div>
  )
}

export default HomePage
