import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ProviderBadgeHint, ProviderSetupPointer } from '../components/ProviderBadgeNotice'
import { useApi, useAuth } from '../contexts/AuthContext'
import { useWatchlists } from '../contexts/WatchlistContext'
import WatchlistDropdown from '../components/WatchlistDropdown'
import GenreFilter from '../components/GenreFilter'
import JustWatchAttribution from '../components/JustWatchAttribution'
import ListManageModal from '../components/ListManageModal'
import LoadingStatus from '../components/LoadingStatus'
import { PosterGridPlaceholder } from '../components/Placeholders'
import RollTheDiceModal, { MIN_PICKS } from '../components/RollTheDiceModal'
import StatusBadge from '../components/StatusBadge'
import { STATUS_LABELS } from '../components/StatusPicker'
import ThumbsRating from '../components/ThumbsRating'
import UndoSnackbar from '../components/UndoSnackbar'
import { useCanEdit } from '../hooks/useCanEdit'
import { useUndoableAction } from '../hooks/useUndoableAction'
import { usePageTitle } from '../hooks/usePageTitle'
import { caughtUpLabel, formatUpcomingDate, isFutureDate } from '../utils/episodeLabels'
import { mergeGenreCatalog, presentGenres } from '../utils/genreCatalog'
import { DEFAULT_SORT, SORT_OPTIONS, parseLibrarySort, sortEntries } from '../utils/librarySort'
import { entryLink } from '../utils/titleLinks'
import type { GenreCatalog, TitleRating, WatchlistEntryResponse, WatchProvider, WatchStatus } from '../types/api'

const STATUS_TABS: { value: WatchStatus | 'ALL'; label: string }[] = [
  { value: 'ALL', label: 'All' },
  { value: 'WANT_TO_WATCH', label: 'Want to Watch' },
  { value: 'WATCHING', label: 'Watching' },
  { value: 'WATCHED', label: 'Watched' },
]

function episodeProgressLabel(ep: import('../types/api').EpisodeProgressSummary): string {
  if (ep.nextSeason != null && ep.nextEpisode != null) {
    let label = `Up next: S${ep.nextSeason} E${ep.nextEpisode}`
    if (ep.nextEpisodeName) label += ` · ${ep.nextEpisodeName}`
    if (ep.nextRuntimeMinutes) label += ` · ${ep.nextRuntimeMinutes}m`
    return label
  }
  if (ep.watchedCount > 0) {
    return `${caughtUpLabel(ep)} · ${ep.watchedCount} watched`
  }
  return 'Episodes'
}

function ManageIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <circle cx="12" cy="12" r="3" />
      <circle cx="12" cy="12" r="7" />
      <path d="M12 5V2M12 22v-3M5 12H2M22 12h-3M7.05 7.05 4.93 4.93M19.07 19.07l-2.12-2.12M7.05 16.95l-2.12 2.12M19.07 4.93l-2.12 2.12" />
    </svg>
  )
}

function LibraryPage() {
  usePageTitle('Library')
  const { user } = useAuth()
  const api = useApi()
  const {
    watchlists,
    selectedWatchlistId,
    selectedWatchlist,
    selectWatchlist,
    refreshWatchlists,
  } = useWatchlists()
  const canEdit = useCanEdit(selectedWatchlistId)
  const navigate = useNavigate()

  const [searchParams, setSearchParams] = useSearchParams()
  const [loadedEntries, setEntries] = useState<WatchlistEntryResponse[]>([])
  // The list the entries belong to, so another list's never show under its name (#468)
  const [loadedListId, setLoadedListId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  const VALID_STATUSES: (WatchStatus | 'ALL')[] = ['ALL', 'WANT_TO_WATCH', 'WATCHING', 'WATCHED']
  const paramStatus = searchParams.get('status') as WatchStatus | 'ALL' | null
  const activeTab: WatchStatus | 'ALL' = paramStatus && VALID_STATUSES.includes(paramStatus) ? paramStatus : 'WATCHING'
  const sort = parseLibrarySort(searchParams.get('sort'))
  // What a title's back button returns to; the tab may be the default, so it is set here
  const viewParams = new URLSearchParams(searchParams)
  viewParams.set('status', activeTab)
  const librarySearch = viewParams.toString()
  // Removed titles (#448). Hidden rather than dropped from the loaded entries, so
  // Undo or a failed removal only has to show them again. Ids stay here after the
  // removal succeeds; they are never reused.
  const [removedIds, setRemovedIds] = useState<Set<number>>(new Set())
  const isPending = !error && (selectedWatchlistId === null || loadedListId !== selectedWatchlistId)
  const keptEntries = loadedEntries.filter(e => !removedIds.has(e.id))
  const entries = loadedListId === selectedWatchlistId ? keptEntries : []
  const { message: undoMessage, error: undoError, start: startUndoable, undo, flush } = useUndoableAction()
  const [searchQuery, setSearchQuery] = useState('')
  const [genreCatalog, setGenreCatalog] = useState<GenreCatalog | null>(null)
  // id -> provider lookup for availability badges (#392), mirroring DiscoverPage's own
  // effect (#270); stays null when the user has no streaming services configured, which
  // hides all badge UI
  const [providersById, setProvidersById] = useState<Map<number, WatchProvider> | null>(null)
  // #419: whether streaming services are configured. null = unknown (profile not
  // loaded yet, or fetch errored) — distinct from a definitive false, so the
  // "set your services" pointer never flashes mid-load or on error.
  const [servicesConfigured, setServicesConfigured] = useState<boolean | null>(null)

  // Write one search param while preserving the others. The tab handler used to call
  // setSearchParams({ status }), which replaces the *whole* query string — it would drop
  // ?genres= on every tab switch, which is exactly the persistence #382 requires.
  function setSearchParam(key: string, value: string | null) {
    const next = new URLSearchParams(searchParams)
    if (value) next.set(key, value)
    else next.delete(key)
    setSearchParams(next, { replace: true })
  }

  // Create watchlist form state
  const [showCreateForm, setShowCreateForm] = useState(false)
  const [newWatchlistName, setNewWatchlistName] = useState('')
  const [isCreating, setIsCreating] = useState(false)

  // Manage modal state
  const [showManageModal, setShowManageModal] = useState(false)

  // Roll the dice modal state
  const [showDice, setShowDice] = useState(false)

  // Keep the selected tab in view when the row is wider than the screen (#460). Only the row
  // is scrolled; scrollIntoView could move the page too.
  const tabsRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const row = tabsRef.current
    const tab = row?.querySelector('[aria-pressed="true"]')
    if (!row || !tab) return
    const rowBox = row.getBoundingClientRect()
    const tabBox = tab.getBoundingClientRect()
    row.scrollLeft += tabBox.left + tabBox.width / 2 - (rowBox.left + rowBox.width / 2)
  }, [activeTab])

  // Fetch entries when selected watchlist changes
  useEffect(() => {
    if (!selectedWatchlistId) return
    let cancelled = false

    setError(null)

    api.getWatchlistEntries(selectedWatchlistId)
      .then(data => {
        if (cancelled) return
        setEntries(data)
        setLoadedListId(selectedWatchlistId)
      })
      .catch(() => { if (!cancelled) setError('Failed to load your library. Please try again.') })

    return () => { cancelled = true }
  }, [api, selectedWatchlistId])

  // Fetch the genre catalog once (#382). The backend degrades to empty lists on a TMDB
  // outage rather than failing, so this rejects only on a real transport error — and either
  // way an absent catalog just means no labels, which hides the filter rather than breaking
  // the page.
  useEffect(() => {
    let cancelled = false

    Promise.resolve()
      .then(() => api.getGenres())
      .then(data => { if (!cancelled) setGenreCatalog(data) })
      .catch(() => { if (!cancelled) setGenreCatalog(null) })

    return () => { cancelled = true }
  }, [api])

  // Provider badges (#392), mirroring DiscoverPage.tsx's own effect (#270). Badges are
  // decoration, so a failure here degrades to no badges rather than a broken page.
  useEffect(() => {
    let cancelled = false
    api.getMe()
      .then(user => {
        const configured = !!user.watchRegion && !!user.watchProviderIds?.length
        if (cancelled) return
        setServicesConfigured(configured)
        if (!configured) return
        return api.getWatchProviders(user.watchRegion!).then(list => {
          if (!cancelled) setProvidersById(new Map(list.map(p => [p.id, p])))
        })
      })
      .catch(() => { /* badges are decoration — fail silently (leaves configured unknown) */ })
    return () => { cancelled = true }
  }, [api])

  // Close manage modal, clear search and finish a removal when switching watchlists
  useEffect(() => {
    setShowManageModal(false)
    setSearchQuery('')
    void flush()
  }, [selectedWatchlistId, flush])

  // Ratings are personal and optimistic (#273): flip the thumb immediately,
  // revert on failure. No role gating — viewers can rate too.
  async function handleRate(entry: WatchlistEntryResponse, rating: TitleRating | null) {
    const previousRating = entry.myRating
    setEntries(prev => prev.map(e => e.id === entry.id ? { ...e, myRating: rating } : e))
    try {
      if (rating) await api.rateTitle(entry.titleId, rating)
      else await api.clearTitleRating(entry.titleId)
    } catch {
      setEntries(prev => prev.map(e => e.id === entry.id ? { ...e, myRating: previousRating } : e))
    }
  }

  function handleRemove(entry: WatchlistEntryResponse) {
    if (!selectedWatchlistId) return
    const name = entry.name ?? 'this title'
    setRemovedIds(prev => new Set(prev).add(entry.id))
    startUndoable({
      message: `Removed ${name}`,
      errorMessage: `Couldn’t remove ${name}. Please try again.`,
      commit: () => api.removeFromWatchlist(selectedWatchlistId, entry.id),
      revert: () => setRemovedIds(prev => {
        const next = new Set(prev)
        next.delete(entry.id)
        return next
      }),
    })
  }

  async function handleCreateWatchlist(e: React.FormEvent) {
    e.preventDefault()
    if (!newWatchlistName.trim()) return
    setIsCreating(true)
    try {
      const created = await api.createWatchlist(newWatchlistName.trim())
      await refreshWatchlists()
      selectWatchlist(created.id)
      setNewWatchlistName('')
      setShowCreateForm(false)
    } catch {
      setError('Failed to create watchlist.')
    } finally {
      setIsCreating(false)
    }
  }

  const isOwner = selectedWatchlist?.members.some(
    m => m.userId === user?.id && m.role === 'OWNER'
  )

  // For the dice modal; the cards themselves are links
  function openEntry(entry: WatchlistEntryResponse) {
    const link = entryLink(entry, selectedWatchlistId, librarySearch)
    if (link) navigate(link.to, { state: link.state })
  }

  // Genre filter (#382). Options come from the loaded entries, so only genres actually on
  // this list are offered; the trigger is hidden entirely when that comes back empty. While
  // another list loads they are still the previous list's, so the button doesn't blink out.
  const genreNames = mergeGenreCatalog(genreCatalog)
  const genreOptions = presentGenres(keptEntries.map(e => e.genreIds), genreNames)
  const urlGenreIds = (searchParams.get('genres') ?? '')
    .split(',')
    .filter(part => part !== '')
    .map(Number)
    .filter(id => Number.isInteger(id) && id > 0)
  // A selected genre can leave the derived list — switching watchlists, or removing the last
  // title carrying it. Intersecting here is what stops that becoming an invisible filter on a
  // grid that looks wrong for no visible reason. Deliberately *not* pruned out of the URL: a
  // stale id stays inert and comes back to life if you switch back to a list that has it, and
  // no prune effect means no cold-load race that could wipe a deep-linked ?genres= before the
  // entries land. The next Apply rewrites the param to what's present anyway.
  const optionIds = new Set(genreOptions.map(g => g.id))
  const activeGenreIds = urlGenreIds.filter(id => optionIds.has(id))
  // The names of the active genres, for the dice modal's caption (#383). Derived from
  // `genreOptions` rather than from the catalog map so it inherits `presentGenres`' name
  // sort — the caption then reads in the same order as the checkbox panel, for free.
  const activeGenreNames = genreOptions.filter(g => activeGenreIds.includes(g.id)).map(g => g.name)

  // AND, not OR: a title must carry *every* checked genre. `every` over an empty array is
  // true, so "no filter" is the no-op case for free. An entry with no genre data (nothing
  // cached yet, or a genuinely empty genre_ids) therefore drops out while a filter is
  // active — the same call TonightService makes for unknown runtimes: a picker that offers
  // something it hasn't measured is worse than one that offers less.
  //
  // One named predicate rather than an inline filter (#383): the grid and the dice must
  // narrow by exactly the same rule, and two copies of it is how they'd drift.
  const matchesGenres = (entry: WatchlistEntryResponse) =>
    activeGenreIds.every(id => entry.genreIds.includes(id))

  const matching = (activeTab === 'ALL' ? entries : entries.filter(e => e.status === activeTab))
    .filter(e => (e.name ?? '').toLowerCase().includes(searchQuery.trim().toLowerCase()))
    .filter(matchesGenres)
  const visible = sortEntries(matching, sort)
  // Genre-narrowed on purpose (#383): these feed both `canRoll` and the dice modal, so a
  // filtered Library rolls only what matches. The title search deliberately does *not* narrow
  // them — it's transient typing rather than a committed filter, and the modal has its own
  // search field over the grid.
  const watchingEntries = entries.filter(e => e.status === 'WATCHING' && matchesGenres(e))
  const wantToWatchEntries = entries.filter(e => e.status === 'WANT_TO_WATCH' && matchesGenres(e))
  // Every roll is type-scoped since #366, so a list is rollable only if one *side* of
  // the picker's toggle has enough — not if the two types add up to enough between them.
  // Since #383 the lists arriving here are genre-narrowed, so an active filter can drop a
  // tab below MIN_PICKS and hide the 🎲 entirely. That is intended: a roll between one
  // candidate and itself isn't a roll.
  const rollableByType = (list: WatchlistEntryResponse[]) =>
    list.filter(e => e.type === 'MOVIE').length >= MIN_PICKS
    || list.filter(e => e.type === 'TV').length >= MIN_PICKS
  const canRoll =
    (activeTab === 'WATCHING' && rollableByType(watchingEntries))
    || (activeTab === 'WANT_TO_WATCH' && rollableByType(wantToWatchEntries))

  return (
    <div className="page">
      <LoadingStatus loading={isPending} />
      <section className="hero-panel compact-panel">
        <div className="hero-copy">
          <p className="section-kicker">Library</p>
          <div className="library-list-row">
            {/* Not gated on loading: a refresh would swap the switcher out for a moment */}
            {watchlists.length > 0 ? (
              <WatchlistDropdown
                watchlists={watchlists}
                selectedWatchlistId={selectedWatchlistId}
                onSelect={selectWatchlist}
                onCreateNew={() => setShowCreateForm(v => !v)}
              />
            ) : (
              <h1>Your watchlist</h1>
            )}

            {selectedWatchlist && (
              <button
                className="watchlist-manage-btn"
                aria-label="Manage list"
                title="Manage list"
                // Safari doesn't focus a clicked button; see Dialog (#453)
                onClick={e => { e.currentTarget.focus(); void flush(); setShowManageModal(true) }}
              >
                <ManageIcon />
              </button>
            )}
          </div>

          {/* Create form */}
          {showCreateForm && (
            <form className="watchlist-create-form" onSubmit={handleCreateWatchlist}>
              <input
                className="watchlist-create-input"
                type="text"
                placeholder="Watchlist name…"
                aria-label="New list name"
                value={newWatchlistName}
                onChange={e => setNewWatchlistName(e.target.value)}
                disabled={isCreating}
                autoFocus
              />
              <button className="watchlist-create-btn" type="submit" disabled={isCreating || !newWatchlistName.trim()}>
                {isCreating ? 'Creating…' : 'Create'}
              </button>
            </form>
          )}

          {/* List management modal */}
          {showManageModal && selectedWatchlist && (
            <ListManageModal
              watchlist={selectedWatchlist}
              isOwner={!!isOwner}
              onClose={() => setShowManageModal(false)}
              onWatchlistUpdated={refreshWatchlists}
              onWatchlistDeleted={async () => {
                await refreshWatchlists()
                setShowManageModal(false)
              }}
            />
          )}

          {/* Status tabs */}
          <div className="library-tabs library-status-tabs" role="group" aria-label="Status" ref={tabsRef}>
            {STATUS_TABS.map(tab => (
              <button
                key={tab.value}
                className={`library-tab${activeTab === tab.value ? ' library-tab-active' : ''}`}
                onClick={() => setSearchParam('status', tab.value)}
                aria-pressed={activeTab === tab.value}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Search + genre filter */}
          <div className="library-filter-row">
            <div className="search-input-wrapper">
              <input
                className="search-input"
                type="search"
                placeholder="Search your library…"
                aria-label="Search your library"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
              />
              {searchQuery && (
                <button
                  className="search-clear-btn"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                >
                  ✕
                </button>
              )}
            </div>

            {genreOptions.length > 0 && (
              <GenreFilter
                options={genreOptions}
                selected={activeGenreIds}
                onApply={ids => setSearchParam('genres', ids.length > 0 ? ids.join(',') : null)}
              />
            )}
          </div>

        </div>
      </section>

      <section className="stack-list">
        {/* #419: one-time pointer when no streaming services are configured —
            never shown once they are, never while the profile is still loading. */}
        {servicesConfigured === false && <ProviderSetupPointer />}

        {(isPending || entries.length > 0) && (
          <div className="library-sort">
            <label className="discover-picker-label" htmlFor="library-sort">Sort</label>
            <select
              id="library-sort"
              className="discover-picker-select library-sort-select"
              value={sort}
              onChange={e => setSearchParam('sort', e.target.value === DEFAULT_SORT ? null : e.target.value)}
            >
              {SORT_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
        )}

        {isPending && <PosterGridPlaceholder library />}
        {error && <p className="search-status search-status-error">{error}</p>}

        {!isPending && !error && visible.length === 0 && (
          <p className="library-empty">
            {searchQuery.trim()
              ? `No titles match "${searchQuery.trim()}".`
              : activeGenreIds.length > 0
                ? 'No titles here match those genres.'
                : activeTab === 'ALL'
                  ? `This watchlist is empty.${canEdit ? ' Head to Discover to add titles.' : ''}`
                  : activeTab === 'WATCHING'
                    ? `No titles in progress.${canEdit ? ' Move a title from Want to Watch to start tracking it.' : ''}`
                    : `No titles with status "${STATUS_LABELS[activeTab as WatchStatus]}".`}
          </p>
        )}

        {visible.length > 0 && (
          <div className="title-grid">
            {visible.map(entry => {
              const isTv = entry.type === 'TV'
              const link = entryLink(entry, selectedWatchlistId, librarySearch)
              // Availability badges (#392), capped at 3 like Discover's TitleCard
              const badgeProviders = (providersById ? entry.providerIds : [])
                .map(id => providersById?.get(id))
                .filter((p): p is WatchProvider => p != null)
                .slice(0, 3)
              return (
                <article key={entry.id} className={`title-card${link ? ' title-card-clickable' : ''}${isTv ? ' title-card-tv' : ''}`}>
                  {entry.posterUrl ? (
                    <img
                      className="title-poster"
                      src={entry.posterUrl}
                      alt={entry.name ?? undefined}
                      loading="lazy"
                    />
                  ) : (
                    <div className="title-poster title-poster-empty" />
                  )}
                  {badgeProviders.length > 0 && (
                    <div className="provider-badge-row" aria-label="Streaming on your services">
                      {badgeProviders.map(p => (
                        p.logoUrl && <img key={p.id} className="provider-badge-logo" src={p.logoUrl} alt={p.name} title={p.name} loading="lazy" />
                      ))}
                    </div>
                  )}
                  <div className="title-card-body">
                    <span className="title-type-badge">
                      {entry.type === 'MOVIE' ? 'Movie' : entry.type === 'TV' ? 'TV Show' : ''}
                    </span>
                    <p className="title-name">
                      {link ? <Link className="title-link" {...link}>{entry.name}</Link> : entry.name}
                    </p>
                    {isTv && link && (
                      <>
                        <Link className="title-episodes-link" {...link}>
                          {entry.episodeProgress
                            ? episodeProgressLabel(entry.episodeProgress)
                            : 'Episodes'}
                        </Link>
                        {entry.episodeProgress?.nextAirDate != null && isFutureDate(entry.episodeProgress.nextAirDate) && (
                          <span className="title-upcoming-date">
                            Airs {formatUpcomingDate(entry.episodeProgress.nextAirDate)}
                          </span>
                        )}
                      </>
                    )}
                    {/* Only All mixes statuses; elsewhere the tab already says it (#442) */}
                    {activeTab === 'ALL' && <StatusBadge status={entry.status} />}
                    <div className="title-action-row">
                      <ThumbsRating
                        rating={entry.myRating}
                        onRate={r => handleRate(entry, r)}
                      />
                      {canEdit && (
                        <button
                          className="title-action-btn title-action-btn-danger"
                          onClick={() => handleRemove(entry)}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
        )}

        {providersById && visible.length > 0 && (
          <>
            <ProviderBadgeHint />
            <JustWatchAttribution />
          </>
        )}
      </section>

      {canRoll && (
        <button
          className="flip-fab"
          onClick={e => { e.currentTarget.focus(); void flush(); setShowDice(true) }}
          aria-label="Roll the dice — pick a random title to watch"
          title="Roll the dice"
        >
          🎲
        </button>
      )}

      {/* After the dice button, which index.css relies on to lift this above it */}
      <UndoSnackbar message={undoMessage} onUndo={undo} error={undoError} />

      {showDice && selectedWatchlistId && (
        <RollTheDiceModal
          entries={activeTab === 'WANT_TO_WATCH' ? wantToWatchEntries : watchingEntries}
          activeGenres={activeGenreNames}
          watchlistId={selectedWatchlistId}
          onClose={() => setShowDice(false)}
          onOpenEntry={(entry) => {
            setShowDice(false)
            openEntry(entry)
          }}
        />
      )}
    </div>
  )
}

export default LibraryPage
