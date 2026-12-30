import type { AutosaveState } from '../hooks/useAutosave'

export interface SnackbarOffer {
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
  /** Where a title was just added, with a way to change it (#462). */
  added?: SnackbarOffer | null
  /** How saving on its own is going, on a page without a Save button (#465). */
  autosave?: { state: AutosaveState; errorMessage: string; onRetry: () => void }
}

/**
 * The app's one floating message: something just happened, and it can be undone
 * or has failed (#268, #448), suggests a next step (#459), or names where a title
 * was added (#462), or tells how an automatic save went (#465). They can show at once: finishing one action early can fail while
 * the next is still undoable.
 */
function UndoSnackbar({ message, onUndo, error, offer, added, autosave }: UndoSnackbarProps) {
  if (!message && !error && !offer && !added && !autosave) return null
  return (
    <div className="undo-snackbar-stack">
      {/* Above the others, which would otherwise move under the finger as it comes and goes */}
      {autosave && (
        // Always rendered: screen readers can miss a status that appears with its text
        <div role="status">
          {(autosave.state === 'saving' || autosave.state === 'saved') && (
            <div className="undo-snackbar">
              <span className="undo-snackbar-text">{autosave.state === 'saving' ? 'Saving…' : 'Saved'}</span>
            </div>
          )}
        </div>
      )}
      {autosave?.state === 'error' && (
        <div className="undo-snackbar undo-snackbar-error" role="alert">
          <span>{autosave.errorMessage}</span>
          <button className="undo-snackbar-btn" onClick={autosave.onRetry}>
            Try again
          </button>
        </div>
      )}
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
      {added && (
        <div className="undo-snackbar" role="status">
          <span className="undo-snackbar-text undo-snackbar-text-wrap">{added.message}</span>
          <button
            className="undo-snackbar-btn"
            onClick={e => {
              // Opens a dialog, and Safari doesn't focus a clicked button (#453)
              e.currentTarget.focus()
              added.onAccept()
            }}
          >
            {added.actionLabel}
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
