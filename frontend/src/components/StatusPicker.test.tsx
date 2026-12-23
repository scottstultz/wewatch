import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import StatusPicker from './StatusPicker'

const backdrop = () => screen.queryByTestId('status-picker-backdrop')

describe('StatusPicker dismissal (#445)', () => {
  function setup() {
    const onSelect = vi.fn()
    const onDismiss = vi.fn()
    const view = render(<StatusPicker current="WATCHING" onSelect={onSelect} onDismiss={onDismiss} />)
    return { onSelect, onDismiss, ...view }
  }

  it('dismisses without selecting when the backdrop is tapped', () => {
    const { onSelect, onDismiss } = setup()

    fireEvent.click(screen.getByTestId('status-picker-backdrop'))

    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('dismisses on Escape and no other key', () => {
    const { onSelect, onDismiss } = setup()

    fireEvent.keyDown(document, { key: 'a' })
    expect(onDismiss).not.toHaveBeenCalled()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('selects without dismissing when a status is tapped', () => {
    const { onSelect, onDismiss } = setup()

    fireEvent.click(screen.getByRole('button', { name: 'Watched' }))

    expect(onSelect).toHaveBeenCalledExactlyOnceWith('WATCHED')
    expect(onDismiss).not.toHaveBeenCalled()
  })

  it('has no backdrop and ignores Escape when it is not dismissible', () => {
    const onSelect = vi.fn()
    render(<StatusPicker current={null} onSelect={onSelect} />)

    expect(backdrop()).not.toBeInTheDocument()
    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.getByRole('button', { name: 'Watched' })).toBeInTheDocument()
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('stops listening for Escape once unmounted', () => {
    const { onDismiss, unmount } = setup()
    unmount()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(onDismiss).not.toHaveBeenCalled()
  })
})
