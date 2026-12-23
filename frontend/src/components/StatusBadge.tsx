import type { WatchStatus } from '../types/api'
import { STATUS_LABELS } from './StatusPicker'

const BADGE_CLASSES: Record<WatchStatus, string> = {
  WANT_TO_WATCH: 'title-status-badge',
  WATCHING: 'title-status-badge title-status-badge-watching',
  WATCHED: 'title-status-badge title-status-badge-watched',
}

/** Read-only status label; use StatusPicker where the status can be changed. */
function StatusBadge({ status }: { status: WatchStatus }) {
  return <span className={BADGE_CLASSES[status]}>{STATUS_LABELS[status]}</span>
}

export default StatusBadge
