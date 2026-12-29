interface SnackbarOffer {
  message: string
  actionLabel: string
  onAccept: () => void
}

interface UndoSnackbarProps {
  message?: string | null
  onUndo?: () => void
  error?: string | null
  /** A follow-up to suggest, such as moving a finished show to Watched (#459). */
  offer?: SnackbarOffer | null
}

/**
 * The app's one floating message: something just happened, and it can be undone
 * or has failed (#268, #448), or suggests a next step (#459). They can show at
 * once: finishing one action early can fail while the next is still undoable.
 */
function UndoSnackbar({ message, onUndo, error, offer }: UndoSnackbarProps) {
  if (!message && !error && !offer) return null
  return (
    <div className="undo-snackbar-stack">
      {error && (
        <div className="undo-snackbar undo-snackbar-error" role="alert">
          {error}
        </div>
      )}
      {offer && (
        <div className="undo-snackbar" role="status">
          <span className="undo-snackbar-text undo-snackbar-text-wrap">{offer.message}</span>
          <button className="undo-snackbar-btn" onClick={offer.onAccept}>
            {offer.actionLabel}
          </button>
        </div>
      )}
      {message && (
        <div className="undo-snackbar" role="status">
          <span className="undo-snackbar-text">{message}</span>
          <button className="undo-snackbar-btn" onClick={onUndo}>
            Undo
          </button>
        </div>
      )}
    </div>
  )
}

export default UndoSnackbar
