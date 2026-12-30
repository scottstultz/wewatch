import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LoadingStatus, { ANNOUNCE_DELAY_MS } from './LoadingStatus'

describe('LoadingStatus (#468)', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  const wait = () => act(() => { vi.advanceTimersByTime(ANNOUNCE_DELAY_MS) })

  // Screen readers often skip a live region that arrives with its text already in it
  it('is added empty and filled afterwards', () => {
    render(<LoadingStatus loading />)
    expect(screen.getByRole('status')).toBeEmptyDOMElement()

    wait()

    expect(screen.getByRole('status')).toHaveTextContent('Loading…')
    expect(screen.getByRole('status')).toHaveClass('visually-hidden')
  })

  it('can say what is loading', () => {
    render(<LoadingStatus loading label="Searching…" />)
    wait()
    expect(screen.getByRole('status')).toHaveTextContent('Searching…')
  })

  it('goes away when loading ends', () => {
    const { rerender } = render(<LoadingStatus loading />)
    wait()
    rerender(<LoadingStatus loading={false} />)
    expect(screen.queryByRole('status')).toBeNull()
  })
})
