import { Link } from 'react-router-dom'
import StatusBadge from './StatusBadge'
import StatusPicker, { STATUS_LABELS } from './StatusPicker'
import { formatYear } from '../utils/formatYear'
import { titleLink } from '../utils/titleLinks'
import type { TitleSearchResponse, WatchProvider, WatchStatus } from '../types/api'

export type AddHandler = (title: TitleSearchResponse, status: WatchStatus) => void
export type OpenHandler = (title: TitleSearchResponse) => void
export type ToggleHandler = (title: TitleSearchResponse) => void
export type RemoveHandler = (title: TitleSearchResponse) => void
export type DismissHandler = (title: TitleSearchResponse) => void

export type CardStatus = 'idle' | 'loading' | 'error' | WatchStatus

// eslint-disable-next-line react-refresh/only-export-components
export function cardKey(title: TitleSearchResponse) {
  return `${title.externalSource}-${title.externalId}`
}

interface TitleCardProps {
  title: TitleSearchResponse
  status: CardStatus
  isPicking: boolean
  // From useCanEdit (#449). Required, so a page can't forget it: a viewer gets
  // the status as plain text and no add button
  canEdit: boolean
  onAdd: AddHandler
  onChangeStatus: AddHandler
  onTogglePicker: ToggleHandler
  // Runs as the link is followed; Discover saves its scroll position here (#241)
  onOpen?: OpenHandler
  onRemove: RemoveHandler
  // Only suggestion tiles get the "Not interested" affordance (#268); search
  // results have no dismiss concept, so the prop is absent there
  onDismiss?: DismissHandler
  // id -> provider lookup for availability badges (#270); absent on search
  // results and when the user has no streaming services configured
  providersById?: Map<number, WatchProvider>
}

function TitleCard({ title, status, isPicking, canEdit, onAdd, onChangeStatus, onTogglePicker, onOpen, onRemove, onDismiss, providersById }: TitleCardProps) {
  const addedStatus =
    status === 'WANT_TO_WATCH' || status === 'WATCHING' || status === 'WATCHED' ? status : null
  const badgeProviders = (providersById && title.providerIds ? title.providerIds : [])
    .map(id => providersById?.get(id))
    .filter((p): p is WatchProvider => p != null)
    .slice(0, 3)
  const year = formatYear(title.releaseDate)
  // In words, since an icon alone didn't say what it does (#463). Only offered while the
  // title isn't on the list: once it is, its status takes the space.
  const dismissButton = onDismiss && (
    <button
      className="title-dismiss-btn"
      onClick={() => onDismiss(title)}
      aria-label={`Not interested in ${title.name}`}
    >
      Not interested
    </button>
  )
  return (
    <article className="title-card title-card-clickable">
      {title.posterUrl ? (
        <img className="title-poster" src={title.posterUrl} alt={title.name} loading="lazy" />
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
          {title.type === 'MOVIE' ? 'Movie' : 'TV Show'}
        </span>
        <p className="title-name">
          {/* Stretched over the whole card in index.css (#451), so it also carries
              the full role: the role line below is covered and can't be hovered */}
          <Link
            className="title-link"
            {...titleLink(title)}
            onClick={onOpen && (() => onOpen(title))}
            title={title.character || undefined}
          >
            {title.name}
          </Link>
        </p>
        {year && <p className="title-year">{year}</p>}
        {/* Only a person's filmography sends this (#401); absent everywhere else,
            and blank on the credits TMDB hasn't detailed — render nothing, not a gap */}
        {title.character && (
          <p className="title-role">{title.character}</p>
        )}
        {!canEdit ? (
          addedStatus
            ? <StatusBadge status={addedStatus} />
            : dismissButton && <div className="discover-action-row">{dismissButton}</div>
        ) : addedStatus ? (
          isPicking ? (
            <StatusPicker
              current={addedStatus}
              onSelect={(s) => onChangeStatus(title, s)}
              onRemove={() => onRemove(title)}
            />
          ) : (
            <div className="discover-action-row">
              <button
                className="discover-added-chip"
                onClick={() => onTogglePicker(title)}
                aria-label={`Status: ${STATUS_LABELS[addedStatus]}. Tap to change.`}
              >
                <span className="discover-round-btn discover-round-btn-added" aria-hidden="true">✓</span>
                <span className="discover-added-label">{STATUS_LABELS[addedStatus]}</span>
              </button>
            </div>
          )
        ) : (
          <div className="discover-action-row">
            <button
              className={`discover-add-btn${status === 'error' ? ' discover-add-btn-error' : ''}`}
              disabled={status === 'loading'}
              onClick={() => onAdd(title, 'WANT_TO_WATCH')}
              aria-label={status === 'error' ? 'Retry adding to watchlist' : 'Add to watchlist'}
            >
              {status === 'loading' ? '…' : status === 'error' ? 'Retry' : 'Add'}
            </button>
            {status === 'error' && (
              <span className="discover-added-label discover-error-label">Failed</span>
            )}
            {dismissButton}
          </div>
        )}
      </div>
    </article>
  )
}

export default TitleCard
