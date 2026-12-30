import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import UndoSnackbar from './UndoSnackbar'

describe('UndoSnackbar (#448)', () => {
  it('announces the message and calls onUndo', () => {
    const onUndo = vi.fn()
    render(<UndoSnackbar message="Removed Dune" onUndo={onUndo} />)

    expect(screen.getByRole('status')).toHaveTextContent('Removed Dune')
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))

    expect(onUndo).toHaveBeenCalledTimes(1)
  })

  it('shows an error as an alert with nothing to undo', () => {
    render(<UndoSnackbar error="Couldn’t remove Dune." />)

    expect(screen.getByRole('alert')).toHaveTextContent('Couldn’t remove Dune.')
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })

  it('shows an earlier failure without hiding the current undo', () => {
    render(<UndoSnackbar message="Removed Dune" error="Couldn’t remove Dark." onUndo={vi.fn()} />)

    expect(screen.getByRole('alert')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
  })

  it('renders nothing when there is nothing to say', () => {
    const { container } = render(<UndoSnackbar message={null} error={null} />)

    expect(container).toBeEmptyDOMElement()
  })

  it('shows an offer next to Undo and an error (#459)', () => {
    const onAccept = vi.fn()
    const onUndo = vi.fn()
    render(
      <UndoSnackbar
        message="Marked S1E4 watched"
        onUndo={onUndo}
        error="Couldn’t remove Dark."
        offer={{ message: 'Finished Severance. Move to Watched?', actionLabel: 'Move', onAccept }}
      />,
    )

    expect(screen.getByText('Finished Severance. Move to Watched?')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Move' }))

    expect(onAccept).toHaveBeenCalledTimes(1)
    expect(onUndo).not.toHaveBeenCalled()
  })

  it('shows an offer on its own (#459)', () => {
    render(<UndoSnackbar offer={{ message: 'Finished Severance.', actionLabel: 'Move', onAccept: vi.fn() }} />)

    expect(screen.getByRole('status')).toHaveTextContent('Finished Severance.')
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument()
  })

  it('shows an added title next to everything else (#462)', () => {
    const onAccept = vi.fn()
    render(
      <UndoSnackbar
        message="Marked S1E4 watched"
        onUndo={vi.fn()}
        error="Couldn’t remove Dark."
        offer={{ message: 'Finished Severance. Move to Watched?', actionLabel: 'Move', onAccept: vi.fn() }}
        added={{ message: 'Added Dune to My List · Want to Watch', actionLabel: 'Change', onAccept }}
      />,
    )

    expect(screen.getByText('Added Dune to My List · Want to Watch').closest('[role="status"]')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Move' })).toBeInTheDocument()
    expect(screen.getByRole('alert')).toBeInTheDocument()

    const change = screen.getByRole('button', { name: 'Change' })
    fireEvent.click(change)

    expect(onAccept).toHaveBeenCalledTimes(1)
    // Safari doesn't focus a clicked button, and the dialog it opens needs somewhere to go back to
    expect(change).toHaveFocus()
  })
})
