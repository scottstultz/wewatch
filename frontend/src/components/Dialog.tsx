import { useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'

interface DialogProps {
  /** The accessible name. */
  label: string
  /** Id of an element inside whose text is read out after the name. */
  describedBy?: string
  /** Classes for the visible panel; the <dialog> itself is the full-screen backdrop. */
  className?: string
  role?: 'dialog' | 'alertdialog'
  onClose: () => void
  children: ReactNode
}

/**
 * A modal on the native <dialog> (#453). Render it to open it and unmount it to close it.
 * The browser moves focus in, keeps Tab off the page behind, closes on Escape and puts
 * focus back on the element that had it before opening.
 *
 * Safari doesn't focus a button when it is clicked, so the opening button has to call
 * `e.currentTarget.focus()` or there is nothing to go back to.
 */
function Dialog({ label, describedBy, className, role, onClose, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)

  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    // Removing an open dialog doesn't restore focus; closing it first does.
    return () => dialog.close()
  }, [])

  return (
    <dialog
      ref={ref}
      className="dialog-overlay"
      role={role}
      aria-label={label}
      aria-describedby={describedBy}
      // Ignored while open: StrictMode's close-and-reopen on mount sends a late `close`,
      // and React also passes a nested dialog's `close` up to this one.
      onClose={e => { if (!e.currentTarget.open) onClose() }}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div className={className}>{children}</div>
    </dialog>
  )
}

export default Dialog
