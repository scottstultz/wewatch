// jsdom has HTMLDialogElement but none of its methods (#453). This covers only what
// the app relies on: the `open` attribute, where focus goes on open and close, and a
// `close` event that arrives late. It does not make the page behind inert, so whether
// Tab stays inside a dialog can only be checked in a real browser.
import { act } from '@testing-library/react'

const FOCUSABLE =
  'button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], [tabindex]'

const openedFrom = new WeakMap<HTMLDialogElement, Element | null>()

export function installDialogMethods() {
  HTMLDialogElement.prototype.showModal = function () {
    if (this.open) throw new DOMException('Already open', 'InvalidStateError')
    openedFrom.set(this, document.activeElement)
    this.open = true
    this.querySelector<HTMLElement>(FOCUSABLE)?.focus()
  }
  HTMLDialogElement.prototype.close = function () {
    if (!this.open) return
    this.open = false
    const opener = openedFrom.get(this)
    if (opener instanceof HTMLElement) opener.focus()
    setTimeout(() => this.dispatchEvent(new Event('close')))
  }
}

/** Escape, as a browser handles it: only the top dialog closes, then `close` fires. */
export async function pressEscapeInDialog() {
  const top = [...document.querySelectorAll('dialog')].filter(d => d.open).at(-1)
  if (!top) throw new Error('No open dialog')
  await act(async () => {
    if (top.dispatchEvent(new Event('cancel', { cancelable: true }))) top.close()
    await new Promise(resolve => setTimeout(resolve))
  })
}
