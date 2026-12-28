interface UndoSnackbarProps {
  message?: string | null
  onUndo?: () => void
  error?: string | null
}

/**
 * The app's one floating message: something just happened, and it can be undone
 * or has failed (#268, #448). Both can show at once, because finishing one
 * action early can fail while the next is still undoable.
 */
function UndoSnackbar({ message, onUndo, error }: UndoSnackbarProps) {
  if (!message && !error) return null
  return (
    <div className="undo-snackbar-stack">
      {error && (
        <div className="undo-snackbar undo-snackbar-error" role="alert">
          {error}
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
