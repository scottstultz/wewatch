import { useEffect, useMemo, useRef, useState } from 'react'
import { useApi, useAuth } from '../contexts/AuthContext'
import { useAutosave } from '../hooks/useAutosave'
import { usePageTitle } from '../hooks/usePageTitle'
import JustWatchAttribution from '../components/JustWatchAttribution'
import UndoSnackbar from '../components/UndoSnackbar'
import type { WatchProvider, WatchRegion } from '../types/api'

// The full regional catalog runs to well over a hundred services; the picker
// shows the most popular slice (plus anything already selected) unless expanded.
const COLLAPSED_PROVIDER_COUNT = 24

const NO_PROVIDERS: WatchProvider[] = []

// The message about removed services floats over the page, so it can't list them all
const NAMED_REMOVALS = 3

function listNames(names: string[]): string {
  const more = names.length - NAMED_REMOVALS
  const shown = names.slice(0, NAMED_REMOVALS).join(', ')
  return more > 0 ? `${shown} and ${more} more` : shown
}

interface Choices {
  region: string
  selected: Set<number>
  /** What the region offers; null until loaded. */
  catalog: WatchProvider[] | null
}

function ProfilePage() {
  usePageTitle('Profile')
  const api = useApi()
  const { user, signOut } = useAuth()
  const [userId, setUserId] = useState<number | null>(null)
  const [regions, setRegions] = useState<WatchRegion[]>([])
  const [choices, setChoices] = useState<Choices>({ region: '', selected: new Set(), catalog: null })
  // A country whose services are still loading. Nothing changes until they arrive.
  const [switchingTo, setSwitchingTo] = useState<string | null>(null)
  const [countryChange, setCountryChange] = useState<{ message: string; before: Choices } | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const switchRef = useRef(0)

  const { region, selected, catalog } = choices
  const providers = catalog ?? NO_PROVIDERS
  const regionName = (code: string) => regions.find(r => r.code === code)?.name ?? code

  const { state: saveState, schedule, flush } = useAutosave(async (toSave: Choices) => {
    if (userId != null) await api.updateStreamingSettings(userId, toSave.region, [...toSave.selected])
  })

  // Load the saved settings and the region list once. A refreshed session replaces
  // `api`, and loading again would overwrite choices that aren't saved yet (#465).
  const loaded = userId != null
  useEffect(() => {
    if (loaded) return
    let cancelled = false
    Promise.all([api.getMe(), api.getWatchRegions()])
      .then(([me, regionList]) => {
        if (cancelled) return
        setUserId(me.id)
        setChoices({ region: me.watchRegion ?? '', selected: new Set(me.watchProviderIds ?? []), catalog: null })
        setRegions(regionList)
        setLoadError(null)
      })
      .catch(() => {
        if (!cancelled) setLoadError('Failed to load streaming settings.')
      })
    return () => { cancelled = true }
  }, [api, loaded])

  // The catalog for the saved region. Changing country loads its own.
  const needsCatalog = region !== '' && catalog === null
  useEffect(() => {
    if (!needsCatalog) return
    let cancelled = false
    api.getWatchProviders(region)
      .then(list => {
        if (cancelled) return
        setChoices(prev => ({ ...prev, catalog: list }))
        setLoadError(null)
      })
      .catch(() => { if (!cancelled) setLoadError('Failed to load streaming services.') })
    return () => { cancelled = true }
  }, [api, region, needsCatalog])

  // Leaving gives up a country that is still loading: nobody would see what it removes
  useEffect(() => () => { switchRef.current++ }, [])

  const filteredProviders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return q ? providers.filter(p => p.name.toLowerCase().includes(q)) : providers
  }, [providers, searchQuery])

  const visibleProviders = useMemo(() => {
    if (searchQuery.trim()) return filteredProviders
    return showAll
      ? providers
      : providers.filter((p, i) => i < COLLAPSED_PROVIDER_COUNT || selected.has(p.id))
  }, [providers, filteredProviders, showAll, selected, searchQuery])

  /** Shows the choices and saves them, without services the country doesn't offer. */
  function choose(next: Choices) {
    const offered = next.catalog && new Set(next.catalog.map(p => p.id))
    const valid = offered
      ? { ...next, selected: new Set([...next.selected].filter(id => offered.has(id))) }
      : next
    setChoices(valid)
    schedule(valid)
  }

  function toggleProvider(id: number) {
    const next = new Set(selected)
    if (!next.delete(id)) next.add(id)
    setCountryChange(null)
    choose({ ...choices, selected: next })
  }

  async function changeCountry(code: string) {
    const request = ++switchRef.current
    setShowAll(false)
    setSearchQuery('')
    setCountryChange(null)
    setLoadError(null)
    if (code === region) {
      setSwitchingTo(null)
      return
    }

    setSwitchingTo(code)
    let list: WatchProvider[] = []
    try {
      list = await api.getWatchProviders(code)
    } catch {
      // Handled as an empty list, which would also remove every service
    }
    if (request !== switchRef.current) return
    setSwitchingTo(null)
    if (list.length === 0) {
      setLoadError(`Couldn't load services for ${regionName(code)}, so your country wasn't changed.`)
      return
    }

    const offered = new Set(list.map(p => p.id))
    const lost = [...selected].filter(id => !offered.has(id))
    // Without the old list, or if it came back empty, there are no names to give. With it, an id
    // it lacks was never shown.
    const removed = providers.length > 0
      ? providers.filter(p => lost.includes(p.id)).map(p => p.name)
      : lost.length > 0 ? [`${lost.length} ${lost.length === 1 ? 'service' : 'services'}`] : []
    if (removed.length > 0) {
      setCountryChange({
        message: `Country changed to ${regionName(code)}. Not offered there, so removed: ${listNames(removed)}.`,
        before: choices,
      })
    }
    choose({ region: code, selected, catalog: list })
  }

  function undoCountryChange() {
    if (!countryChange) return
    setCountryChange(null)
    setShowAll(false)
    setSearchQuery('')
    choose(countryChange.before)
  }

  return (
    <div className="page">
      <section className="hero-panel compact-panel">
        <div className="hero-copy">
          <p className="section-kicker">Profile</p>
          <h1>Your profile.</h1>
          <p>Your account and the streaming services you use.</p>
        </div>
      </section>

      <section className="stack-list">
        <section className="panel account-panel" aria-labelledby="account-heading">
          <div className="account-details">
            <h2 id="account-heading">Account</h2>
            {user && (
              <>
                <p className="account-name">{user.name}</p>
                <p className="account-email">{user.email}</p>
              </>
            )}
          </div>
          <button type="button" className="sign-out-btn" onClick={signOut}>Sign out</button>
        </section>

        <article className="panel">
          <h2>Streaming services</h2>
          <p>
            Tell WeWatch what you subscribe to and suggestions will favor titles
            you can actually press play on, with availability badges on tiles.
          </p>
          {loadError && <p className="search-status search-status-error" role="alert">{loadError}</p>}

          <div className="settings-field-row">
            <label className="discover-picker-label" htmlFor="watch-region">Country:</label>
            <select
              id="watch-region"
              className="discover-picker-select"
              value={switchingTo ?? region}
              onChange={e => void changeCountry(e.target.value)}
            >
              {/* A country can be changed but not cleared */}
              {!region && <option value="">Select a country…</option>}
              {regions.map(r => (
                <option key={r.code} value={r.code}>{r.name}</option>
              ))}
            </select>
          </div>

          {switchingTo && (
            <p className="search-status" role="status">Loading services for {regionName(switchingTo)}…</p>
          )}

          {!switchingTo && providers.length > 0 && (
            <>
              {providers.length > COLLAPSED_PROVIDER_COUNT && (
                <div className="search-input-wrapper provider-search-row">
                  <input
                    className="search-input"
                    type="search"
                    placeholder="Search streaming services…"
                    aria-label="Search streaming services"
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
              )}

              {filteredProviders.length > 0 ? (
                <div className="provider-grid" role="group" aria-label="Streaming services">
                  {visibleProviders.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      className={`provider-chip${selected.has(p.id) ? ' provider-chip-selected' : ''}`}
                      aria-pressed={selected.has(p.id)}
                      title={p.name}
                      onClick={() => toggleProvider(p.id)}
                    >
                      {p.logoUrl && <img className="provider-chip-logo" src={p.logoUrl} alt="" loading="lazy" />}
                      <span className="provider-chip-name">{p.name}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="search-status">No streaming services match "{searchQuery.trim()}".</p>
              )}
              {!showAll && !searchQuery.trim() && providers.length > COLLAPSED_PROVIDER_COUNT && (
                <button className="provider-show-all-btn" onClick={() => setShowAll(true)}>
                  Show all {providers.length} services
                </button>
              )}
            </>
          )}

          <JustWatchAttribution />
        </article>
      </section>

      <UndoSnackbar
        offer={countryChange && {
          message: countryChange.message,
          actionLabel: 'Undo',
          onAccept: undoCountryChange,
        }}
        autosave={{
          state: saveState,
          errorMessage: "Couldn't save your streaming choices.",
          onRetry: flush,
        }}
      />
    </div>
  )
}

export default ProfilePage
