import { StrictMode, useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import Dialog from './Dialog'
import { pressEscapeInDialog } from '../test/dialog'

const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve)) })

function renderDialog() {
  const onClose = vi.fn()
  render(
    <Dialog label="Example" className="panel-class" onClose={onClose}>
      <button>Inside</button>
    </Dialog>,
  )
  return onClose
}

function Opener() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={e => { e.currentTarget.focus(); setOpen(true) }}>Open</button>
      {open && (
        <Dialog label="Example" onClose={() => setOpen(false)}>
          <button onClick={() => setOpen(false)}>Inside</button>
        </Dialog>
      )}
    </>
  )
}

describe('Dialog (#453)', () => {
  it('opens as a modal with its name and moves focus inside', () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, 'showModal')
    renderDialog()

    expect(showModal).toHaveBeenCalledOnce()
    expect(screen.getByRole('dialog', { name: 'Example' })).toHaveAttribute('open')
    expect(screen.getByRole('button', { name: 'Inside' })).toHaveFocus()
    showModal.mockRestore()
  })

  it('closes on Escape', async () => {
    const onClose = renderDialog()
    await pressEscapeInDialog()
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('closes on a tap outside the panel but not inside it', () => {
    const onClose = renderDialog()

    fireEvent.click(screen.getByRole('button', { name: 'Inside' }))
    fireEvent.click(document.querySelector('.panel-class')!)
    expect(onClose).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('dialog'))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('returns focus to the opener when it is unmounted', () => {
    render(<Opener />)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    fireEvent.click(screen.getByRole('button', { name: 'Inside' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open' })).toHaveFocus()
  })

  // StrictMode closes and reopens the dialog on mount, and the `close` event from that
  // arrives after it is open again.
  it('stays open under StrictMode', async () => {
    render(<StrictMode><Opener /></StrictMode>)
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    await settle()

    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
