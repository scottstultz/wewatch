import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import TitleCard from './TitleCard'
import { nestedInteractive } from '../test/nestedInteractive'

function LocationProbe() {
  return <span data-testid="location">{useLocation().pathname}</span>
}

function renderCard(releaseDate: string | null, props: Partial<ComponentProps<typeof TitleCard>> = {}) {
  return render(
    <MemoryRouter>
      <TitleCard
        title={{
          externalId: '603',
          externalSource: 'TMDB',
          type: 'MOVIE',
          name: 'The Matrix',
          overview: null,
          releaseDate,
          posterUrl: null,
        }}
        status="idle"
        isPicking={false}
        canEdit
        onAdd={() => {}}
        onChangeStatus={() => {}}
        onTogglePicker={() => {}}
        onRemove={() => {}}
        {...props}
      />
      <LocationProbe />
    </MemoryRouter>,
  )
}

describe('TitleCard release year (#425)', () => {
  it('renders no year line for a malformed release date', () => {
    const { container } = renderCard('not-a-date')

    expect(screen.queryByText(/NaN/)).not.toBeInTheDocument()
    expect(container.querySelector('.title-year')).toBeNull()
  })

  it('renders the year of a valid release date', () => {
    const { container } = renderCard('1999-06-15')

    expect(container.querySelector('.title-year')).toHaveTextContent(/^1999$/)
  })

  it('renders no year line when the release date is missing', () => {
    const { container } = renderCard(null)

    expect(container.querySelector('.title-year')).toBeNull()
  })
})

describe('TitleCard January 1 release (#437)', () => {
  // Any zone west of UTC shows the bug; without it this passes on a UTC machine.
  beforeEach(() => vi.stubEnv('TZ', 'America/Denver'))
  afterEach(() => vi.unstubAllEnvs())

  it('renders the year in the release date', () => {
    const { container } = renderCard('2011-01-01')

    expect(container.querySelector('.title-year')).toHaveTextContent(/^2011$/)
  })
})

describe('TitleCard on a view-only list (#449)', () => {
  const statusButton = () => screen.queryByRole('button', { name: /^Status:/ })
  const addButton = () => screen.queryByRole('button', { name: /add/i })

  it.each([false, true])('shows a plain status (picker open: %s)', isPicking => {
    renderCard(null, { canEdit: false, status: 'WATCHED', isPicking })

    expect(screen.getByText('Watched')).toBeInTheDocument()
    expect(statusButton()).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove from list' })).not.toBeInTheDocument()
  })

  it.each(['idle', 'error'] as const)('offers no add button when the status is %s', status => {
    renderCard(null, { canEdit: false, status })

    expect(addButton()).not.toBeInTheDocument()
  })

  it('keeps "Not interested", which is personal', () => {
    renderCard(null, { canEdit: false, onDismiss: () => {} })

    expect(screen.getByRole('button', { name: 'Not interested in The Matrix' })).toBeInTheDocument()
  })

  it('keeps the controls on a list that can be edited', () => {
    const { unmount } = renderCard(null, { status: 'WATCHED' })
    expect(statusButton()).toBeInTheDocument()
    unmount()

    renderCard(null)
    expect(addButton()).toBeInTheDocument()
  })
})

describe('TitleCard opens from a real link (#451)', () => {
  const titleLink = () => screen.getByRole('link', { name: 'The Matrix' })
  const location = () => screen.getByTestId('location').textContent

  it('links the title to its details page', () => {
    renderCard(null)

    expect(titleLink()).toHaveAttribute('href', '/title/movie/TMDB/603')
    titleLink().focus()
    expect(titleLink()).toHaveFocus()

    fireEvent.click(titleLink())
    expect(location()).toBe('/title/movie/TMDB/603')
  })

  it.each([
    ['addable', {}],
    ['failed to add', { status: 'error' }],
    ['added', { status: 'WATCHED' }],
    ['picking a status', { status: 'WATCHED', isPicking: true }],
    ['dismissible', { onDismiss: () => {} }],
  ] as [string, Partial<ComponentProps<typeof TitleCard>>][])('nests no control in another when %s', (_state, props) => {
    const { container } = renderCard(null, props)

    expect(nestedInteractive(container)).toEqual([])
  })

  it('does not open the title from its controls', () => {
    const calls = { onAdd: vi.fn(), onDismiss: vi.fn(), onTogglePicker: vi.fn(), onChangeStatus: vi.fn(), onRemove: vi.fn() }
    const first = renderCard(null, calls)
    fireEvent.click(screen.getByRole('button', { name: 'Add to watchlist' }))
    fireEvent.click(screen.getByRole('button', { name: 'Not interested in The Matrix' }))
    expect(location()).toBe('/')
    first.unmount()

    const second = renderCard(null, { ...calls, status: 'WATCHING' })
    fireEvent.click(screen.getByRole('button', { name: /^Status:/ }))
    expect(location()).toBe('/')
    second.unmount()

    renderCard(null, { ...calls, status: 'WATCHING', isPicking: true })
    fireEvent.click(screen.getByRole('button', { name: 'Watched' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove from list' }))
    expect(location()).toBe('/')
    Object.values(calls).forEach(fn => expect(fn).toHaveBeenCalledOnce())
  })
})

describe('TitleCard says what its actions do (#463)', () => {
  const dismissButton = () => screen.queryByRole('button', { name: 'Not interested in The Matrix' })

  it('labels the add button in words', () => {
    renderCard(null)

    expect(screen.getByRole('button', { name: 'Add to watchlist' })).toHaveTextContent(/^Add$/)
  })

  it('offers a retry in words after a failure, still beside "Not interested"', () => {
    renderCard(null, { status: 'error', onDismiss: () => {} })

    expect(screen.getByRole('button', { name: 'Retry adding to watchlist' })).toHaveTextContent(/^Retry$/)
    expect(dismissButton()).toBeInTheDocument()
  })

  it.each([true, false])('shows the words "Not interested" (can edit: %s)', canEdit => {
    renderCard(null, { canEdit, onDismiss: () => {} })

    expect(dismissButton()).toHaveTextContent(/^Not interested$/)
  })

  it.each([
    ['added', { status: 'WANT_TO_WATCH' }],
    ['having its status picked', { status: 'WANT_TO_WATCH', isPicking: true }],
    ['on a view-only list', { status: 'WANT_TO_WATCH', canEdit: false }],
  ] as [string, Partial<ComponentProps<typeof TitleCard>>][])('drops "Not interested" once the title is %s', (_state, props) => {
    renderCard(null, { onDismiss: () => {}, ...props })

    expect(dismissButton()).not.toBeInTheDocument()
  })
})
