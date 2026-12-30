import Dialog from './Dialog'
import StatusPicker from './StatusPicker'
import type { WatchStatus } from '../types/api'

export interface StatusDialogProps {
  name: string
  current: WatchStatus
  onSelect: (status: WatchStatus) => void
  onRemove: () => void
  onClose: () => void
}

/**
 * The status options for a title just added from a card (#462). A dialog rather than
 * the card's own picker, since the card may have been scrolled away or filtered out.
 */
function StatusDialog({ name, current, onSelect, onRemove, onClose }: StatusDialogProps) {
  return (
    <Dialog label={`Change status of ${name}`} className="list-manage-modal" onClose={onClose}>
      <button className="list-manage-close" onClick={onClose} aria-label="Close">×</button>
      <h3 className="list-manage-title status-dialog-title">{name}</h3>
      <StatusPicker current={current} onSelect={onSelect} onRemove={onRemove} />
    </Dialog>
  )
}

export default StatusDialog
