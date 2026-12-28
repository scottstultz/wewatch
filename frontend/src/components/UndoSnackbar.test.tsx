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
})
