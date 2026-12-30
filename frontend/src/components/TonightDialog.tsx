import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import Dialog from './Dialog'
import StatusBadge from './StatusBadge'
import { useApi } from '../contexts/AuthContext'
import { formatRuntime } from '../utils/formatDuration'
import { entryLink } from '../utils/titleLinks'
import { fitsLimit, movieSuggestions, showSuggestions } from '../utils/tonight'
import type { Suggestion } from '../utils/tonight'
import type { TonightCandidate, WatchlistEntryResponse } from '../types/api'

// The same stops as Library's dice, with "Any" at the long end
const LIMITS: { minutes: number | null; label: string; phrase: string }[] = [
  { minutes: 30, label: '30m', phrase: '30 minutes' },
  { minutes: 45, label: '45m', phrase: '45 minutes' },
  { minutes: 60, label: '60m', phrase: '60 minutes' },
  { minutes: 90, label: '90m', phrase: '90 minutes' },
  { minutes: 120, label: '2h', phrase: '2 hours' },
  { minutes: null, label: 'Any', phrase: 'Any time' },
]
const ANY_INDEX = LIMITS.length - 1

type Source = 'WATCHING_SHOWS' | 'WANT_TO_WATCH_SHOWS' | 'MOVIES'

// Module scope because the lint rules flag Math.random inside a component
function randomOf(suggestions: Suggestion[]): number {
  return suggestions[Math.floor(Math.random() * suggestions.length)].entry.id
}

interface TonightDialogProps {
  entries: WatchlistEntryResponse[]
  watchlistId: number
  onClose: () => void
}

/**
 * "Pick for tonight" on Home (#456). Separate from Library's RollTheDiceModal, which rolls
 * among the titles of one status: this one draws shows and movies from different statuses,
 * and a poster opens its title instead of selecting it.
 */
function TonightDialog({ entries, watchlistId, onClose }: TonightDialogProps) {
  const api = useApi()
  // Asked on every open, so episodes just marked on Home aren't suggested again
  const [candidates, setCandidates] = useState<TonightCandidate[] | null>(null)
  const [hasFailed, setHasFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [source, setSource] = useState<Source>('WATCHING_SHOWS')
  const [limitIndex, setLimitIndex] = useState(ANY_INDEX)
  const [pickedId, setPickedId] = useState<number | null>(null)

  useEffect(() => {
    let cancelled = false
    api.getTonightCandidates(watchlistId)
      .then(data => { if (!cancelled) setCandidates(data) })
      .catch(() => { if (!cancelled) setHasFailed(true) })
    return () => { cancelled = true }
  }, [api, watchlistId, attempt])

  function choose(next: Source) {
    setSource(next)
    setPickedId(null)
  }

  const limit = LIMITS[limitIndex]
  const suggestionsBySource: Record<Source, Suggestion[]> = {
    WATCHING_SHOWS: showSuggestions(entries, candidates ?? [], 'WATCHING'),
    WANT_TO_WATCH_SHOWS: showSuggestions(entries, candidates ?? [], 'WANT_TO_WATCH'),
    MOVIES: movieSuggestions(entries, candidates),
  }
  const all = suggestionsBySource[source]
  const suggestions = all.filter(s => fitsLimit(s, limit.minutes))
  const isMovies = source === 'MOVIES'
  // Movies are known without the server; only their runtimes aren't
  const needsCandidates = candidates == null && (!isMovies || (limit.minutes != null && all.length > 0))
  const picked = suggestions.find(s => s.entry.id === pickedId) ?? null
  const shown = suggestions.length === 1 ? suggestions[0] : picked

  function surprise() {
    setPickedId(randomOf(suggestions.filter(s => s.entry.id !== pickedId)))
  }

  function retry() {
    setHasFailed(false)
    setAttempt(n => n + 1)
  }

  function nothingToSuggest() {
    const hasMovies = suggestionsBySource.MOVIES.length > 0
    const hasNewShows = suggestionsBySource.WANT_TO_WATCH_SHOWS.length > 0
    const hasShows = suggestionsBySource.WATCHING_SHOWS.length > 0
    return (
      <div className="flip-window-note">
        <p>
          {isMovies
            ? 'No movies in Watching or Want to Watch.'
            : 'No show in Watching has an aired episode left to watch.'}
        </p>
        {isMovies && hasShows && (
          <button className="flip-secondary-btn" onClick={() => choose('WATCHING_SHOWS')}>Pick a show</button>
        )}
        {!isMovies && hasMovies && (
          <button className="flip-secondary-btn" onClick={() => choose('MOVIES')}>Pick a movie</button>
        )}
        {!hasShows && hasNewShows && (
          <button className="flip-secondary-btn" onClick={() => choose('WANT_TO_WATCH_SHOWS')}>
            Shows from Want to Watch
          </button>
        )}
        {candidates && !hasMovies && !hasNewShows && !hasShows && (
          <Link className="tonight-link" to="/discover">Find something in Discover</Link>
        )}
      </div>
    )
  }

  function content() {
    if (needsCandidates) {
      return hasFailed ? (
        <div className="flip-window-note">
          <p>Couldn’t check what’s next.</p>
          <button className="flip-secondary-btn" onClick={retry}>Try again</button>
        </div>
      ) : <p className="flip-window-note">Checking what’s next…</p>
    }
    if (all.length === 0) return nothingToSuggest()
    if (suggestions.length === 0) {
      return <p className="flip-window-note">Nothing here fits in {limit.phrase}. Try a longer limit.</p>
    }
    if (shown) {
      return <PickCard
        key={shown.entry.id}
        suggestion={shown}
        watchlistId={watchlistId}
        note={suggestions.length > 1 ? null
          : limit.minutes != null ? `Only one fits in ${limit.phrase}.`
            : `The only ${isMovies ? 'movie' : 'show'} to pick from.`}
      />
    }
    return (
      <div className="flip-select-grid">
        {suggestions.map(suggestion => (
          <PosterLink key={suggestion.entry.id} suggestion={suggestion} watchlistId={watchlistId} />
        ))}
      </div>
    )
  }

  return (
    <Dialog label="Pick for tonight" className="flip-modal flip-modal-picker" onClose={onClose}>
      <button className="list-manage-close" onClick={onClose} aria-label="Close">×</button>
      <h2 className="flip-title">Pick for tonight</h2>

      <div className="library-tabs flip-type-toggle" role="group" aria-label="Shows or movies">
        <button
          type="button"
          className={`library-tab${isMovies ? '' : ' library-tab-active'}`}
          aria-pressed={!isMovies}
          onClick={() => choose('WATCHING_SHOWS')}
        >
          Shows
        </button>
        <button
          type="button"
          className={`library-tab${isMovies ? ' library-tab-active' : ''}`}
          aria-pressed={isMovies}
          onClick={() => choose('MOVIES')}
        >
          Movies
        </button>
      </div>

      <div className="flip-slider">
        <input
          type="range"
          className="flip-slider-input"
          min={0}
          max={ANY_INDEX}
          step={1}
          value={limitIndex}
          aria-label="How much time do you have?"
          aria-valuetext={limit.phrase}
          onChange={e => setLimitIndex(Number(e.target.value))}
        />
        <div className="flip-slider-ticks" aria-hidden="true">
          {LIMITS.map(({ label }, i) => (
            <span key={label} className={`flip-slider-tick${i === limitIndex ? ' flip-slider-tick-active' : ''}`}>
              {label}
            </span>
          ))}
        </div>
      </div>

      {content()}

      {!needsCandidates && suggestions.length > 1 && (
        <div className="flip-actions">
          {picked && (
            <button className="flip-secondary-btn" onClick={() => setPickedId(null)}>See all</button>
          )}
          {/* Stays in place after a pick, so keyboard focus does too */}
          <button className="flip-go-btn tonight-surprise-btn" onClick={surprise}>Surprise me</button>
        </div>
      )}
    </Dialog>
  )
}

interface SuggestionProps {
  suggestion: Suggestion
  watchlistId: number
}

function Poster({ entry, className }: { entry: WatchlistEntryResponse; className: string }) {
  return entry.posterUrl
    ? <img className={className} src={entry.posterUrl} alt={entry.name ?? ''} loading="lazy" />
    : <div className={`${className} flip-tile-poster-empty`}>{entry.name}</div>
}

function PosterLink({ suggestion: { entry, runtimeMinutes, episode }, watchlistId }: SuggestionProps) {
  const link = entryLink(entry, watchlistId)
  if (!link) return null
  const details = [episode?.code, formatRuntime(runtimeMinutes)].filter(Boolean).join(' · ')
  return (
    <Link className="tonight-tile" title={entry.name ?? undefined} {...link}>
      <Poster entry={entry} className="flip-tile-poster" />
      {details && <span className="tonight-tile-details">{details}</span>}
      <StatusBadge status={entry.status} />
    </Link>
  )
}

function PickCard({
  suggestion: { entry, runtimeMinutes, episode }, watchlistId, note,
}: SuggestionProps & { note: string | null }) {
  const link = entryLink(entry, watchlistId)
  const details = [episode?.code, episode?.name, formatRuntime(runtimeMinutes)].filter(Boolean).join(' · ')
  return (
    <div className="flip-reveal tonight-pick" role="status">
      {note && <p className="flip-count">{note}</p>}
      <div className="flip-reveal-card flip-reveal-landed">
        <Poster entry={entry} className="flip-reveal-poster" />
        <div className="flip-reveal-body">
          <p className="flip-reveal-name">{entry.name}</p>
          {details && <span className="tonight-pick-details">{details}</span>}
          <StatusBadge status={entry.status} />
        </div>
      </div>
      {link && <Link className="flip-go-btn" aria-label={`Open ${entry.name ?? 'title'}`} {...link}>Open</Link>}
    </div>
  )
}

export default TonightDialog
