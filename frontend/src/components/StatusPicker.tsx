import { useEffect } from 'react'
import type { WatchStatus } from '../types/api'

// eslint-disable-next-line react-refresh/only-export-components
export const STATUS_LABELS: Record<WatchStatus, string> = {
  WANT_TO_WATCH: 'Want to Watch',
  WATCHING: 'Watching',
  WATCHED: 'Watched',
}

const OPTION_CLASSES: Record<WatchStatus, string> = {
  WANT_TO_WATCH: 'discover-status-option-want',
  WATCHING: 'discover-status-option-watching',
  WATCHED: 'discover-status-option-watched',
}

const STATUSES: WatchStatus[] = ['WANT_TO_WATCH', 'WATCHING', 'WATCHED']

interface StatusPickerProps {
  /** Currently assigned status, or null when the title isn't on the list yet. */
  current: WatchStatus | null
  disabled?: boolean
  onSelect: (status: WatchStatus) => void
  /** When provided, renders a destructive Remove option below the statuses. */
  onRemove?: () => void
  /** When provided, a tap outside the options or Escape closes them (#445). */
  onDismiss?: () => void
}

function StatusPicker({ current, disabled, onSelect, onRemove, onDismiss }: StatusPickerProps) {
  useEffect(() => {
    if (!onDismiss) return

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onDismiss?.()
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [onDismiss])

  return (
    <div
      className={`discover-status-picker${onDismiss ? ' discover-status-picker-dismissible' : ''}`}
      onClick={(e) => e.stopPropagation()}
    >
      {/* A backdrop rather than a document mousedown listener: collapsing moves the
          content below, so the same tap could otherwise land on the wrong control. */}
      {onDismiss && (
        <div
          className="discover-status-backdrop"
          data-testid="status-picker-backdrop"
          aria-hidden="true"
          onClick={onDismiss}
        />
      )}
      {STATUSES.map(status => (
        <button
          key={status}
          className={`discover-status-option ${OPTION_CLASSES[status]}${current === status ? ' discover-status-option-current' : ''}`}
          disabled={disabled}
          onClick={(e) => { e.stopPropagation(); onSelect(status) }}
        >
          {current === status ? '✓ ' : ''}{STATUS_LABELS[status]}
        </button>
      ))}
      {onRemove && (
        <button
          className="discover-status-option discover-status-option-remove"
          disabled={disabled}
          onClick={(e) => { e.stopPropagation(); onRemove() }}
        >
          Remove from list
        </button>
      )}
    </div>
  )
}

export default StatusPicker
